export type UserRole = "admin" | "staff" | "user";
export interface AuthPayload {
    role: UserRole;
    username: string;
    phone?: string;
    exp: number;
}
export const AUTH_COOKIE_NAME = "speakup_auth";
const encoder = new TextEncoder();

const DEV_FALLBACK_SECRET = "speakup-dev-secret-change-me";
const DEV_FALLBACK_PASSWORDS = {
    admin: "admin123",
    staff: "staff123",
    user: "user123",
} as const;

function isProduction(): boolean {
    return process.env.NODE_ENV === "production";
}

export function getAuthSecret(): string {
    const secret = process.env.BETTER_AUTH_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
    if (secret) {
        return secret;
    }
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (serviceRoleKey) {
        return `speakup-auth-v1:${serviceRoleKey}`;
    }
    if (isProduction()) {
        throw new Error("Missing BETTER_AUTH_SECRET or AUTH_SECRET environment variable in production.");
    }
    return DEV_FALLBACK_SECRET;
}

async function digestHex(input: string) {
    const bytes = encoder.encode(input);
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}
export async function signAuthPayload(payload: AuthPayload) {
    const encoded = encodeURIComponent(JSON.stringify(payload));
    const signature = await digestHex(`${getAuthSecret()}.${encoded}`);
    return `${encoded}.${signature}`;
}
export async function verifyAuthToken(token: string | undefined | null) {
    if (!token)
        return null;
    const dot = token.lastIndexOf(".");
    if (dot <= 0)
        return null;
    const encoded = token.slice(0, dot);
    const signature = token.slice(dot + 1);
    if (!encoded || !signature)
        return null;
    try {
        const expected = await digestHex(`${getAuthSecret()}.${encoded}`);
        if (expected !== signature)
            return null;
        const payload = JSON.parse(decodeURIComponent(encoded)) as AuthPayload;
        if (!payload?.role || !payload?.username || !payload?.exp)
            return null;
        if (Date.now() > payload.exp)
            return null;
        return payload;
    }
    catch {
        return null;
    }
}
/** For short-lived values that must never pass as a session, like a Google sign-up still waiting for a mobile number. */
export async function signScopedToken(scope: string, value: object, ttlSeconds: number) {
    const encoded = encodeURIComponent(JSON.stringify({ ...value, exp: Date.now() + ttlSeconds * 1000 }));
    const signature = await digestHex(`${getAuthSecret()}:${scope}.${encoded}`);
    return `${encoded}.${signature}`;
}
export async function verifyScopedToken<T extends object>(scope: string, token: string | undefined | null): Promise<T | null> {
    if (!token)
        return null;
    const dot = token.lastIndexOf(".");
    if (dot <= 0)
        return null;
    const encoded = token.slice(0, dot);
    try {
        const expected = await digestHex(`${getAuthSecret()}:${scope}.${encoded}`);
        if (expected !== token.slice(dot + 1))
            return null;
        const value = JSON.parse(decodeURIComponent(encoded)) as T & { exp?: unknown };
        return typeof value.exp === "number" && Date.now() <= value.exp ? value : null;
    }
    catch {
        return null;
    }
}
export function getSystemUsernames() {
    return {
        admin: process.env.ADMIN_USERNAME?.trim() || "admin",
        staff: process.env.STAFF_USERNAME?.trim() || "staff",
        user: process.env.USER_USERNAME?.trim() || "user",
    };
}

export function getOptionalSystemPassword(role: "admin" | "staff"): string | null {
    const envKey = role === "admin" ? "ADMIN_PASSWORD" : "STAFF_PASSWORD";
    const value = process.env[envKey]?.trim();
    if (value) {
        return value;
    }
    if (isProduction()) {
        return null;
    }
    return DEV_FALLBACK_PASSWORDS[role];
}

function resolveCredentialPassword(envKey: "ADMIN_PASSWORD" | "STAFF_PASSWORD", devFallback: string): string {
    const value = process.env[envKey]?.trim();
    if (value) {
        return value;
    }
    if (isProduction()) {
        throw new Error(`Missing ${envKey} environment variable in production.`);
    }
    return devFallback;
}

export function getAllowedCredentials() {
    const usernames = getSystemUsernames();
    const userPassword = process.env.USER_PASSWORD?.trim();
    return {
        admin: {
            username: usernames.admin,
            password: resolveCredentialPassword("ADMIN_PASSWORD", DEV_FALLBACK_PASSWORDS.admin),
        },
        staff: {
            username: usernames.staff,
            password: resolveCredentialPassword("STAFF_PASSWORD", DEV_FALLBACK_PASSWORDS.staff),
        },
        user: {
            username: usernames.user,
            password: userPassword || (isProduction() ? "" : DEV_FALLBACK_PASSWORDS.user),
        },
    };
}
