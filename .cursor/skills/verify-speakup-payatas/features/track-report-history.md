# Track report history

Report History lets a signed-in user look up reports by Receipt ID, Anonymous ID hash prefix, category, or description keyword, inspect the 4-stage progress bar and action history timeline, and clear or paginate results.

## Sub-features

- `track-auth-gate` redirects unauthenticated visits to `/track` to `/login?next=%2Ftrack`.
- `track-search-match` searches `/track` by Receipt ID or keyword and renders matching report cards with status progression and action history.
- `track-search-empty` shows `No reports found for this ID.` for a query with no matching records.
- `track-clear` clears the query input via the `Clear` button.

## How to get to it (user POV)

- Select `Report History` in the resident sidebar or top navigation bar.
- Navigate directly to `/track` or `/track?q=<receipt-id>` while signed in.

## Driving it with verify-speakup

Preconditions:

- SpeakUp Payatas is running at `http://127.0.0.1:3101` under `--run-id <run-id>`.
- `doctor` passes.
- The browser session is authenticated (follow `authentication.md` to sign in as `admin@speakup.local` / `admin123`, or any valid session).

- **Open Report History.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /track --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Report History" --run-id <run-id>`.
- **Query a known report via API first to get a real Receipt ID (read-only).** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/track?q=all" --out <evidence-dir>/track-seed.json --run-id <run-id>` and pick an existing `receipt_id` (or `category` such as `drainage_flooding`).
- **Search for a match.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --placeholder "Paste Anonymous ID hash or Receipt ID…" --value "<receipt-id-or-keyword>" --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Search" --run-id <run-id>`. Wait for results with `browser wait-text "Your Reports"`.
- **Capture populated result proof.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/track-results.aria.txt --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/track-results.png --full-page --run-id <run-id>`. Both show the report card, receipt code, and status steps (`Submitted`, `Verified`, `In Progress`, `Resolved`).
- **Search for an unmatched token.** Fill `NONEXISTENT-VERIFY-TOKEN-99999`, click `Search`, and run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "No reports found for this ID." --run-id <run-id>`. Capture `browser snapshot --out <evidence-dir>/track-empty.aria.txt`.
- **Clear search.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Clear" --run-id <run-id>`. The search box clears.

## Gotchas

- `/track` is listed in `APP_PROTECTED_PATHS` in `proxy.ts`, so an unauthenticated visit redirects to `/login?next=%2Ftrack`.
- Clicking `Confirm this report` posts to `POST /api/upvote` and inserts a row into Supabase `report_confirmations`. Do not click it on production records unless you intend to test and clean up confirmation state.
- The `Search` button stays disabled when the input is blank; always fill a non-empty value before clicking `Search`.
