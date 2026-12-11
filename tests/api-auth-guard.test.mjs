import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const SESSION_GUARDS = new Set([
    "requireAdminSession",
    "requireStaffSession",
    "getSessionFromCookies",
]);

/**
 * Endpoints that intentionally accept unauthenticated or self-authenticating
 * requests (e.g. login/OTP flows, anonymous resident reporting, public boards).
 * Every other handler in `app/api/**\/route.ts` MUST call a session guard from
 * `@/lib/api-session`.
 */
const PUBLIC_HANDLERS = new Set([
    // Authentication & sign-up flows
    "app/api/auth/email-otp-target/route.ts:POST",
    "app/api/auth/firebase-phone/route.ts:POST",
    "app/api/auth/forgot-password/route.ts:POST",
    "app/api/auth/forgot-password/route.ts:PATCH",
    "app/api/auth/google/callback/route.ts:GET",
    "app/api/auth/google/route.ts:GET",
    "app/api/auth/google/signup/route.ts:GET",
    "app/api/auth/google/signup/route.ts:POST",
    "app/api/auth/google/signup/route.ts:DELETE",
    "app/api/auth/login/route.ts:POST",
    "app/api/auth/logout/route.ts:POST",
    "app/api/auth/me/route.ts:GET",
    "app/api/auth/sms-otp/route.ts:POST",
    "app/api/auth/supabase-email/route.ts:POST",
    "app/api/auth/supabase-phone/route.ts:POST",

    // Public resident feeds, anonymous reporting, and resident-hash endpoints
    "app/api/classify/route.ts:POST",
    "app/api/clusters/route.ts:POST",
    "app/api/feedback/route.ts:GET",
    "app/api/feedback/route.ts:POST",
    "app/api/notifications/route.ts:GET",
    "app/api/notifications/route.ts:PATCH",
    "app/api/notifications/route.ts:DELETE",
    "app/api/reports/my/route.ts:GET",
    "app/api/reports/route.ts:GET",
    "app/api/reports/route.ts:POST",
    "app/api/summary/route.ts:GET",
    "app/api/track/route.ts:GET",
    "app/api/transparency/route.ts:GET",
    "app/api/upvote/route.ts:GET",
    "app/api/upvote/route.ts:POST",
]);

function walkRouteFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkRouteFiles(full));
        } else if (entry.name === "route.ts") {
            out.push(full.split(path.sep).join("/"));
        }
    }
    return out.sort();
}

function collectCalledIdentifiers(node) {
    const calls = new Set();
    function visit(n) {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
            calls.add(n.expression.text);
        }
        ts.forEachChild(n, visit);
    }
    visit(node);
    return calls;
}

function analyzeRouteFile(filePath) {
    const src = fs.readFileSync(filePath, "utf8");
    const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    const localHelperCalls = new Map();
    const exportedHandlers = [];

    for (const stmt of sf.statements) {
        const isExported = Boolean(
            stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
        );
        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
            const name = stmt.name.text;
            const calls = collectCalledIdentifiers(stmt);
            if (isExported && HTTP_METHODS.has(name)) {
                exportedHandlers.push({ method: name, calls });
            } else {
                localHelperCalls.set(name, calls);
            }
        } else if (ts.isVariableStatement(stmt) && isExported) {
            for (const decl of stmt.declarationList.declarations) {
                if (ts.isIdentifier(decl.name) && HTTP_METHODS.has(decl.name.text) && decl.initializer) {
                    exportedHandlers.push({
                        method: decl.name.text,
                        calls: collectCalledIdentifiers(decl.initializer),
                    });
                }
            }
        }
    }

    function reachesSessionGuard(calls, visited = new Set()) {
        for (const fn of calls) {
            if (SESSION_GUARDS.has(fn)) return true;
            if (!visited.has(fn) && localHelperCalls.has(fn)) {
                visited.add(fn);
                if (reachesSessionGuard(localHelperCalls.get(fn), visited)) return true;
            }
        }
        return false;
    }

    return exportedHandlers.map(({ method, calls }) => ({
        key: `${filePath}:${method}`,
        hasGuard: reachesSessionGuard(calls),
    }));
}

describe("API route authorization guard", () => {
    it("requires every non-public API handler to call a session guard from @/lib/api-session", () => {
        const routeFiles = walkRouteFiles("app/api");
        const unguarded = [];
        const seenKeys = new Set();

        for (const file of routeFiles) {
            for (const { key, hasGuard } of analyzeRouteFile(file)) {
                seenKeys.add(key);
                if (!PUBLIC_HANDLERS.has(key) && !hasGuard) {
                    unguarded.push(key);
                }
            }
        }

        assert.deepEqual(
            unguarded,
            [],
            `Unprotected API handler(s) found without a session guard (${[...SESSION_GUARDS].join(", ")} from '@/lib/api-session'):\n` +
                unguarded.map((k) => `  - ${k}`).join("\n") +
                "\nAdd a session guard, or if intentionally public, document it in PUBLIC_HANDLERS in tests/api-auth-guard.test.mjs.",
        );

        const staleAllowlist = [...PUBLIC_HANDLERS].filter((key) => !seenKeys.has(key));
        assert.deepEqual(
            staleAllowlist,
            [],
            `Stale entries in PUBLIC_HANDLERS (no matching handler found): ${staleAllowlist.join(", ")}`,
        );
    });
});
