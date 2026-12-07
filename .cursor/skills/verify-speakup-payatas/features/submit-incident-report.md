# Submit an incident report

Incident reporting lets a resident submit a categorized incident with severity, description, and Payatas location, receive a `SPK-` receipt code, and confirm that the stored report is retrievable from the backend before removing verification test data.

## Sub-features

- `report-open` loads `/report` with the `Online` badge, an anonymous SHA-256 hash preview, and category/severity controls.
- `report-validate` blocks submission when required fields (category or description/location) are missing and shows a validation error.
- `report-submit-online` submits a report tagged `[VERIFY-<run-id>]`, displays a `Receipt ID: SPK-...` confirmation alert, and persists a row in Supabase.
- `report-verify-and-delete` confirms the created report via `GET /api/track?q=<receipt-id>` and deletes it via `DELETE /api/reports?id=<id>` during cleanup.

## How to get to it (user POV)

- Navigate directly to `/report` in the browser (works anonymously or while signed in).
- Select `Report` in the resident sidebar or `New Report` on `/dashboard`.

## Driving it with verify-speakup

Preconditions:

- SpeakUp Payatas is running at `http://127.0.0.1:3101` under `--run-id <run-id>`.
- `doctor` passes.
- Remember that `POST /api/reports` writes to the real Supabase `reports` and `notifications` tables configured in `.env.local`. Always tag the description with `[VERIFY-<run-id>]` and delete the created report immediately after verifying it.

- **Open the report page.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser open /report --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Report an Incident" --run-id <run-id>`. The `Online` badge and `Anonymous ID:` preview appear.
- **Select category and severity.** Click `Drainage / Flooding` and `Moderate`. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Category Drainage / Flooding" --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Severity Moderate" --run-id <run-id>`. The category button shows `aria-pressed="true"`.
- **Enter tagged description.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser fill --selector "#description" --value "[VERIFY-<run-id>] Verification test drainage blockage near Phase 1 Payatas A" --run-id <run-id>`.
- **Capture pre-submit form state.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser snapshot --out <evidence-dir>/report-filled.aria.txt --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser screenshot --out <evidence-dir>/report-filled.png --run-id <run-id>`.
- **Submit and capture receipt.** In headless mode without browser geolocation permission, either grant geolocation or note whether `PRESENTATION_MODE` supplies a Payatas fallback coordinate on submit. Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser click --role button --name "Submit Report" --run-id <run-id>` and `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs browser wait-text "Receipt ID:" --run-id <run-id>`. Capture `browser snapshot --out <evidence-dir>/report-submitted.aria.txt` and `browser screenshot --out <evidence-dir>/report-submitted.png`.
- **Confirm persistence from a second view.** Extract the `SPK-...` code from the alert and run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api GET "/api/track?q=<receipt-id>" --out <evidence-dir>/report-second-view.json --run-id <run-id>`. Status is `200` and `body.reports[0].description` contains `[VERIFY-<run-id>]`.
- **Delete the verification report.** Run `node .cursor/skills/verify-speakup-payatas/scripts/verify-speakup.mjs api DELETE "/api/reports?id=<report-id>" --run-id <run-id>` and confirm `GET /api/track?q=<receipt-id>` returns an empty `reports` array.

## Gotchas

- `components/report-form.tsx` auto-classifies the category after 400 ms while `autoCategory` is still true. Click the desired category button explicitly (which sets `autoCategory` to `false`) or verify the auto-classified category after typing.
- `POST /api/reports` rate-limits by `reporter_hash` at 5 reports per hour in memory. Repeated runs with the same browser profile can hit HTTP `429`.
- `PRESENTATION_MODE` in `lib/payatas-boundary.ts` is currently `true`, which makes `isWithinPayatas` return `true` for any coordinate and allows fallback random Payatas coordinates when GPS is unset. Do not assume geofence rejection is active while `PRESENTATION_MODE` is `true`.
- Deleting the report via `DELETE /api/reports?id=<id>` removes the `reports` row (and cascades `report_confirmations`), but does not delete the `notifications` rows created on insert unless `notifications.report_id` cascades in Supabase.
