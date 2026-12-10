# Authentication and role routing

Authentication protects resident, staff, and admin routes behind `proxy.ts`, redirects unauthenticated visitors to `/login?next=<path>`, signs users in with password credentials, routes each role to its dashboard, and clears the session cookie on logout.

## Sub-features

- `auth-redirect` redirects an unauthenticated visit to `/admin/dashboard` (or `/dashboard`, `/track`) to `/login?next=...`.
- `auth-invalid` rejects a wrong password with an inline error banner and keeps the user unauthenticated.
- `auth-login-admin` signs in with built-in admin credentials, redirects to `/admin/dashboard`, and confirms role via `/api/auth/me`.
- `auth-logout` opens the sidebar logout confirmation dialog, confirms `Yes, log out`, returns to `/login`, and confirms `/api/auth/me` returns `401`.

## How to get to it (user POV)

- Visit `/` while signed out (redirects to `/login`).
- Visit any protected route such as `/dashboard`, `/track`, `/staff/dashboard`, or `/admin/dashboard` while signed out (redirects to `/login?next=...`).
- Navigate directly to `/login`.
- Click `Logout` in the sidebar or top navigation bar, then confirm `Yes, log out` in the dialog.

## Driving it with verify-speakup

Preconditions:

- SpeakUp Payatas is running at `http://127.0.0.1:3101` under `--run-id <run-id>`.
- `doctor` passes and the browser session starts signed out.
- Built-in admin credentials are `admin@speakup.local` / `admin123` (unless `ADMIN_USERNAME` or `ADMIN_PASSWORD` is overridden in the environment). Built-in admin/staff accounts have no `phone_e164` and send zero SMS.

- **Verify protected route redirect.** Open `/admin/dashboard` while signed out. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /admin/dashboard --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Welcome back" --run-id <run-id>`. The browser URL contains `/login?next=%2Fadmin%2Fdashboard`.
- **Reject invalid password.** Fill wrong credentials and submit. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --placeholder "you@example.com or 09171234567" --value "admin@speakup.local" --run-id <run-id>`, `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --placeholder "Enter password" --value "wrongpassword" --run-id <run-id>`, and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Sign In" --run-id <run-id>`. Wait for the error with `browser wait-text "Invalid email or password."` and confirm `api GET /api/auth/me --use-browser-cookies` still returns HTTP `401`.
- **Sign in as admin.** Replace the password and submit. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --placeholder "Enter password" --value "admin123" --run-id <run-id>`, `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Sign In" --run-id <run-id>`, and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Admin Dashboard" --run-id <run-id>`.
- **Capture authenticated proof and API second view.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/auth-admin-dashboard.aria.txt --run-id <run-id>`, `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/auth-admin-dashboard.png --run-id <run-id>`, and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/auth/me" --use-browser-cookies --out <evidence-dir>/auth-me-signed-in.json --run-id <run-id>`. `/api/auth/me` returns HTTP `200` with `authenticated: true` and `role: "admin"`.
- **Log out and confirm session cleared.** Click the sidebar `Logout` button and confirm in the dialog. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Logout" --run-id <run-id>`, `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Are you sure you want to log out?" --run-id <run-id>`, `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Yes, log out" --run-id <run-id>`, and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Welcome back" --run-id <run-id>`. Confirm `api GET /api/auth/me --use-browser-cookies --out <evidence-dir>/auth-me-signed-out.json` returns HTTP `401`.

## Gotchas

- Never use a real resident account with `phone_e164` set for routine verification: `POST /api/auth/login` fires a live Vonage SMS sign-in notice whenever `phone_e164` is non-null.
- `Mobile OTP Login` and `Continue with Google` depend on live external providers (Vonage SMS and Google OAuth). Report those entry points as skipped when no test credentials/sandbox exist rather than claiming full auth coverage.
- `proxy.ts` skips `/api/*` paths; API authorization is enforced inside individual route handlers, so verify protected API routes directly when testing auth changes.
