# SpeakUp Payatas verification map

This directory is the maintained source for verifying the user-facing behavior of SpeakUp Payatas. Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- Work from `speakup-payatas-main/` (the git repo root containing `package.json` and `.env.local`).
- Launch SpeakUp Payatas at `http://127.0.0.1:3101` with a unique `--run-id` and an explicit `--evidence-dir` outside the scratch directory.
- Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs doctor --run-id <run-id>` and require `ok: true` for server PID, git HEAD match, `/api/auth/me`, `/api/transparency`, and `/login`.
- Never drive an instance that was not started by this verification run.
- Because `.env.local` connects to the shared remote Supabase project, keep read-only verification read-only, tag any intentionally created test report with `[VERIFY-<run-id>]`, and delete test records before `cleanup`.
- Built-in system accounts (`admin@speakup.local` / `admin123` and `staff@speakup.local` / `staff123`, unless overridden by `ADMIN_USERNAME`/`ADMIN_PASSWORD` or `STAFF_USERNAME`/`STAFF_PASSWORD`) have no `phone_e164` and trigger zero SMS notices on login.

## Driving conventions

- Start every recipe from the baseline unauthenticated browser state unless its preconditions require signing in first.
- Prefer ARIA roles, accessible names, labels, placeholders, and route paths over brittle CSS selectors or pixel coordinates.
- Treat every command as literal. Substitute only `<run-id>` and `<evidence-dir>`.
- Run browser actions through `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser ...`.
- Run read-only verification queries and test-record cleanup through `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api ...`.
- Remove any test data created during a mutating run, then run `cleanup`. Never delete proof artifacts during cleanup.

## Proof and skip reporting

- Capture both the action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot (`*.aria.txt`) and a PNG screenshot (`*.png`) showing SpeakUp Payatas page identity.
- API second-view proof includes the HTTP status, URL, and JSON response saved to `<evidence-dir>/*.json`.
- Record the feature ID and entry point used with every artifact.
- Report any unreachable path or missing precondition (for example, live SMS OTP delivery or zero resolved reports in a category) with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-speakup` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Public transparency board](./transparency-board.md) covers loading resolved public reports, filtering by category, expanding a report card, privacy checks, and API parity.
- [Authentication and role routing](./authentication.md) covers unauthenticated route protection, password login, role-based dashboard redirect, session verification, and logout.
- [Submit an incident report](./submit-incident-report.md) covers opening `/report`, selecting category and severity, setting location, submitting a report, verifying the receipt on `/track`, and removing test data.
- [Track report history](./track-report-history.md) covers authenticated report search by Receipt ID or Anonymous ID, status timeline inspection, and confirming a report.
- [Admin verification and EOC logbook](./admin-verification-and-logbook.md) covers the admin overview dashboard, report verification queue, daily EOC concern log filtering, and staff intake access.
