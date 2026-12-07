import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
const eslintConfig = defineConfig([
    ...nextVitals,
    ...nextTs,
    {
        rules: {
            "@typescript-eslint/no-explicit-any": "warn",
            "react-hooks/set-state-in-effect": "warn",
            "react-hooks/immutability": "warn",
            "react-hooks/static-components": "warn",
        },
    },
    {
        ignores: ["lib/phone.ts"],
        rules: {
            "no-restricted-syntax": [
                "error",
                {
                    selector:
                        'CallExpression[callee.property.name="slice"][arguments.0.type="UnaryExpression"][arguments.0.operator="-"][arguments.0.argument.value=10][callee.object.type="CallExpression"][callee.object.callee.property.name="replace"]',
                    message:
                        "Do not inline PH phone normalization (.replace(/\\D/g, \"\").slice(-10)); import extractPhPhoneLast10, parsePhPhoneLast10, toPh63, or toPhE164 from '@/lib/phone'.",
                },
                {
                    selector:
                        'FunctionDeclaration[id.name=/^(parsePhoneLast10|normalizePhoneLast10|normalizeTo63|normalizeToInternationalPh)$/]',
                    message:
                        "Do not reimplement PH phone normalization helpers locally; import extractPhPhoneLast10, parsePhPhoneLast10, toPh63, or toPhE164 from '@/lib/phone'.",
                },
            ],
        },
    },
    globalIgnores([
        ".next/**",
        "out/**",
        "build/**",
        "next-env.d.ts",
        "scripts/**",
    ]),
]);
export default eslintConfig;
