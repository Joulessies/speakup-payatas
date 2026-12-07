# Admin verification and EOC logbook

Admin and staff operations let authorized personnel review summary counts on `/admin/dashboard`, inspect and manage submitted reports on `/admin/reports`, filter the daily EOC Concern Log on `/admin/log`, and reach the offline-channel intake form on `/admin/intake`.

## Sub-features

- `admin-dashboard-overview` renders total reports, total users, active hotspots, and resolved counts on `/admin/dashboard`.
- `admin-reports-queue` loads `/admin/reports` with paginated reports, status/verification badges, and Excel import/export actions.
- `admin-concern-log` loads `/admin/log` for the current Asia/Manila date and matches `GET /api/reports/log?date=<YYYY-MM-DD>`.
- `admin-intake-open` opens `/admin/intake` so staff can encode phone, SMS, Messenger, walk-in, or referral concerns.

## How to get to it (user POV)

- Sign in at `/login` with an admin account (lands on `/admin/dashboard`).
- Select `Dashboard`, `Manage Reports`, or `Encode Report` in the admin sidebar.
- Navigate directly to `/admin/log` (or `/staff/log` for staff) for the daily EOC Concern Log.

## Driving it with verify-speakup

Preconditions:

- SpeakUp Payatas is running at `http://127.0.0.1:3101` under `--run-id <run-id>`.
- `doctor` passes.
- The browser session is authenticated as admin (`admin@speakup.local` / `admin123`) following `authentication.md`.

- **Inspect Admin Dashboard.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /admin/dashboard --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Total Reports" --run-id <run-id>`. Capture `browser snapshot --out <evidence-dir>/admin-dashboard.aria.txt` and `browser screenshot --out <evidence-dir>/admin-dashboard.png --full-page`.
- **Open Manage Reports queue.** Click `Manage Reports` in the sidebar with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role link --name "Manage Reports" --run-id <run-id>` and verify the report table renders against `api GET "/api/reports?limit=10" --use-browser-cookies --out <evidence-dir>/admin-reports-api.json`. Capture `browser snapshot --out <evidence-dir>/admin-reports.aria.txt` and `browser screenshot --out <evidence-dir>/admin-reports.png`.
- **Open Daily EOC Concern Log.** Navigate to `/admin/log` with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /admin/log --run-id <run-id>` and check the backing API for today's Manila date with `api GET "/api/reports/log?date=<YYYY-MM-DD>" --use-browser-cookies --out <evidence-dir>/admin-log-api.json`. Capture `browser snapshot --out <evidence-dir>/admin-log.aria.txt` and `browser screenshot --out <evidence-dir>/admin-log.png`.
- **Open Encode Report form.** Navigate to `/admin/intake` with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /admin/intake --run-id <run-id>` and confirm the intake form renders without redirecting or erroring.

## Gotchas

- `GET /api/reports/log` validates `date` as `YYYY-MM-DD` in `Asia/Manila` (`+08:00`) via `manilaDayRange`. A date with no reports on that day validly returns `{ "rows": [] }`.
- `/admin/dashboard` triggers `POST /api/clusters` and `GET /api/users`. If `SUPABASE_SERVICE_ROLE_KEY` is invalid, `Total Users` will fail even if public routes load.
- Do not approve, reject, mark spam, or delete live reports on `/admin/reports` unless they are `[VERIFY-<run-id>]` test records you created during the same run. Marking a report `spam` can auto-insert into `spam_blocks` once a reporter reaches 3 spam reports.
