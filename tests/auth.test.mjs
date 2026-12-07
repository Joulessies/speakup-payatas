import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    getAllowedCredentials,
    getOptionalSystemPassword,
    getSystemUsernames,
    signAuthPayload,
    signScopedToken,
    verifyAuthToken,
    verifyScopedToken,
} from "../lib/auth.ts";

const ENV_KEYS = [
    "NODE_ENV",
    "BETTER_AUTH_SECRET",
    "AUTH_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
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
    it("refuses to sign and fails closed on verify without throwing when all secrets are unset in production", async () => {
        await withEnv({ NODE_ENV: "production" }, async () => {
            await assert.rejects(
                () => signAuthPayload({ role: "admin", username: "admin", exp: Date.now() + 60_000 }),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            await assert.rejects(
                () => signScopedToken("google-signup", { email: "a@b.com" }, 60),
                /BETTER_AUTH_SECRET|AUTH_SECRET/,
            );
            // Verification must fail closed as null without crashing proxy/layout with HTTP 500.
            assert.equal(await verifyAuthToken("payload.signature"), null);
            assert.equal(await verifyScopedToken("google-signup", "payload.signature"), null);
            assert.equal(await verifyAuthToken(null), null);
        });
    });

    it("rejects whitespace-only secrets in production", async () => {
        await withEnv(
            {
                NODE_ENV: "production",
                BETTER_AUTH_SECRET: "   ",
                AUTH_SECRET: "\t",
                SUPABASE_SERVICE_ROLE_KEY: "   ",
            },
            async () => {
                await assert.rejects(
                    () => signAuthPayload({ role: "user", username: "resident", exp: Date.now() + 60_000 }),
                    /BETTER_AUTH_SECRET|AUTH_SECRET/,
                );
                assert.equal(await verifyAuthToken("payload.signature"), null);
            },
        );
    });

    it("derives a production signing secret from SUPABASE_SERVICE_ROLE_KEY when auth secrets are unset", async () => {
        let devToken = "";
        await withEnv({ NODE_ENV: "development" }, async () => {
            devToken = await signAuthPayload({ role: "admin", username: "admin", exp: Date.now() + 60_000 });
        });

        await withEnv(
            {
                NODE_ENV: "production",
                SUPABASE_SERVICE_ROLE_KEY: "sb_secret_example_server_only_key_1234567890",
            },
            async () => {
                // Tokens forged with the dev fallback secret must never verify in production.
                assert.equal(await verifyAuthToken(devToken), null);

                const payload = { role: "user", username: "resident@example.com", exp: Date.now() + 60_000 };
                const token = await signAuthPayload(payload);
                assert.deepEqual(await verifyAuthToken(token), payload);
            },
        );
    });

    it("signs and verifies tokens in production when BETTER_AUTH_SECRET or AUTH_SECRET is set", async () => {
        await withEnv({ NODE_ENV: "production", AUTH_SECRET: "prod-secret-value-1234567890" }, async () => {
            const payload = { role: "staff", username: "staff", exp: Date.now() + 60_000 };
            const token = await signAuthPayload(payload);
            const verified = await verifyAuthToken(token);
            assert.deepEqual(verified, payload);
        });
    });

    it("returns null for optional system passwords in production without throwing or falling back to defaults", async () => {
        await withEnv({ NODE_ENV: "production" }, () => {
            assert.deepEqual(getSystemUsernames(), { admin: "admin", staff: "staff", user: "user" });
            assert.equal(getOptionalSystemPassword("admin"), null);
            assert.equal(getOptionalSystemPassword("staff"), null);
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
