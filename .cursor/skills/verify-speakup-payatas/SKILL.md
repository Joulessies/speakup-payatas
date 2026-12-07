---
name: verify-speakup-payatas
description: "Drive the live SpeakUp Payatas Next.js web application and API routes through a real headless Chromium/Edge browser and HTTP client to prove resident, staff, and admin user journeys. Use whenever verifying UI, auth, routing, transparency, reporting, tracking, or EOC logbook changes in speakup-payatas-main."
---

# Verify SpeakUp Payatas

Drive the real SpeakUp Payatas Next.js 16 web application (`speakup-payatas-main/`) from the command line using `scripts/verify-speakup.mjs`, which launches an isolated verification server, drives a real headless Chromium or Edge browser via Chrome DevTools Protocol (CDP), queries API routes, captures persistent proof artifacts, and cleans up every process it started.

All commands below assume the working directory is the git repository root `speakup-payatas-main/` (the directory containing `package.json`, `.env.local`, and `.cursor/skills/verify-speakup-payatas/`).

## Launch

Start a dedicated Next.js dev server on a non-default port (`3101`) so verification does not collide with a developer's port `3000`:

```sh
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs launch --port 3101 --run-id <run-id> --evidence-dir <evidence-dir>
```

- Requires Node.js 22 or newer (uses built-in `fetch` and `WebSocket`, zero extra npm dependencies) and `.env.local` configured with valid `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- If `node_modules` is missing, run `npm install` in `speakup-payatas-main/` before launching.
- Ready means usable, not only port open: `launch` polls until both `GET /login` returns HTTP `200` and `GET /api/transparency?limit=1` returns HTTP `200` with a JSON `reports` array, confirming both Next.js compilation and live Supabase connectivity.
- **Isolation limits (do not bypass):**
  1. Next.js 16 locks `.next/dev/lock` per checkout. Two `next dev` processes cannot run concurrently in the same directory. `launch` refuses to start if another verification run or an active port `3000` dev server holds `.next/dev/lock`. Use a separate git worktree for parallel runs.
  2. `.env.local` points at the configured Supabase project (there is no local Docker Postgres in this repository). Any write (`POST /api/reports`, `POST /api/reports/intake`, `POST /api/users`) mutates the real Supabase database. Tag every test record with `[VERIFY-<run-id>]` and delete it before finishing. Never trigger SMS OTP or resident email login with a real phone number during verification because `app/api/auth/login/route.ts` fires live Vonage SMS notices whenever `phone_e164` is present. Built-in `admin@speakup.local` and `staff@speakup.local` accounts have `phone_e164 = null` and send zero SMS.

## Doctor

Run this read-only health check before driving features and whenever anything looks off:

```sh
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs doctor --run-id <run-id>
```

Doctor exits `0` only when all five checks pass:
1. The exact `serverPid` started by `launch` is alive.
2. Current `git rev-parse HEAD` matches the `gitHead` recorded at launch.
3. `GET /api/auth/me` returns HTTP `401` with `{"authenticated": false}`.
4. `GET /api/transparency?limit=5` returns HTTP `200` with a JSON `reports` array.
5. `GET /login` returns HTTP `200` with the SpeakUp Payatas page shell.

## Drive

Read [`features/README.md`](features/README.md) first, then follow the matching feature file in `features/`. Every browser command reuses one isolated headless Chromium or Edge profile (`<tmpdir>/speakup-verify-scratch/<run-id>/browser-profile`) so cookies, `localStorage`, and IndexedDB persist across steps until `cleanup`.

Common driver invocations (pass `--run-id <run-id>` or let `SPEAKUP_VERIFY_RUN` / the latest-run pointer resolve it):

```sh
# Open a route and wait for page load
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /transparency

# Wait until visible text renders (avoid fixed sleeps)
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Public Transparency Board"

# Interact via ARIA role/name, label, placeholder, or CSS selector
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Sign In"
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --placeholder "you@example.com or 09171234567" --value "admin@speakup.local"
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser select --label "Filter by category:" --value "drainage_flooding"

# Capture ARIA snapshot and PNG screenshot into the persistent evidence directory
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/transparency-initial.aria.txt
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/transparency-initial.png --full-page

# Query an API route directly (optionally reusing the browser's live auth cookies)
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/transparency?limit=5" --out <evidence-dir>/transparency-api.json
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/auth/me" --use-browser-cookies --out <evidence-dir>/auth-me.json
```

If browser auto-discovery does not find Chrome, Chromium, or Edge, set `VERIFY_BROWSER_BIN` to the browser executable path.

## Evidence

Write all proof files into `<evidence-dir>` (outside `<tmpdir>/speakup-verify-scratch/<run-id>/`, which is scratch state; `launch` refuses overlapping paths). Default evidence location when `--evidence-dir` is omitted is `<tmpdir>/speakup-verify-evidence-<run-id>/`.

Proof standards:
- Exercise the real user path in the browser; never rely on internal setters or test-only endpoints.
- Capture both the action state (or pre-action state) and the resulting state, not only a final screenshot.
- Every UI proof includes an ARIA snapshot (`*.aria.txt`) and a PNG screenshot (`*.png`) showing SpeakUp Payatas page identity.
- Every state change or data view includes a read-only second view (for example `GET /api/transparency`, `GET /api/auth/me`, or `GET /api/track`) saved as JSON to confirm backend side effects.
- External providers (Google Maps, Vonage SMS, Brevo email, Hugging Face Space) are real in `.env.local` with no mock flag. Do not exercise SMS/email send paths against real phone numbers during routine verification; report those sub-features as skipped with the exact unmet precondition rather than claiming they passed.

## Cleanup

Always run `cleanup` after finishing AND after every failed attempt so Next.js and headless browser processes never stay stranded:

```sh
node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs cleanup --run-id <run-id>
```

- Kills only the exact `browserPid` and `serverPid` process trees recorded in `run.json` (`taskkill /PID <pid> /T /F` on Windows; `SIGTERM` to the process group on POSIX). Never kills by process name.
- Removes the scratch run directory (`<tmpdir>/speakup-verify-scratch/<run-id>/`, including server logs and the temporary browser profile).
- Never deletes `<evidence-dir>`. After `cleanup`, verify the evidence files remain on disk at `<evidence-dir>`.
- If the run created any records in Supabase (reports or test users), delete them via API before `cleanup` so shared database state stays clean.

## Helpers

- `scripts/verify-speakup.mjs` — Node.js CLI driver (`launch`, `doctor`, `browser`, `api`, `cleanup`). Invoke with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs <subcommand> ...`.
- `features/README.md` — Baseline preconditions, conventions, and index of mapped user journeys.
