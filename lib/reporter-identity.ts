import { createHash } from "crypto";
import { getSessionFromCookies } from "@/lib/api-session";
import { getUserByEmail, getUserByPhoneLast10 } from "@/lib/app-users";

/** Same salt the browser uses, so a device hash and an account hash stay comparable. */
export function hashReporterKey(raw: string) {
    const salt = process.env.NEXT_PUBLIC_HASH_SALT ?? "speakup-payatas-default-salt";
    return createHash("sha256").update(`${raw}:${salt}`).digest("hex");
}

/** Stable across browsers. Reports filed while signed in use this instead of the laptop's device id. */
export async function accountReporterHashFromSession(): Promise<string | null> {
    const session = await getSessionFromCookies();
    if (!session || session.role !== "user")
        return null;
    const identifier = session.email ?? session.username;
    const user = identifier.includes("@")
        ? await getUserByEmail(identifier)
        : await getUserByPhoneLast10(identifier.replace(/\D/g, "").slice(-10));
    if (!user)
        return null;
    return hashReporterKey(`account:${user.id}`);
}
