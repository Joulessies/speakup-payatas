import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    getAllowedCredentials,
    signAuthPayload,
    signScopedToken,
    verifyAuthToken,
    verifyScopedToken,
} from "../lib/auth.ts";

const ENV_KEYS = [
    "NODE_ENV",
    "BETTER_AUTH_SECRET",
    "AUTH_SECRET",
    "ADMIN_USERNAME",
    "ADMIN_PASSWORD",
    "STAFF_USERNAME",
    "STAFF_PASSWORD",
    "USER_USERNAME",
    "USER_PASSWORD",
];

async function withEnv(overrides, fn) {
    const previous = new Map();
    for (const key of ENV_KEYS) {
        previous.set(key, process.env[key]);
        delete process.env[key];
    }
    for (const [key, value] of Object.entries(overrides)) {
        if (value !== undefined) {
            process.env[key] = value;
        }
    }
    try {
        return await fn();
    } finally {
        for (const [key, value] of previous.entries()) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
}

describe("lib/auth fail-closed behavior", () => {
    it("refuses to sign or verify tokens in production without BETTER_AUTH_SECRET or AUTH_SECRET", async () => {
        await withEnv({ NODE_ENV: "production" }, async () => {
            await assert.rejects(
                () => signAuthPayload({ role: "admin", username: "admin", exp: Date.now() + 60_000 }),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            await assert.rejects(
                () => verifyAuthToken("payload.signature"),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            await assert.rejects(
                () => signScopedToken("google-signup", { email: "a@b.com" }, 60),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            await assert.rejects(
                () => verifyScopedToken("google-signup", "payload.signature"),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            // Missing cookie stays a clean unauthenticated null without throwing.
            assert.equal(await verifyAuthToken(null), null);
        });
    });

    it("rejects whitespace-only secrets in production", async () => {
        await withEnv({ NODE_ENV: "production", BETTER_AUTH_SECRET: "   ", AUTH_SECRET: "\t" }, async () => {
            await assert.rejects(
                () => signAuthPayload({ role: "user", username: "resident", exp: Date.now() + 60_000 }),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
        });
    });

    it("signs and verifies tokens in production when BETTER_AUTH_SECRET or AUTH_SECRET is set", async () => {
        await withEnv({ NODE_ENV: "production", AUTH_SECRET: "prod-secret-value-1234567890" }, async () => {
            const payload = { role: "staff", username: "staff", exp: Date.now() + 60_000 };
            const token = await signAuthPayload(payload);
            const verified = await verifyAuthToken(token);
            assert.deepEqual(verified, payload);
        });
    });

    it("refuses default admin/staff/user passwords in production", async () => {
        await withEnv({ NODE_ENV: "production" }, () => {
            assert.throws(() => getAllowedCredentials(), /ADMIN_PASSWORD/);
        });

        await withEnv({ NODE_ENV: "production", ADMIN_PASSWORD: "real-admin-password" }, () => {
            assert.throws(() => getAllowedCredentials(), /STAFF_PASSWORD/);
        });

        await withEnv(
            {
                NODE_ENV: "production",
                ADMIN_PASSWORD: "real-admin-password",
                STAFF_PASSWORD: "real-staff-password",
            },
            () => {
                const creds = getAllowedCredentials();
                assert.equal(creds.admin.password, "real-admin-password");
                assert.equal(creds.staff.password, "real-staff-password");
                assert.equal(creds.user.password, "");
                assert.notEqual(creds.admin.password, "admin123");
                assert.notEqual(creds.staff.password, "staff123");
                assert.notEqual(creds.user.password, "user123");
            },
        );
    });

    it("keeps dev fallback convenience in non-production environments", async () => {
        await withEnv({ NODE_ENV: "development" }, async () => {
            const creds = getAllowedCredentials();
            assert.equal(creds.admin.password, "admin123");
            assert.equal(creds.staff.password, "staff123");
            assert.equal(creds.user.password, "user123");

            const payload = { role: "user", username: "dev-user", exp: Date.now() + 60_000 };
            const token = await signAuthPayload(payload);
            assert.deepEqual(await verifyAuthToken(token), payload);
        });
    });
});
