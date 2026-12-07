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
        ignores: ["lib/api-session.ts", "proxy.ts"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    patterns: [
                        {
                            group: ["@/lib/auth", "**/lib/auth", "./auth", "../auth"],
                            importNames: ["verifyAuthToken"],
                            message:
                                "Do not call verifyAuthToken directly; use getSessionFromCookies(), requireStaffSession(), or requireAdminSession() from '@/lib/api-session' so Better Auth and legacy sessions stay consistent.",
                        },
                    ],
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
