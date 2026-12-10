#!/usr/bin/env node
/**
 * Formal verification runner for SpeakUp Payatas SMS OTP and password-reset protocol.
 *
 * Runs three deterministic checks:
 *   1. Git sync-commit drift check across covered product files.
 *   2. Exhaustive TLA+ model checking with pinned TLC v1.7.4 (SHA-256 verified).
 *   3. Real-code execution against unmodified TypeScript sources (replaying every
 *      TLA+ counterexample and asserting every holding invariant live).
 *
 * Exit codes:
 *   0 - Every invariant passes in both TLA+ and real code.
 *   1 - One or more invariants fail (known baseline findings and/or new regressions).
 *   2 - Tooling, syntax, or harness error.
 */

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(SKILL_DIR, "..", "..", "..");
const MODEL_DIR = path.join(SKILL_DIR, "model");
const SPEC_FILE = path.join(MODEL_DIR, "SmsOtpProtocol.tla");

const SYNC_COMMIT = "af4a960663a700c45f171f8f1bcbc5e2be857bbf";
const COVERED_FILES = [
  "lib/sms-otp.ts",
  "lib/password-reset.ts",
  "app/api/auth/sms-otp/route.ts",
  "app/api/auth/forgot-password/route.ts",
  "app/api/auth/login/route.ts",
  "sql/007_sms_otp_sessions.sql",
];

const TLC_VERSION = "1.7.4";
const TLC_URL = "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar";
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

const INVARIANTS = [
  { name: "SingleUseRedemption", baselineBroken: true },
  { name: "AttemptCapRespected", baselineBroken: true },
  { name: "PurposeIsolation", baselineBroken: true },
  { name: "NoLiveOtpAfterResetSendFailure", baselineBroken: true },
  { name: "NoLiveOtpAfterSmsSendFailure", baselineBroken: false },
  { name: "NoRedemptionStartedAfterExpiry", baselineBroken: false },
];

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

async function ensureTlaJar() {
  if (process.env.TLA2TOOLS && fs.existsSync(process.env.TLA2TOOLS)) {
    return process.env.TLA2TOOLS;
  }
  const cacheBase =
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), "speakup-tla")
      : path.join(os.homedir(), ".cache", "speakup-tla");
  const jarPath = path.join(cacheBase, `tla2tools-${TLC_VERSION}.jar`);
  if (fs.existsSync(jarPath) && sha256File(jarPath) === TLC_SHA256) {
    return jarPath;
  }
  fs.mkdirSync(cacheBase, { recursive: true });
  const res = await fetch(TLC_URL);
  if (!res.ok) {
    throw new Error(`Failed to download tla2tools.jar v${TLC_VERSION}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const actual = crypto.createHash("sha256").update(buf).digest("hex");
  if (actual !== TLC_SHA256) {
    throw new Error(`Checksum mismatch for tla2tools.jar: expected ${TLC_SHA256}, got ${actual}`);
  }
  fs.writeFileSync(jarPath, buf);
  return jarPath;
}

function checkGitDrift() {
  try {
    const head = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
    const committedDiff = execFileSync(
      "git",
      ["-C", REPO_ROOT, "diff", "--name-only", `${SYNC_COMMIT}..HEAD`, "--", ...COVERED_FILES],
      { encoding: "utf8", windowsHide: true },
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const workingDiff = execFileSync(
      "git",
      ["-C", REPO_ROOT, "diff", "--name-only", "--", ...COVERED_FILES],
      { encoding: "utf8", windowsHide: true },
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const stagedDiff = execFileSync(
      "git",
      ["-C", REPO_ROOT, "diff", "--cached", "--name-only", "--", ...COVERED_FILES],
      { encoding: "utf8", windowsHide: true },
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const changed = Array.from(new Set([...committedDiff, ...workingDiff, ...stagedDiff]));
    return { syncCommit: SYNC_COMMIT, head, driftedFiles: changed };
  } catch (err) {
    return { syncCommit: SYNC_COMMIT, head: "unknown", driftedFiles: [], error: String(err) };
  }
}

function runTlcPerInvariant(jarPath) {
  const javaBin = process.env.JAVA || "java";
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "speakup-tlc-"));
  fs.copyFileSync(SPEC_FILE, path.join(tmpDir, "SmsOtpProtocol.tla"));
  const results = [];
  try {
    for (const inv of INVARIANTS) {
      const cfgPath = path.join(tmpDir, `${inv.name}.cfg`);
      const metaDir = path.join(tmpDir, `meta-${inv.name}`);
      fs.writeFileSync(
        cfgPath,
        [
          "SPECIFICATION Spec",
          "CONSTANTS",
          "    MaxAttempts = 2",
          '    Workers = {"w1", "w2"}',
          "INVARIANTS",
          "    TypeOK",
          `    ${inv.name}`,
          "",
        ].join("\n"),
        "utf8",
      );
      const run = spawnSync(
        javaBin,
        [
          "-XX:+UseParallelGC",
          "-cp",
          jarPath,
          "tlc2.TLC",
          "-workers",
          "1",
          "-fp",
          "0",
          "-metadir",
          metaDir,
          "-config",
          `${inv.name}.cfg`,
          "SmsOtpProtocol.tla",
        ],
        { cwd: tmpDir, encoding: "utf8", windowsHide: true },
      );
      const output = `${run.stdout || ""}\n${run.stderr || ""}`;
      const statesMatch = output.match(/(\d[\d,]*) distinct states found/);
      const violated = run.status === 12 || /Invariant .* is violated/.test(output);
      const deadlock = run.status === 11 || /Deadlock reached/.test(output);
      if (run.status !== 0 && !violated && !deadlock) {
        throw new Error(`TLC error while checking ${inv.name} (exit ${run.status}):\n${output.slice(-1500)}`);
      }
      const stepLines = output
        .split(/\r?\n/)
        .filter((line) => /^State \d+: <.+>/.test(line))
        .map((line) => line.trim());
      results.push({
        invariant: inv.name,
        holds: run.status === 0,
        baselineBroken: inv.baselineBroken,
        distinctStates: statesMatch ? statesMatch[1] : null,
        traceSteps: stepLines,
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return results;
}

function installBoundaryHooks() {
  const harness = {
    table: new Map(),
    selectError: null,
    selectBarrierCount: 0,
    selectBarrierQueue: [],
    smsSent: [],
    lastSmsAttempt: null,
    emailSent: [],
    failNextSms: false,
    failNextEmail: false,
    updatedPasswords: [],
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      email: "resident@example.com",
      phone_e164: "9171234567",
      password_hash: "initial-hash",
      role: "user",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      suspended_until: null,
    },
    reset() {
      this.table.clear();
      this.selectError = null;
      this.selectBarrierCount = 0;
      this.selectBarrierQueue = [];
      this.smsSent = [];
      this.lastSmsAttempt = null;
      this.emailSent = [];
      this.failNextSms = false;
      this.failNextEmail = false;
      this.updatedPasswords = [];
    },
    armSelectBarrier(count) {
      this.selectBarrierCount = count;
      this.selectBarrierQueue = [];
    },
    async waitSelectBarrier() {
      if (this.selectBarrierCount <= 0) return;
      await new Promise((resolve) => {
        this.selectBarrierQueue.push(resolve);
        if (this.selectBarrierQueue.length >= this.selectBarrierCount) {
          const q = this.selectBarrierQueue;
          this.selectBarrierQueue = [];
          this.selectBarrierCount = 0;
          for (const fn of q) fn();
        }
      });
    },
  };
  globalThis.__OTP_HARNESS__ = harness;

  const virtualModules = {
    "virtual:supabase-server": `
      export function getSupabaseAdmin() {
        const h = globalThis.__OTP_HARNESS__;
        return {
          from(tableName) {
            if (tableName !== "sms_otp_sessions") {
              throw new Error("Unexpected table in OTP harness: " + tableName);
            }
            return {
              select() {
                return {
                  eq(col, val) {
                    return {
                      async maybeSingle() {
                        if (h.selectError) return { data: null, error: { message: h.selectError } };
                        const row = h.table.get(val);
                        const snapshot = row ? { ...row } : null;
                        await h.waitSelectBarrier();
                        return { data: snapshot, error: null };
                      },
                    };
                  },
                };
              },
              async upsert(row) {
                h.table.set(row.phone_last10, { ...row });
                return { error: null };
              },
              update(patch) {
                return {
                  async eq(col, val) {
                    const existing = h.table.get(val);
                    if (existing) h.table.set(val, { ...existing, ...patch });
                    return { error: null };
                  },
                };
              },
              delete() {
                return {
                  async eq(col, val) {
                    h.table.delete(val);
                    return { error: null };
                  },
                  async lt(col, isoCutoff) {
                    const cutoff = new Date(isoCutoff).getTime();
                    for (const [k, row] of h.table.entries()) {
                      if (new Date(row.expires_at).getTime() < cutoff) h.table.delete(k);
                    }
                    return { error: null };
                  },
                };
              },
            };
          },
        };
      }
    `,
    "virtual:vonage-sms": `
      export async function sendVonageSms(phone, message) {
        const h = globalThis.__OTP_HARNESS__;
        h.lastSmsAttempt = { phone, message };
        if (h.failNextSms) {
          h.failNextSms = false;
          throw new Error("Simulated Vonage delivery failure");
        }
        h.smsSent.push({ phone, message });
      }
    `,
    "virtual:brevo-email": `
      export async function sendBrevoEmail(payload) {
        const h = globalThis.__OTP_HARNESS__;
        if (h.failNextEmail) {
          h.failNextEmail = false;
          throw new Error("Simulated Brevo email failure");
        }
        h.emailSent.push(payload);
      }
    `,
    "virtual:app-users": `
      export async function getUserByEmail(email) {
        const u = globalThis.__OTP_HARNESS__.user;
        return u.email === email.trim().toLowerCase() ? u : null;
      }
      export async function getUserByPhoneLast10(phone) {
        const u = globalThis.__OTP_HARNESS__.user;
        return u.phone_e164 === phone ? u : null;
      }
      export async function updateUserPassword(userId, newPassword) {
        globalThis.__OTP_HARNESS__.updatedPasswords.push({ userId, newPassword });
      }
    `,
    "virtual:next-server": `
      export class NextResponse extends Response {
        static json(data, init = {}) {
          return new Response(JSON.stringify(data), {
            status: init.status ?? 200,
            headers: { "content-type": "application/json", ...(init.headers || {}) },
          });
        }
      }
    `,
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@/lib/supabase-server") return { url: "virtual:supabase-server", shortCircuit: true };
      if (specifier === "@/lib/vonage-sms") return { url: "virtual:vonage-sms", shortCircuit: true };
      if (specifier === "@/lib/brevo-email") return { url: "virtual:brevo-email", shortCircuit: true };
      if (specifier === "@/lib/app-users") return { url: "virtual:app-users", shortCircuit: true };
      if (specifier === "next/server") return { url: "virtual:next-server", shortCircuit: true };
      if (specifier.startsWith("@/")) {
        const rel = specifier.slice(2);
        const tsPath = path.join(REPO_ROOT, `${rel}.ts`);
        if (fs.existsSync(tsPath)) {
          return { url: pathToFileURL(tsPath).href, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url in virtualModules) {
        return { format: "module", source: virtualModules[url], shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });

  return harness;
}

async function runRealCodeReplays() {
  const harness = installBoundaryHooks();
  const smsOtpMod = await import(pathToFileURL(path.join(REPO_ROOT, "lib/sms-otp.ts")).href);
  const smsRouteMod = await import(pathToFileURL(path.join(REPO_ROOT, "app/api/auth/sms-otp/route.ts")).href);
  const forgotRouteMod = await import(pathToFileURL(path.join(REPO_ROOT, "app/api/auth/forgot-password/route.ts")).href);

  const checks = [];
  const origDateNow = Date.now;

  // 1. SingleUseRedemption (concurrent verifySmsOtp SELECT -> DELETE TOCTOU)
  {
    harness.reset();
    const phone = "9170000001";
    const issued = await smsOtpMod.issueSmsOtp(phone);
    harness.armSelectBarrier(2);
    const [r1, r2] = await Promise.all([
      smsOtpMod.verifySmsOtp(phone, issued.code),
      smsOtpMod.verifySmsOtp(phone, issued.code),
    ]);
    const bothSucceeded = r1.ok === true && r2.ok === true;
    checks.push({
      invariant: "SingleUseRedemption",
      holds: !bothSucceeded,
      baselineBroken: true,
      detail: bothSucceeded
        ? "Reproduced: 2 concurrent verifySmsOtp() calls both returned { ok: true } for one OTP."
        : `Single-use enforced: r1.ok=${r1.ok}, r2.ok=${r2.ok}.`,
    });
  }

  // 2. AttemptCapRespected (DB -> memory fallback attempt desync)
  {
    harness.reset();
    const phone = "9170000002";
    const issued = await smsOtpMod.issueSmsOtp(phone);
    const wrong = issued.code === "111111" ? "222222" : "111111";
    let wrongAcceptedBeforeLockout = 0;
    for (let i = 0; i < 4; i++) {
      const r = await smsOtpMod.verifySmsOtp(phone, wrong);
      if (!r.ok && /attempt\(s\) left/i.test(r.error)) wrongAcceptedBeforeLockout++;
    }
    // Transient DB read error triggers fallback to stale memoryOtpSessions (still has 5 attemptsLeft).
    harness.selectError = "Simulated transient Supabase read failure";
    let lockedOn5th = false;
    for (let i = 0; i < 5; i++) {
      const r = await smsOtpMod.verifySmsOtp(phone, wrong);
      if (i === 0 && /Too many failed attempts/i.test(r.error)) lockedOn5th = true;
      if (!r.ok && /attempt\(s\) left/i.test(r.error)) wrongAcceptedBeforeLockout++;
    }
    const extraGuessAccepted = wrongAcceptedBeforeLockout > 4 && !lockedOn5th;
    checks.push({
      invariant: "AttemptCapRespected",
      holds: !extraGuessAccepted,
      baselineBroken: true,
      detail: extraGuessAccepted
        ? `Reproduced: after 4 wrong DB guesses + transient DB error, memoryOtpSessions granted ${wrongAcceptedBeforeLockout} non-lockout guesses (>4 before lockout).`
        : "Attempt cap locked out on 5th wrong guess across DB and memory fallback.",
    });
  }

  // 3. PurposeIsolation (SMS login code accepted by PATCH /api/auth/forgot-password)
  {
    harness.reset();
    const phone = harness.user.phone_e164;
    const reqSms = new Request("http://127.0.0.1/api/auth/sms-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    const smsRes = await smsRouteMod.POST(reqSms);
    const smsMsg = harness.smsSent[0]?.message || "";
    const codeMatch = smsMsg.match(/\b(\d{6})\b/);
    const smsCode = codeMatch ? codeMatch[1] : "";
    const patchReq = new Request("http://127.0.0.1/api/auth/forgot-password", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        identifier: harness.user.email,
        token: smsCode,
        newPassword: "StrongPassword!99",
      }),
    });
    const patchRes = await forgotRouteMod.PATCH(patchReq);
    const crossPurposeSucceeded = smsRes.status === 200 && patchRes.status === 200 && harness.updatedPasswords.length === 1;
    checks.push({
      invariant: "PurposeIsolation",
      holds: !crossPurposeSucceeded,
      baselineBroken: true,
      detail: crossPurposeSucceeded
        ? "Reproduced: OTP issued by POST /api/auth/sms-otp succeeded at PATCH /api/auth/forgot-password and changed the password."
        : `Cross-purpose rejected (PATCH status ${patchRes.status}).`,
    });
  }

  // 4. NoLiveOtpAfterResetSendFailure (POST /api/auth/forgot-password leaves OTP active on 503)
  {
    harness.reset();
    harness.failNextEmail = true;
    const reqReset = new Request("http://127.0.0.1/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "request", identifier: harness.user.email }),
    });
    const resetRes = await forgotRouteMod.POST(reqReset);
    const leakedRow = harness.table.get(harness.user.phone_e164);
    let redeemableAfterFailure = false;
    if (leakedRow?.code) {
      const check = await smsOtpMod.verifySmsOtp(harness.user.phone_e164, leakedRow.code);
      redeemableAfterFailure = check.ok === true;
    }
    checks.push({
      invariant: "NoLiveOtpAfterResetSendFailure",
      holds: resetRes.status === 503 && !redeemableAfterFailure && !leakedRow,
      baselineBroken: true,
      detail: redeemableAfterFailure
        ? `Reproduced: POST /api/auth/forgot-password returned HTTP ${resetRes.status} on Brevo failure, yet the OTP remained live and verified ok: true.`
        : "Failed reset delivery left no active OTP.",
    });
  }

  // 5. NoLiveOtpAfterSmsSendFailure (HOLDING invariant on real app/api/auth/sms-otp/route.ts)
  {
    harness.reset();
    harness.failNextSms = true;
    const phone = "9170000005";
    const reqSms = new Request("http://127.0.0.1/api/auth/sms-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    const smsRes = await smsRouteMod.POST(reqSms);
    const dbRowAfterFail = harness.table.get(phone);
    // Always verify memoryOtpSessions was cleared, even if the DB row was deleted.
    const attemptedCodeMatch = harness.lastSmsAttempt?.message?.match(/\b(\d{6})\b/);
    const attemptedCode = attemptedCodeMatch ? attemptedCodeMatch[1] : dbRowAfterFail?.code;
    harness.selectError = "force memory check";
    let memCleared = false;
    if (attemptedCode) {
      const memCheck = await smsOtpMod.verifySmsOtp(phone, attemptedCode);
      memCleared = !memCheck.ok;
    }
    const holds = smsRes.status === 503 && !dbRowAfterFail && memCleared;
    checks.push({
      invariant: "NoLiveOtpAfterSmsSendFailure",
      holds,
      baselineBroken: false,
      detail: holds
        ? "Passed: POST /api/auth/sms-otp returned HTTP 503 and invalidated both Supabase and memoryOtpSessions."
        : `REGRESSION: HTTP ${smsRes.status}, dbRowPresent=${Boolean(dbRowAfterFail)}, memCleared=${memCleared}.`,
    });
  }

  // 6. NoRedemptionStartedAfterExpiry (HOLDING invariant on BOTH DB and memory fallback paths)
  {
    harness.reset();
    const baseTime = origDateNow();
    try {
      Date.now = () => baseTime;
      const phoneDb = "9170000006";
      const issuedDb = await smsOtpMod.issueSmsOtp(phoneDb);
      const phoneMem = "9170000007";
      const issuedMem = await smsOtpMod.issueSmsOtp(phoneMem);

      // Advance clock past OTP_TTL_MS (5 minutes + 1 second).
      Date.now = () => baseTime + 5 * 60 * 1000 + 1000;

      // Test DB path without deleteExpiredSessions hiding an expiry-check bug:
      // keep row in table by putting expires_at equal to current now (<= now, not < now).
      const rowDb = harness.table.get(phoneDb);
      rowDb.expires_at = new Date(baseTime + 5 * 60 * 1000 + 1000).toISOString();
      const dbRes = await smsOtpMod.verifySmsOtp(phoneDb, issuedDb.code);

      // Test memory fallback path explicitly.
      harness.selectError = "force memory fallback";
      const memRes = await smsOtpMod.verifySmsOtp(phoneMem, issuedMem.code);

      const holds = dbRes.ok === false && memRes.ok === false;
      checks.push({
        invariant: "NoRedemptionStartedAfterExpiry",
        holds,
        baselineBroken: false,
        detail: holds
          ? "Passed: expired OTP rejected on both DB path and memory fallback path."
          : `REGRESSION: expired OTP accepted (dbRes.ok=${dbRes.ok}, memRes.ok=${memRes.ok}).`,
      });
    } finally {
      Date.now = origDateNow;
    }
  }

  return checks;
}

async function main() {
  const drift = checkGitDrift();
  const jarPath = await ensureTlaJar();
  const tlcResults = runTlcPerInvariant(jarPath);
  const codeResults = await runRealCodeReplays();

  const codeByName = new Map(codeResults.map((c) => [c.invariant, c]));
  const combined = tlcResults.map((t) => {
    const code = codeByName.get(t.invariant);
    const holdsBoth = t.holds && Boolean(code?.holds);
    const newRegression = !t.baselineBroken && (!t.holds || !code?.holds);
    return {
      invariant: t.invariant,
      tlcHolds: t.holds,
      realCodeHolds: code ? code.holds : null,
      baselineBroken: t.baselineBroken,
      status: holdsBoth ? "PASS" : newRegression ? "NEW_REGRESSION" : "BASELINE_FINDING",
      distinctStates: t.distinctStates,
      realCodeDetail: code?.detail ?? null,
    };
  });

  const hasNewRegression = combined.some((c) => c.status === "NEW_REGRESSION");
  const hasAnyFailure = combined.some((c) => c.status !== "PASS");

  console.log(
    JSON.stringify(
      {
        ok: !hasAnyFailure,
        hasNewRegression,
        tool: { name: "TLC", version: TLC_VERSION, jar: jarPath },
        sync: drift,
        results: combined,
      },
      null,
      2,
    ),
  );

  process.exit(hasAnyFailure ? 1 : 0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(2);
});
