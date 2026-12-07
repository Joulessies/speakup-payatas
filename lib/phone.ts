const PH_LAST10_RE = /^\d{10}$/;

/** Strips non-digits and returns up to the trailing 10 digits of a Philippine phone number. */
export function extractPhPhoneLast10(raw: unknown): string {
    return String(raw ?? "").replace(/\D/g, "").slice(-10);
}

/** Returns the normalized trailing 10 digits when valid, or null otherwise. */
export function parsePhPhoneLast10(raw: unknown): string | null {
    const digits = extractPhPhoneLast10(raw);
    return PH_LAST10_RE.test(digits) ? digits : null;
}

/** Formats a Philippine phone number as `63XXXXXXXXXX`, throwing on invalid input. */
export function toPh63(raw: unknown): string {
    const digits = parsePhPhoneLast10(raw);
    if (!digits) {
        throw new Error("Enter a valid PH mobile number.");
    }
    return `63${digits}`;
}

/** Formats a Philippine phone number as `+63XXXXXXXXXX`, throwing on invalid input. */
export function toPhE164(raw: unknown): string {
    return `+${toPh63(raw)}`;
}
