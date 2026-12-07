# Public transparency board

The Public Transparency Board lets any visitor or signed-in resident inspect resolved Barangay Payatas reports, filter resolved reports by category, expand a card to view barangay actions and resident ratings, and confirm that reporter identities and exact coordinates stay hidden.

## Sub-features

- `transparency-load` opens `/transparency` without authentication and renders resolved report cards (or an explicit empty state).
- `transparency-filter` filters resolved reports by category using the category dropdown and updates the rendered list.
- `transparency-expand` clicks a resolved report card to toggle its expanded action history and details.
- `transparency-privacy` verifies that resolved transparency entries exclude confidential categories, omit reporter hashes/names, and round coordinates to 2 decimal places (or `null` when unpinned).

## How to get to it (user POV)

- Navigate directly to `/transparency` in the browser (no sign-in required).
- Select `Transparency` in the resident sidebar or top navigation bar.
- Select `View all directory` on the `/dashboard` Transparency Board summary card.

## Driving it with verify-speakup

Preconditions:

- SpeakUp Payatas is running at `http://127.0.0.1:3101` under `--run-id <run-id>`.
- `doctor` passes with `supabaseAndTransparency.ok: true`.
- For `transparency-expand` and non-empty filter assertions, at least one non-confidential resolved report exists in Supabase; if zero exist, record the empty state and report `transparency-expand` as blocked by seed data.

- **Open transparency board.** Navigate to `/transparency`. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /transparency --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Public Transparency Board" --run-id <run-id>`. The heading `Public Transparency Board` and the `Filter by category:` selector appear without redirecting to `/login`.
- **Wait for reports to finish loading.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser eval "new Promise((resolve) => { const check = () => { if (!document.querySelector('.animate-spin')) return resolve({ cards: document.querySelectorAll('.cursor-pointer').length, empty: document.body.innerText.includes('No resolved reports') }); setTimeout(check, 200); }; check(); })" --run-id <run-id>`. The spinner clears and either resolved cards or `No resolved reports found for this filter.` renders.
- **Capture initial state.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/transparency-initial.aria.txt --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/transparency-initial.png --full-page --run-id <run-id>`. Both files show the `Public Transparency Board` heading and `All Categories` selected.
- **Verify read-only API second view and privacy.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/transparency" --out <evidence-dir>/transparency-all.json --run-id <run-id>`. Status is `200`, `body.reports` is an array, no object contains `reporter_hash`, and every non-null `latitude` and `longitude` is rounded to at most 2 decimal places.
- **Filter by category.** Choose `drainage_flooding` in the category selector. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser select --label "Filter by category:" --value "drainage_flooding" --run-id <run-id>` and wait for the filtered list to settle with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/transparency?category=drainage_flooding" --out <evidence-dir>/transparency-filtered.json --run-id <run-id>`. Every report returned has `category: "drainage_flooding"` (or the empty state `No resolved reports found for this filter.` appears when none exist in that category).
- **Capture filtered state.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/transparency-filtered.aria.txt --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/transparency-filtered.png --full-page --run-id <run-id>`.
- **Reset filter and expand a card.** Select `all` with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser select --label "Filter by category:" --value "all" --run-id <run-id>`, then click the first report card with `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --selector ".grid > .cursor-pointer" --run-id <run-id>` and capture `browser snapshot --out <evidence-dir>/transparency-expanded.aria.txt` plus `browser screenshot --out <evidence-dir>/transparency-expanded.png`. The clicked card expands with a ring highlight and displays its action timeline or details.

## Gotchas

- `/api/transparency` uses a 15-second in-memory cache keyed by `<category>_<limit>`. Immediately after marking a report resolved in another tab, wait 15 seconds before expecting it on `/transparency`.
- Confidential categories (such as violence/domestic/threats) are intentionally omitted from both the dropdown and `/api/transparency`. Do not expect confidential resolved reports to appear here.
- Clicking a photo thumbnail inside a card opens `ImageLightbox` (`e.stopPropagation()`) instead of toggling card expansion. Click the card body or header outside the thumbnail to expand.
