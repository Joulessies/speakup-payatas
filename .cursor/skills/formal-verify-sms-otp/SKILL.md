---
name: formal-verify-sms-otp
description: "Formally verify the SpeakUp Payatas SMS OTP and password-reset protocol with TLA+ (TLC) and real-code counterexample replay. Use whenever changing lib/sms-otp.ts, lib/password-reset.ts, app/api/auth/sms-otp/route.ts, app/api/auth/forgot-password/route.ts, app/api/auth/login/route.ts, or sql/007_sms_otp_sessions.sql."
---

# Formal verify: SMS OTP and password-reset protocol

Formally check the concurrency, dual-store (`sms_otp_sessions` + `memoryOtpSessions`), delivery-failure, purpose-isolation, and expiry promises of the SpeakUp Payatas OTP verification subsystem using TLA+ (TLC v1.7.4) plus real-code execution against the unmodified TypeScript modules.

## Coverage record

- **Sync commit:** `af4a960663a700c45f171f8f1bcbc5e2be857bbf`
- **Covered files and functions:**
  - `lib/sms-otp.ts` (`issueSmsOtp`, `verifySmsOtp`, `invalidateSmsOtp`, `memoryOtpSessions`)
  - `lib/password-reset.ts` (`createPasswordResetToken`, `verifyPasswordResetToken`, `rememberVerifiedResetCode`, `invalidatePasswordResetToken`)
  - `app/api/auth/sms-otp/route.ts` (`POST`)
  - `app/api/auth/forgot-password/route.ts` (`POST` request/verify, `PATCH` reset)
  - `app/api/auth/login/route.ts` (`POST` `method === "sms"`)
  - `sql/007_sms_otp_sessions.sql` (`sms_otp_sessions` schema)

To check whether your change touches verified code, run from `speakup-payatas-main/`:

```sh
git diff af4a960663a700c45f171f8f1bcbc5e2be857bbf -- lib/sms-otp.ts lib/password-reset.ts app/api/auth/sms-otp/route.ts app/api/auth/forgot-password/route.ts app/api/auth/login/route.ts sql/007_sms_otp_sessions.sql
```

## Properties checked

1. **`SingleUseRedemption`** — One issued OTP can be consumed by at most one successful verification.
   - *Harm if broken:* Two concurrent requests redeem the same 6-digit code (for example, signing in and resetting a password from one code).
2. **`AttemptCapRespected`** — Wrong guesses against an issued OTP never exceed `MAX_ATTEMPTS`, even under concurrency or Supabase-to-memory fallback.
   - *Harm if broken:* An attacker gets more wrong guesses than the configured cap (up to 9 wrong guesses in production via DB-to-memory desync, or extra guesses via concurrent `SELECT`/`UPDATE` races).
3. **`PurposeIsolation`** — An OTP issued for SMS login (`POST /api/auth/sms-otp`) cannot redeem a password reset (`PATCH /api/auth/forgot-password`), and a reset OTP cannot sign in via SMS login (`POST /api/auth/login`).
   - *Harm if broken:* A code issued for one flow (such as an email-delivered reset code or a login code requested for any phone) can authorize the other endpoint.
4. **`NoLiveOtpAfterResetSendFailure`** — If sending a password-reset email or SMS fails, no active OTP remains in Supabase or memory.
   - *Harm if broken:* An undelivered reset code stays valid for 5 minutes and blocks the resident behind the 30-second resend cooldown.
5. **`NoLiveOtpAfterSmsSendFailure`** — If sending an SMS login code fails, no active OTP remains in Supabase or memory.
   - *Harm if broken:* An undelivered login code stays valid and blocks retries.
6. **`NoRedemptionStartedAfterExpiry`** — Any verification request that starts after the 5-minute TTL expires fails on both Supabase and memory fallback paths.
   - *Harm if broken:* Expired codes remain valid past their 5-minute window.

## Scope, bounds, and assumptions

- **TLC model bounds:** One `phone_last10` slot, one OTP issuance lifecycle, `MaxAttempts = 2` (production `MAX_ATTEMPTS = 5` in `lib/sms-otp.ts:21`), and two concurrent verifying workers `Workers = {"w1", "w2"}` across `Purposes = {"sms_login", "password_reset"}`.
- **Assumptions:** Single-threaded JavaScript turns inside one Node.js worker for `memoryOtpSessions`, non-atomic PostgREST `SELECT` followed by `UPDATE`/`DELETE` on `sms_otp_sessions`, and transient Supabase read errors triggering fallback to `memoryOtpSessions`.
- **What is not covered:** Multi-instance horizontal scaling (separate `memoryOtpSessions` maps across servers), `Math.random()` 6-digit entropy (`lib/sms-otp.ts:24`), the unauthenticated legacy OTP bypass in `app/api/auth/login/route.ts:225-245`, and external Vonage/Brevo network delivery semantics.

## Run the check

From `speakup-payatas-main/` (requires Java 11+ and Node.js 22+; first run downloads and SHA-256-verifies `tla2tools.jar` v1.7.4 into the user cache):

```sh
node --disable-warning=ExperimentalWarning .cursor/skills/formal-verify-sms-otp/scripts/verify-otp-protocol.mjs
```

- Exit `0`: every invariant holds in both TLC and real-code replay.
- Exit `1`: at least one invariant fails. Inspect `status` per invariant:
  - `BASELINE_FINDING`: one of the four unfixed bugs already present at sync commit `af4a960663a700c45f171f8f1bcbc5e2be857bbf` (`SingleUseRedemption`, `AttemptCapRespected`, `PurposeIsolation`, `NoLiveOtpAfterResetSendFailure`).
  - `NEW_REGRESSION`: a previously holding invariant (`NoLiveOtpAfterSmsSendFailure` or `NoRedemptionStartedAfterExpiry`) broke in either TLC or the real TypeScript code.
- Exit `2`: tool, syntax, or harness error.

## Reading TLA+ results with `/statechart`

Read every TLA+ check result with the pstack `/statechart` skill against `.cursor/skills/formal-verify-sms-otp/model/SmsOtpProtocol.tla`, `.cursor/skills/formal-verify-sms-otp/model/SmsOtpProtocol.cfg`, and `.cursor/skills/formal-verify-sms-otp/model/view.mjs`. `/statechart` turns each broken invariant into its shortest plain-English counterexample path, and draws a state transition chart when rules pass.

## Telling a real bug from a modeling error

1. Compare `tlcHolds` and `realCodeHolds` in the runner output.
2. When both are `false`, the violation is a confirmed bug in the real TypeScript code (the runner replayed the exact TLA+ step sequence against the unmodified source files).
3. When `tlcHolds` is `false` but `realCodeHolds` is `true`, either the product code was recently fixed and the TLA+ model is stale, or the model omitted a guard present in the code. Open the referenced file and line numbers in `model/SmsOtpProtocol.tla` and verify which atomic steps exist in the real code.
4. When `tlcHolds` is `true` but `realCodeHolds` is `false`, a code change broke a holding invariant that the static model has not yet reflected — treat it as a real regression first.

## Updating the verification after an intended code change

1. Update `model/SmsOtpProtocol.tla` (and `model/view.mjs` if new states/actions are added) so every atomic step still corresponds 1-to-1 to the real code.
2. Update `baselineBroken` in `scripts/verify-otp-protocol.mjs` ONLY when a previously broken finding is genuinely fixed in product code and passes in BOTH TLC and real-code replay. Never weaken an invariant to make it pass.
3. Re-run `verify-otp-protocol.mjs` and inspect the new TLA+ result with `/statechart`.
4. Confirm the model matches the new commit, then update `SYNC_COMMIT` in `scripts/verify-otp-protocol.mjs`, the header of `model/SmsOtpProtocol.tla`, and the **Sync commit** line above to the new commit SHA.
