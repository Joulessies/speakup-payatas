#!/usr/bin/env node
/**
 * Project-local verification driver for SpeakUp Payatas.
 * Zero external npm dependencies (requires Node.js >= 22 with built-in fetch & WebSocket).
 *
 * Subcommands:
 *   launch [--port 3101] [--run-id <id>] [--evidence-dir <dir>]
 *   doctor [--run-id <id>]
 *   browser open <pathOrUrl> [--run-id <id>]
 *   browser wait-text <substring> [--timeout 15000] [--run-id <id>]
 *   browser click (--role <role> --name <name> | --text <text> | --selector <css>) [--run-id <id>]
 *   browser fill (--label <text> | --placeholder <text> | --selector <css>) --value <val> [--run-id <id>]
 *   browser select (--label <text> | --selector <css>) --value <val> [--run-id <id>]
 *   browser snapshot --out <path> [--run-id <id>]
 *   browser screenshot --out <path> [--full-page] [--run-id <id>]
 *   browser eval <jsExpression> [--run-id <id>]
 *   api <METHOD> <path> [--body '<json>'] [--use-browser-cookies] [--out <path>] [--run-id <id>]
 *   cleanup [--run-id <id>]
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Script lives at <repoRoot>/.cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const LATEST_POINTER = path.join(os.tmpdir(), "speakup-verify-latest.json");

function fail(message, details) {
  const payload = details ? { ok: false, error: message, details } : { ok: false, error: message };
  console.error(JSON.stringify(payload, null, 2));
  process.exit(1);
}

function printJson(obj) {
  console.log(JSON.stringify(obj, null, 2));
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function runDirFor(runId) {
  return path.join(os.tmpdir(), "speakup-verify-scratch", runId);
}

function pathsOverlap(a, b) {
  const norm = (p) => {
    const resolved = path.resolve(p).replace(/[\\/]+$/, "");
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const na = norm(a);
  const nb = norm(b);
  return na === nb || na.startsWith(nb + path.sep) || nb.startsWith(na + path.sep);
}

function stateFileFor(runId) {
  return path.join(runDirFor(runId), "run.json");
}

function resolveRunId(flags) {
  if (typeof flags["run-id"] === "string" && flags["run-id"].trim()) {
    return flags["run-id"].trim();
  }
  if (process.env.SPEAKUP_VERIFY_RUN) {
    return process.env.SPEAKUP_VERIFY_RUN.trim();
  }
  if (fs.existsSync(LATEST_POINTER)) {
    try {
      const ptr = JSON.parse(fs.readFileSync(LATEST_POINTER, "utf8"));
      if (ptr?.runId) return String(ptr.runId);
    } catch {
      // ignore corrupted pointer
    }
  }
  fail("No active verification run found. Run `launch` first or pass `--run-id <id>`.");
}

function readState(runId) {
  const file = stateFileFor(runId);
  if (!fs.existsSync(file)) {
    fail(`Run state not found for runId=${runId} at ${file}. Run \`launch\` first.`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeState(state) {
  fs.mkdirSync(runDirFor(state.runId), { recursive: true });
  fs.writeFileSync(stateFileFor(state.runId), JSON.stringify(state, null, 2));
}

function isPidAlive(pid) {
  if (!pid || typeof pid !== "number") return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function killPidTree(pid) {
  if (!pid || typeof pid !== "number") return false;
  if (!isPidAlive(pid)) return false;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        process.kill(pid, "SIGTERM");
      }
    }
    return true;
  } catch {
    return false;
  }
}

function isPortListening(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (result) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500);
    socket.on("connect", () => done(true));
    socket.on("timeout", () => done(false));
    socket.on("error", () => done(false));
  });
}

function findFreePort(host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function getGitHead() {
  try {
    return execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  } catch {
    return "unknown";
  }
}

function findBrowserExecutable() {
  if (process.env.VERIFY_BROWSER_BIN && fs.existsSync(process.env.VERIFY_BROWSER_BIN)) {
    return process.env.VERIFY_BROWSER_BIN;
  }

  const candidates = [];
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || "";
    const msPlaywrightDir = path.join(localAppData, "ms-playwright");
    if (fs.existsSync(msPlaywrightDir)) {
      const entries = fs.readdirSync(msPlaywrightDir).filter((e) => e.startsWith("chromium-")).sort().reverse();
      for (const entry of entries) {
        candidates.push(path.join(msPlaywrightDir, entry, "chrome-win64", "chrome.exe"));
        candidates.push(path.join(msPlaywrightDir, entry, "chrome-win", "chrome.exe"));
      }
    }
    candidates.push(
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    );
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge");
  }

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) return bin;
  }
  fail("No Chromium-based browser found. Set VERIFY_BROWSER_BIN to a Chrome, Chromium, or Edge binary.");
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cmdLaunch(flags) {
  const port = Number(flags.port || 3101);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail(`Invalid port: ${flags.port}`);
  }

  // Refuse to double-drive an already running verification run in this checkout.
  if (fs.existsSync(LATEST_POINTER)) {
    try {
      const prev = JSON.parse(fs.readFileSync(LATEST_POINTER, "utf8"));
      if (prev?.runId && fs.existsSync(stateFileFor(prev.runId))) {
        const prevState = JSON.parse(fs.readFileSync(stateFileFor(prev.runId), "utf8"));
        if (prevState.repoRoot === REPO_ROOT && isPidAlive(prevState.serverPid)) {
          fail(
            `Another verification run (${prevState.runId}, PID ${prevState.serverPid}, port ${prevState.port}) is already running in this checkout. Run \`cleanup --run-id ${prevState.runId}\` first.`,
          );
        }
      }
    } catch {
      // ignore stale pointer
    }
  }

  // Next.js 16 writes `.next/dev/lock` and refuses concurrent dev servers in the same repo.
  const nextLock = path.join(REPO_ROOT, ".next", "dev", "lock");
  if (fs.existsSync(nextLock)) {
    // Check if lock is actually held or stale by attempting to open exclusively or checking port 3000.
    const defaultPortBusy = await isPortListening(3000);
    if (defaultPortBusy) {
      fail(
        `Refusing to start a second Next.js dev server: port 3000 is active and ${nextLock} exists. Stop the existing dev server or run verification from an isolated worktree.`,
      );
    }
    try {
      fs.unlinkSync(nextLock);
    } catch {
      fail(`Refusing to start: ${nextLock} is locked by another running Next.js dev server.`);
    }
  }

  if (await isPortListening(port)) {
    fail(`Port 127.0.0.1:${port} is already in use by another process. Choose a free port with --port.`);
  }

  const nextBin = path.join(REPO_ROOT, "node_modules", "next", "dist", "bin", "next");
  if (!fs.existsSync(nextBin)) {
    fail(`Next.js binary not found at ${nextBin}. Run \`npm install\` in ${REPO_ROOT} first.`);
  }

  const runId = typeof flags["run-id"] === "string" && flags["run-id"].trim()
    ? flags["run-id"].trim()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const runDir = runDirFor(runId);
  const evidenceDir = typeof flags["evidence-dir"] === "string" && flags["evidence-dir"].trim()
    ? path.resolve(flags["evidence-dir"].trim())
    : path.join(os.tmpdir(), `speakup-verify-evidence-${runId}`);
  if (pathsOverlap(evidenceDir, runDir)) {
    fail(`--evidence-dir (${evidenceDir}) must not overlap with scratch directory (${runDir}).`);
  }
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(evidenceDir, { recursive: true });

  const stdoutLog = path.join(runDir, "server.stdout.log");
  const stderrLog = path.join(runDir, "server.stderr.log");
  const outFd = fs.openSync(stdoutLog, "w");
  const errFd = fs.openSync(stderrLog, "w");

  const child = spawn(process.execPath, [nextBin, "dev", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ["ignore", outFd, errFd],
    windowsHide: true,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  child.unref();
  fs.closeSync(outFd);
  fs.closeSync(errFd);

  const baseUrl = `http://127.0.0.1:${port}`;
  const state = {
    runId,
    port,
    baseUrl,
    serverPid: child.pid,
    browserPid: null,
    browserPort: null,
    browserProfileDir: path.join(runDir, "browser-profile"),
    gitHead: getGitHead(),
    repoRoot: REPO_ROOT,
    evidenceDir,
    stdoutLog,
    stderrLog,
    startedAt: new Date().toISOString(),
  };
  writeState(state);
  fs.writeFileSync(LATEST_POINTER, JSON.stringify({ runId }, null, 2));

  // Wait for server to be usable (not just listening): both /login HTML and /api/transparency JSON must return 200.
  const deadline = Date.now() + 90_000;
  let lastReason = "starting";
  while (Date.now() < deadline) {
    if (!isPidAlive(child.pid)) {
      const errTail = fs.existsSync(stderrLog) ? fs.readFileSync(stderrLog, "utf8").slice(-1500) : "";
      fail(`Next.js server exited early (PID ${child.pid}).`, { stderr: errTail, stdoutLog, stderrLog });
    }
    try {
      const [loginRes, apiRes] = await Promise.all([
        fetch(`${baseUrl}/login`, { signal: AbortSignal.timeout(5000) }),
        fetch(`${baseUrl}/api/transparency?limit=1`, { signal: AbortSignal.timeout(5000) }),
      ]);
      if (loginRes.status === 200 && apiRes.status === 200) {
        const data = await apiRes.json().catch(() => null);
        if (data && Array.isArray(data.reports)) {
          printJson({
            ok: true,
            runId,
            baseUrl,
            serverPid: child.pid,
            gitHead: state.gitHead,
            evidenceDir,
            scratchDir: runDir,
          });
          return;
        }
        lastReason = "transparency returned non-array payload";
      } else {
        lastReason = `/login=${loginRes.status}, /api/transparency=${apiRes.status}`;
      }
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
    }
    await sleep(750);
  }

  killPidTree(child.pid);
  fail(`Timed out waiting for SpeakUp Payatas at ${baseUrl} to become usable (${lastReason}).`, {
    stdoutLog,
    stderrLog,
  });
}

async function cmdDoctor(flags) {
  const runId = resolveRunId(flags);
  const state = readState(runId);
  const checks = {};

  checks.serverPidAlive = isPidAlive(state.serverPid);
  const currentHead = getGitHead();
  checks.gitHeadMatches = currentHead === state.gitHead;
  checks.gitHead = { recorded: state.gitHead, current: currentHead };

  try {
    const meRes = await fetch(`${state.baseUrl}/api/auth/me`, { signal: AbortSignal.timeout(5000) });
    const meBody = await meRes.json().catch(() => null);
    checks.authEndpoint = {
      ok: meRes.status === 401 && meBody?.authenticated === false,
      status: meRes.status,
    };
  } catch (err) {
    checks.authEndpoint = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  try {
    const tRes = await fetch(`${state.baseUrl}/api/transparency?limit=5`, { signal: AbortSignal.timeout(8000) });
    const tBody = await tRes.json().catch(() => null);
    checks.supabaseAndTransparency = {
      ok: tRes.status === 200 && Array.isArray(tBody?.reports),
      status: tRes.status,
      reportCount: Array.isArray(tBody?.reports) ? tBody.reports.length : null,
    };
  } catch (err) {
    checks.supabaseAndTransparency = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  try {
    const loginRes = await fetch(`${state.baseUrl}/login`, { signal: AbortSignal.timeout(5000) });
    const html = await loginRes.text();
    checks.loginRoute = {
      ok: loginRes.status === 200 && /SpeakUp Payatas/i.test(html),
      status: loginRes.status,
    };
  } catch (err) {
    checks.loginRoute = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  checks.browserAlive = state.browserPid ? isPidAlive(state.browserPid) : false;

  const ok =
    checks.serverPidAlive &&
    checks.gitHeadMatches &&
    checks.authEndpoint.ok &&
    checks.supabaseAndTransparency.ok &&
    checks.loginRoute.ok;

  const output = {
    ok,
    runId: state.runId,
    baseUrl: state.baseUrl,
    serverPid: state.serverPid,
    evidenceDir: state.evidenceDir,
    checks,
  };
  printJson(output);
  if (!ok) process.exit(1);
}

async function ensureBrowser(state) {
  if (state.browserPid && isPidAlive(state.browserPid) && state.browserPort) {
    try {
      const targets = await fetch(`http://127.0.0.1:${state.browserPort}/json/list`, {
        signal: AbortSignal.timeout(3000),
      }).then((r) => r.json());
      const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // fall through and relaunch
      killPidTree(state.browserPid);
    }
  }

  const bin = findBrowserExecutable();
  const browserPort = await findFreePort();
  fs.mkdirSync(state.browserProfileDir, { recursive: true });
  const browserOut = path.join(runDirFor(state.runId), "browser.stdout.log");
  const browserErr = path.join(runDirFor(state.runId), "browser.stderr.log");
  const outFd = fs.openSync(browserOut, "w");
  const errFd = fs.openSync(browserErr, "w");

  const args = [
    "--headless=new",
    `--remote-debugging-port=${browserPort}`,
    `--user-data-dir=${state.browserProfileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-gpu",
    "--window-size=1440,900",
    "about:blank",
  ];

  const child = spawn(bin, args, {
    detached: true,
    stdio: ["ignore", outFd, errFd],
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(outFd);
  fs.closeSync(errFd);

  state.browserPid = child.pid;
  state.browserPort = browserPort;
  writeState(state);

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${browserPort}/json/list`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // wait for DevTools port
    }
    await sleep(250);
  }
  fail(`Timed out waiting for headless browser DevTools on port ${browserPort}.`, { bin, browserErr });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (ev) => reject(new Error(`CDP WebSocket error: ${ev.message || "failed"}`)));
      this.ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        }
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function withCdp(state, fn) {
  const wsUrl = await ensureBrowser(state);
  const cdp = new CdpClient(wsUrl);
  await cdp.connect();
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

async function evalInPage(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Page JS error";
    fail(`Browser evaluation failed: ${msg}`);
  }
  return res.result?.value;
}

function formatAxTree(nodes) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const lines = [];

  function walk(nodeId, depth) {
    const node = byId.get(nodeId);
    if (!node) return;
    const role = node.role?.value || "";
    const name = typeof node.name?.value === "string" ? node.name.value.replace(/\s+/g, " ").trim() : "";
    const val = node.value?.value !== undefined ? String(node.value.value) : "";
    const skip = node.ignored || role === "none" || role === "generic" || role === "InlineTextBox";

    let nextDepth = depth;
    if (!skip && (name || val || ["RootWebArea", "main", "navigation", "form", "button", "link", "textbox", "combobox", "heading", "alert", "status"].includes(role))) {
      const attrs = [];
      for (const prop of node.properties || []) {
        if (["checked", "selected", "pressed", "expanded", "disabled", "focused", "level"].includes(prop.name)) {
          const pv = prop.value?.value;
          if (pv !== false && pv !== undefined && pv !== "") {
            attrs.push(`${prop.name}=${pv}`);
          }
        }
      }
      const indent = "  ".repeat(Math.min(depth, 12));
      const namePart = name ? ` "${name.slice(0, 140)}"` : "";
      const valPart = val && val !== name ? ` value="${val.slice(0, 80)}"` : "";
      const attrPart = attrs.length ? ` [${attrs.join(", ")}]` : "";
      lines.push(`${indent}- ${role}${namePart}${valPart}${attrPart}`);
      nextDepth = depth + 1;
    }

    for (const childId of node.childIds || []) {
      walk(childId, nextDepth);
    }
  }

  if (nodes.length > 0) walk(nodes[0].nodeId, 0);
  return lines.join("\n");
}

async function cmdBrowser(sub, positionals, flags) {
  const runId = resolveRunId(flags);
  const state = readState(runId);

  if (!isPidAlive(state.serverPid)) {
    fail(`SpeakUp server (PID ${state.serverPid}) is not running. Run \`launch\` first.`);
  }

  await withCdp(state, async (cdp) => {
    if (sub === "open") {
      const target = positionals[0];
      if (!target) fail("Usage: browser open <pathOrUrl>");
      const url = /^https?:\/\//i.test(target)
        ? target
        : `${state.baseUrl}${target.startsWith("/") ? target : `/${target}`}`;
      await cdp.send("Page.navigate", { url });
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const ready = await evalInPage(cdp, `document.readyState`);
        if (ready === "complete") break;
        await sleep(200);
      }
      await sleep(600);
      const info = await evalInPage(cdp, `({ url: location.href, title: document.title })`);
      printJson({ ok: true, ...info });
      return;
    }

    if (sub === "wait-text") {
      const needle = positionals[0];
      if (!needle) fail("Usage: browser wait-text <substring> [--timeout 15000]");
      const timeoutMs = Number(flags.timeout || 15_000);
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = await evalInPage(
          cdp,
          `(document.body?.innerText || "").includes(${JSON.stringify(needle)})`,
        );
        if (found) {
          const url = await evalInPage(cdp, `location.href`);
          printJson({ ok: true, found: needle, url });
          return;
        }
        await sleep(250);
      }
      const snippet = await evalInPage(cdp, `(document.body?.innerText || "").slice(0, 600)`);
      fail(`Timed out waiting for text "${needle}" after ${timeoutMs}ms.`, { pageTextSnippet: snippet });
    }

    if (sub === "click") {
      const role = typeof flags.role === "string" ? flags.role : null;
      const name = typeof flags.name === "string" ? flags.name : null;
      const text = typeof flags.text === "string" ? flags.text : null;
      const selector = typeof flags.selector === "string" ? flags.selector : null;
      if (!role && !text && !selector) {
        fail("Usage: browser click (--role <role> --name <name> | --text <text> | --selector <css>)");
      }
      const result = await evalInPage(
        cdp,
        `(() => {
          const role = ${JSON.stringify(role)};
          const name = ${JSON.stringify(name)};
          const text = ${JSON.stringify(text)};
          const selector = ${JSON.stringify(selector)};
          const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
          const isVisible = (el) => {
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
          };
          const implicitRole = (el) => {
            const explicit = el.getAttribute("role");
            if (explicit) return explicit;
            const tag = el.tagName.toLowerCase();
            if (tag === "button") return "button";
            if (tag === "a" && el.hasAttribute("href")) return "link";
            if (tag === "select") return "combobox";
            if (tag === "textarea") return "textbox";
            if (tag === "input") {
              const t = (el.getAttribute("type") || "text").toLowerCase();
              if (t === "checkbox") return "checkbox";
              if (t === "radio") return "radio";
              if (t === "submit" || t === "button") return "button";
              return "textbox";
            }
            return "";
          };
          const accessibleName = (el) => {
            const aria = el.getAttribute("aria-label");
            if (aria) return norm(aria);
            if (el.id) {
              const lbl = document.querySelector(\`label[for="\${CSS.escape(el.id)}"]\`);
              if (lbl) return norm(lbl.innerText);
            }
            return norm(el.innerText || el.textContent || el.getAttribute("title") || el.getAttribute("placeholder") || "");
          };

          let target = null;
          if (selector) {
            target = Array.from(document.querySelectorAll(selector)).find(isVisible) || document.querySelector(selector);
          } else if (role) {
            const all = Array.from(document.querySelectorAll("*")).filter((el) => isVisible(el) && implicitRole(el) === role);
            if (name) {
              target = all.find((el) => accessibleName(el) === name) || all.find((el) => accessibleName(el).toLowerCase().includes(name.toLowerCase()));
            } else {
              target = all[0];
            }
          } else if (text) {
            const clickables = Array.from(document.querySelectorAll("button, a, [role='button'], [role='link'], [role='radio'], [role='checkbox'], [onclick], .cursor-pointer")).filter(isVisible);
            target = clickables.find((el) => accessibleName(el) === text)
              || clickables.find((el) => accessibleName(el).toLowerCase().includes(text.toLowerCase()));
          }
          if (!target) return { ok: false, error: "Element not found" };
          target.scrollIntoView({ block: "center", inline: "center" });
          target.click();
          return { ok: true, tag: target.tagName.toLowerCase(), label: accessibleName(target).slice(0, 120) };
        })()`,
      );
      if (!result?.ok) fail(`Could not find element to click.`, { role, name, text, selector });
      await sleep(350);
      printJson(result);
      return;
    }

    if (sub === "fill") {
      const value = flags.value !== undefined ? String(flags.value) : null;
      const label = typeof flags.label === "string" ? flags.label : null;
      const placeholder = typeof flags.placeholder === "string" ? flags.placeholder : null;
      const selector = typeof flags.selector === "string" ? flags.selector : null;
      if (value === null || (!label && !placeholder && !selector)) {
        fail("Usage: browser fill (--label <text> | --placeholder <text> | --selector <css>) --value <val>");
      }
      const result = await evalInPage(
        cdp,
        `(() => {
          const value = ${JSON.stringify(value)};
          const label = ${JSON.stringify(label)};
          const placeholder = ${JSON.stringify(placeholder)};
          const selector = ${JSON.stringify(selector)};
          const norm = (s) => (s || "").replace(/\\s+/g, " ").trim().toLowerCase();
          let el = null;
          if (selector) {
            el = document.querySelector(selector);
          } else if (placeholder) {
            el = Array.from(document.querySelectorAll("input, textarea")).find((i) => norm(i.getAttribute("placeholder")).includes(norm(placeholder)));
          } else if (label) {
            const labels = Array.from(document.querySelectorAll("label"));
            const match = labels.find((l) => norm(l.innerText).includes(norm(label)));
            if (match) {
              if (match.htmlFor) el = document.getElementById(match.htmlFor);
              if (!el) el = match.querySelector("input, textarea");
              if (!el) el = match.parentElement?.querySelector("input, textarea");
            }
            if (!el) {
              el = Array.from(document.querySelectorAll("input, textarea")).find((i) => norm(i.getAttribute("aria-label")).includes(norm(label)));
            }
          }
          if (!el) return { ok: false, error: "Input element not found" };
          const proto = el.tagName.toLowerCase() === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          el.focus();
          if (setter) setter.call(el, value);
          else el.value = value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { ok: true, tag: el.tagName.toLowerCase(), valueLength: el.value.length };
        })()`,
      );
      if (!result?.ok) fail("Could not find input to fill.", { label, placeholder, selector });
      await sleep(200);
      printJson(result);
      return;
    }

    if (sub === "select") {
      const value = flags.value !== undefined ? String(flags.value) : null;
      const label = typeof flags.label === "string" ? flags.label : null;
      const selector = typeof flags.selector === "string" ? flags.selector : null;
      if (value === null || (!label && !selector)) {
        fail("Usage: browser select (--label <text> | --selector <css>) --value <val>");
      }
      const result = await evalInPage(
        cdp,
        `(() => {
          const value = ${JSON.stringify(value)};
          const label = ${JSON.stringify(label)};
          const selector = ${JSON.stringify(selector)};
          const norm = (s) => (s || "").replace(/\\s+/g, " ").trim().toLowerCase();
          let el = null;
          if (selector) {
            el = document.querySelector(selector);
          } else if (label) {
            const selects = Array.from(document.querySelectorAll("select"));
            el = selects.find((s) => norm(s.getAttribute("aria-label")).includes(norm(label)) || norm(s.parentElement?.innerText).includes(norm(label)));
          }
          if (!el) return { ok: false, error: "Select element not found" };
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
          if (setter) setter.call(el, value);
          else el.value = value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          const chosen = el.options[el.selectedIndex];
          return { ok: true, value: el.value, label: chosen ? chosen.text : null };
        })()`,
      );
      if (!result?.ok) fail("Could not find select element.", { label, selector, value });
      await sleep(400);
      printJson(result);
      return;
    }

    if (sub === "snapshot") {
      const outPath = typeof flags.out === "string" ? path.resolve(flags.out) : null;
      if (!outPath) fail("Usage: browser snapshot --out <path>");
      const ax = await cdp.send("Accessibility.getFullAXTree");
      const info = await evalInPage(cdp, `({ url: location.href, title: document.title })`);
      const header = `# ARIA Snapshot\nurl: ${info.url}\ntitle: ${info.title}\ncapturedAt: ${new Date().toISOString()}\n\n`;
      const tree = formatAxTree(ax.nodes || []);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, header + tree + "\n", "utf8");
      printJson({ ok: true, path: outPath, url: info.url, title: info.title, lines: tree.split("\n").length });
      return;
    }

    if (sub === "screenshot") {
      const outPath = typeof flags.out === "string" ? path.resolve(flags.out) : null;
      if (!outPath) fail("Usage: browser screenshot --out <path> [--full-page]");
      const params = { format: "png", captureBeyondViewport: Boolean(flags["full-page"]) };
      const shot = await cdp.send("Page.captureScreenshot", params);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, Buffer.from(shot.data, "base64"));
      const stat = fs.statSync(outPath);
      printJson({ ok: true, path: outPath, bytes: stat.size });
      return;
    }

    if (sub === "eval") {
      const expr = positionals.join(" ");
      if (!expr) fail("Usage: browser eval <jsExpression>");
      const value = await evalInPage(cdp, expr);
      printJson({ ok: true, value });
      return;
    }

    fail(`Unknown browser subcommand: ${sub}`);
  });
}

async function cmdApi(positionals, flags) {
  const runId = resolveRunId(flags);
  const state = readState(runId);
  const method = (positionals[0] || "").toUpperCase();
  const routePath = positionals[1];
  if (!method || !routePath) {
    fail("Usage: api <METHOD> <path> [--body '<json>'] [--use-browser-cookies] [--out <path>]");
  }

  const url = /^https?:\/\//i.test(routePath)
    ? routePath
    : `${state.baseUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;

  const headers = {};
  if (flags.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (flags["use-browser-cookies"] && state.browserPid && isPidAlive(state.browserPid)) {
    await withCdp(state, async (cdp) => {
      const res = await cdp.send("Network.getCookies", { urls: [state.baseUrl] });
      const cookieHeader = (res.cookies || []).map((c) => `${c.name}=${c.value}`).join("; ");
      if (cookieHeader) headers.Cookie = cookieHeader;
    });
  }

  const res = await fetch(url, {
    method,
    headers,
    body: typeof flags.body === "string" ? flags.body : undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });

  const contentType = res.headers.get("content-type") || "";
  const rawText = await res.text();
  let parsed = rawText;
  if (contentType.includes("application/json")) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      // keep raw text
    }
  }

  const result = {
    ok: res.ok,
    status: res.status,
    url,
    location: res.headers.get("location"),
    contentType,
    body: parsed,
  };

  if (typeof flags.out === "string" && flags.out.trim()) {
    const outPath = path.resolve(flags.out.trim());
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2), "utf8");
    printJson({ ok: res.ok, status: res.status, url, savedTo: outPath });
    return;
  }

  printJson(result);
}

async function cmdCleanup(flags) {
  const runId = resolveRunId(flags);
  const state = readState(runId);

  const killedBrowser = state.browserPid ? killPidTree(state.browserPid) : false;
  const killedServer = state.serverPid ? killPidTree(state.serverPid) : false;

  // Give OS a moment to release file handles inside browserProfileDir and `.next/dev/lock`.
  await sleep(600);

  const runDir = runDirFor(runId);
  let removedScratch = false;
  try {
    fs.rmSync(runDir, { recursive: true, force: true });
    removedScratch = true;
  } catch {
    removedScratch = false;
  }

  if (fs.existsSync(LATEST_POINTER)) {
    try {
      const ptr = JSON.parse(fs.readFileSync(LATEST_POINTER, "utf8"));
      if (ptr?.runId === runId) fs.unlinkSync(LATEST_POINTER);
    } catch {
      // ignore
    }
  }

  const evidenceExists = fs.existsSync(state.evidenceDir);
  const evidenceFiles = evidenceExists ? fs.readdirSync(state.evidenceDir, { recursive: true }) : [];

  printJson({
    ok: true,
    runId,
    killedServer,
    killedBrowser,
    removedScratch,
    evidencePreserved: evidenceExists,
    evidenceDir: state.evidenceDir,
    evidenceFileCount: evidenceFiles.length,
  });
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log("Usage: node verify-speakup.mjs <launch|doctor|browser|api|cleanup> [options]");
    process.exit(0);
  }

  if (cmd === "browser") {
    const [sub, ...bRest] = rest;
    const { positionals, flags } = parseFlags(bRest);
    await cmdBrowser(sub, positionals, flags);
    return;
  }

  const { positionals, flags } = parseFlags(rest);
  if (cmd === "launch") return cmdLaunch(flags);
  if (cmd === "doctor") return cmdDoctor(flags);
  if (cmd === "api") return cmdApi(positionals, flags);
  if (cmd === "cleanup") return cmdCleanup(flags);

  fail(`Unknown command: ${cmd}`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
