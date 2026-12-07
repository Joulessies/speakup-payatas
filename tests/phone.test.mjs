import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractPhPhoneLast10, parsePhPhoneLast10, toPh63, toPhE164 } from "../lib/phone.ts";

describe("lib/phone", () => {
    it("extracts trailing 10 digits from common PH formats", () => {
        assert.equal(extractPhPhoneLast10("09171234567"), "9171234567");
        assert.equal(extractPhPhoneLast10("+63 917-123-4567"), "9171234567");
        assert.equal(extractPhPhoneLast10("639171234567"), "9171234567");
        assert.equal(extractPhPhoneLast10("9171234567"), "9171234567");
        assert.equal(extractPhPhoneLast10("09171"), "09171");
        assert.equal(extractPhPhoneLast10(null), "");
    });

    it("parses valid 10-digit PH numbers and rejects incomplete input", () => {
        assert.equal(parsePhPhoneLast10("+63 917 123 4567"), "9171234567");
        assert.equal(parsePhPhoneLast10("09171234567"), "9171234567");
        assert.equal(parsePhPhoneLast10("12345"), null);
        assert.equal(parsePhPhoneLast10(""), null);
        assert.equal(parsePhPhoneLast10(undefined), null);
    });

    it("formats valid numbers to 63 and +63 E.164 and rejects invalid targets", () => {
        assert.equal(toPh63("0917-123-4567"), "639171234567");
        assert.equal(toPhE164("0917-123-4567"), "+639171234567");
        assert.equal(toPhE164("+639171234567"), "+639171234567");
        assert.throws(() => toPh63("123"), /valid PH mobile number/i);
        assert.throws(() => toPhE164(""), /valid PH mobile number/i);
    });
});
