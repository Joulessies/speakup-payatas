--------------------------- MODULE SmsOtpProtocol ---------------------------
(*
 * Formal model of the SpeakUp Payatas SMS OTP and password-reset protocol.
 *
 * Synced to git commit: af4a960663a700c45f171f8f1bcbc5e2be857bbf
 * Covered source files:
 *   - lib/sms-otp.ts                      (issueSmsOtp, verifySmsOtp, invalidateSmsOtp, memoryOtpSessions)
 *   - lib/password-reset.ts               (createPasswordResetToken, verifyPasswordResetToken)
 *   - app/api/auth/sms-otp/route.ts       (POST: issueSmsOtp -> sendVonageSms -> invalidateSmsOtp on catch)
 *   - app/api/auth/forgot-password/route.ts (POST: createPasswordResetToken -> sendBrevoEmail/sendVonageSms; PATCH: verifyPasswordResetToken)
 *   - app/api/auth/login/route.ts         (POST method="sms": verifySmsOtp)
 *   - sql/007_sms_otp_sessions.sql        (sms_otp_sessions table keyed solely by phone_last10)
 *
 * Scope & bounds:
 *   - Models one phone_last10 slot across one OTP lifecycle with MaxAttempts = 2
 *     (production MAX_ATTEMPTS = 5 in lib/sms-otp.ts:21) and two concurrent
 *     verification requests Workers = {"w1", "w2"}.
 *   - Every atomic step corresponds to one indivisible DB query or JS turn in the code.
 *)

EXTENDS Integers, FiniteSets

CONSTANTS
    MaxAttempts,   \* Bounded to 2 in SmsOtpProtocol.cfg (5 in lib/sms-otp.ts:21)
    Workers        \* Bounded to {"w1", "w2"}

Purposes == {"sms_login", "password_reset"}
Guesses  == {"right", "wrong"}

VARIABLES
    phase,                 \* "idle" | "sms_sending" | "reset_sending" | "live" | "failed_delivery" | "done"
    issuedPurpose,         \* "none" | "sms_login" | "password_reset"
    dbAttempts,            \* 0 = no row in supabase.sms_otp_sessions; 1..MaxAttempts = attempts_left
    memAttempts,           \* 0 = no entry in memoryOtpSessions; 1..MaxAttempts = attemptsLeft
    expired,               \* TRUE once OTP_TTL_MS (5 min) has elapsed
    worker,                \* [Workers -> [pc, purpose, guess, snapAttempts, startedExpired]]
    wrongCount,            \* Total wrong guesses processed against the issued OTP
    redeemedCount,         \* Total successful consumeOnSuccess=true redemptions of this OTP
    crossPurposeRedeemed,  \* TRUE if OTP issued for one purpose redeemed the other endpoint
    expiredRedeemed        \* TRUE if a verify call that started after expiry returned ok: true

vars == <<
    phase,
    issuedPurpose,
    dbAttempts,
    memAttempts,
    expired,
    worker,
    wrongCount,
    redeemedCount,
    crossPurposeRedeemed,
    expiredRedeemed
>>

IdleWorker == [
    pc             |-> "idle",
    purpose        |-> "none",
    guess          |-> "none",
    snapAttempts   |-> 0,
    startedExpired |-> FALSE
]

TypeOK ==
    /\ phase \in {"idle", "sms_sending", "reset_sending", "live", "failed_delivery", "done"}
    /\ issuedPurpose \in {"none"} \cup Purposes
    /\ dbAttempts \in 0..MaxAttempts
    /\ memAttempts \in 0..MaxAttempts
    /\ expired \in BOOLEAN
    /\ worker \in [Workers -> [
            pc             : {"idle", "db_read", "done"},
            purpose        : {"none"} \cup Purposes,
            guess          : {"none"} \cup Guesses,
            snapAttempts   : 0..MaxAttempts,
            startedExpired : BOOLEAN
       ]]
    /\ wrongCount \in 0..(2 * MaxAttempts + 3)
    /\ redeemedCount \in 0..Cardinality(Workers)
    /\ crossPurposeRedeemed \in BOOLEAN
    /\ expiredRedeemed \in BOOLEAN

Init ==
    /\ phase = "idle"
    /\ issuedPurpose = "none"
    /\ dbAttempts = 0
    /\ memAttempts = 0
    /\ expired = FALSE
    /\ worker = [w \in Workers |-> IdleWorker]
    /\ wrongCount = 0
    /\ redeemedCount = 0
    /\ crossPurposeRedeemed = FALSE
    /\ expiredRedeemed = FALSE

(* ------------------------------------------------------------------------- *)
(* Issue & delivery actions                                                  *)
(* ------------------------------------------------------------------------- *)

\* app/api/auth/sms-otp/route.ts:13 -> lib/sms-otp.ts:95-116
\* Upserts sms_otp_sessions AND populates memoryOtpSessions before calling sendVonageSms.
IssueSmsLoginOtp ==
    /\ phase = "idle"
    /\ phase' = "sms_sending"
    /\ issuedPurpose' = "sms_login"
    /\ dbAttempts' = MaxAttempts
    /\ memAttempts' = MaxAttempts
    /\ UNCHANGED <<expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* app/api/auth/sms-otp/route.ts:18 succeeds
SmsDeliverySucceeds ==
    /\ phase = "sms_sending"
    /\ phase' = "live"
    /\ UNCHANGED <<issuedPurpose, dbAttempts, memAttempts, expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* app/api/auth/sms-otp/route.ts:19-21 catches send error and calls invalidateSmsOtp(phone)
\* lib/sms-otp.ts:126-135 deletes both memoryOtpSessions and sms_otp_sessions.
SmsDeliveryFails ==
    /\ phase = "sms_sending"
    /\ phase' = "failed_delivery"
    /\ dbAttempts' = 0
    /\ memAttempts' = 0
    /\ UNCHANGED <<issuedPurpose, expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* app/api/auth/forgot-password/route.ts:110,120 -> lib/password-reset.ts:16 -> lib/sms-otp.ts:95-116
\* Writes to the SAME sms_otp_sessions table and memoryOtpSessions map (no purpose column).
IssueResetOtp ==
    /\ phase = "idle"
    /\ phase' = "reset_sending"
    /\ issuedPurpose' = "password_reset"
    /\ dbAttempts' = MaxAttempts
    /\ memAttempts' = MaxAttempts
    /\ UNCHANGED <<expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* app/api/auth/forgot-password/route.ts:114,124 succeeds
ResetDeliverySucceeds ==
    /\ phase = "reset_sending"
    /\ phase' = "live"
    /\ UNCHANGED <<issuedPurpose, dbAttempts, memAttempts, expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* app/api/auth/forgot-password/route.ts:129-134 catches send error and returns HTTP 503
\* WITHOUT calling invalidatePasswordResetToken / invalidateSmsOtp.
ResetDeliveryFails ==
    /\ phase = "reset_sending"
    /\ phase' = "failed_delivery"
    /\ UNCHANGED <<issuedPurpose, dbAttempts, memAttempts, expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Clock advances past OTP_TTL_MS (5 minutes) while an OTP is live.
OtpExpires ==
    /\ phase = "live"
    /\ ~expired
    /\ (dbAttempts > 0 \/ memAttempts > 0)
    /\ expired' = TRUE
    /\ UNCHANGED <<phase, issuedPurpose, dbAttempts, memAttempts, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

(* ------------------------------------------------------------------------- *)
(* Verification actions (lib/sms-otp.ts:137-233)                             *)
(* Called by app/api/auth/login/route.ts:67 (purpose="sms_login")            *)
(* and app/api/auth/forgot-password/route.ts:184 (purpose="password_reset")  *)
(* ------------------------------------------------------------------------- *)

\* Step 1 of DB verification: lib/sms-otp.ts:156-160
\* Worker runs SELECT code, expires_at, attempts_left FROM sms_otp_sessions.
\* Notice: no row lock (FOR UPDATE), no purpose check, and read is separate from write/delete.
VerifyDbRead(w, p, g) ==
    /\ phase = "live"
    /\ worker[w].pc = "idle"
    /\ dbAttempts > 0
    /\ worker' = [worker EXCEPT ![w] = [
            pc             |-> "db_read",
            purpose        |-> p,
            guess          |-> g,
            snapAttempts   |-> dbAttempts,
            startedExpired |-> expired
       ]]
    /\ UNCHANGED <<phase, issuedPurpose, dbAttempts, memAttempts, expired, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Step 2a of DB verification: lib/sms-otp.ts:185-189
\* Row is expired -> deletes both DB and memory rows, returns { ok: false }.
VerifyDbExpired(w) ==
    /\ worker[w].pc = "db_read"
    /\ worker[w].startedExpired
    /\ dbAttempts' = 0
    /\ memAttempts' = 0
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "done"]]
    /\ UNCHANGED <<phase, issuedPurpose, expired, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Step 2b of DB verification (wrong code, attempts remain): lib/sms-otp.ts:191-203
\* Computes attemptsLeft = snapAttempts - 1 and updates ONLY sms_otp_sessions.
\* memoryOtpSessions is NOT updated here (desynchronizes DB and memory stores).
VerifyDbWrongDecrement(w) ==
    /\ worker[w].pc = "db_read"
    /\ ~worker[w].startedExpired
    /\ worker[w].guess = "wrong"
    /\ worker[w].snapAttempts > 1
    /\ wrongCount < 2 * MaxAttempts + 2
    /\ dbAttempts' = worker[w].snapAttempts - 1
    /\ wrongCount' = wrongCount + 1
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "idle"]]
    /\ UNCHANGED <<phase, issuedPurpose, memAttempts, expired, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Step 2c of DB verification (wrong code, final attempt): lib/sms-otp.ts:193-197
\* Deletes both DB row and memoryOtpSessions entry.
VerifyDbWrongLockout(w) ==
    /\ worker[w].pc = "db_read"
    /\ ~worker[w].startedExpired
    /\ worker[w].guess = "wrong"
    /\ worker[w].snapAttempts <= 1
    /\ wrongCount < 2 * MaxAttempts + 2
    /\ dbAttempts' = 0
    /\ memAttempts' = 0
    /\ wrongCount' = wrongCount + 1
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "done"]]
    /\ UNCHANGED <<phase, issuedPurpose, expired, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Step 2d of DB verification (right code, consumeOnSuccess=true): lib/sms-otp.ts:205-209
\* Deletes both DB row and memoryOtpSessions entry and returns { ok: true }.
\* Does NOT check whether caller purpose matches issuedPurpose.
VerifyDbSuccessConsume(w) ==
    /\ worker[w].pc = "db_read"
    /\ ~worker[w].startedExpired
    /\ worker[w].guess = "right"
    /\ dbAttempts' = 0
    /\ memAttempts' = 0
    /\ redeemedCount' = redeemedCount + 1
    /\ crossPurposeRedeemed' = (crossPurposeRedeemed \/ (worker[w].purpose # issuedPurpose))
    /\ expiredRedeemed' = (expiredRedeemed \/ worker[w].startedExpired)
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "done"]]
    /\ UNCHANGED <<phase, issuedPurpose, expired, wrongCount>>

\* Memory fallback path on transient Supabase error or missing DB row:
\* lib/sms-otp.ts:162-183 and 210-232 (executes in a single JS turn).
VerifyMemExpired(w) ==
    /\ phase = "live"
    /\ worker[w].pc = "idle"
    /\ memAttempts > 0
    /\ expired
    /\ memAttempts' = 0
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "done"]]
    /\ UNCHANGED <<phase, issuedPurpose, dbAttempts, expired, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

VerifyMemWrong(w) ==
    /\ phase = "live"
    /\ worker[w].pc = "idle"
    /\ memAttempts > 0
    /\ ~expired
    /\ wrongCount < 2 * MaxAttempts + 2
    /\ memAttempts' = memAttempts - 1
    /\ wrongCount' = wrongCount + 1
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = IF memAttempts - 1 = 0 THEN "done" ELSE "idle"]]
    /\ UNCHANGED <<phase, issuedPurpose, dbAttempts, expired, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

VerifyMemSuccessConsume(w, p) ==
    /\ phase = "live"
    /\ worker[w].pc = "idle"
    /\ memAttempts > 0
    /\ ~expired
    /\ memAttempts' = 0
    /\ redeemedCount' = redeemedCount + 1
    /\ crossPurposeRedeemed' = (crossPurposeRedeemed \/ (p # issuedPurpose))
    /\ worker' = [worker EXCEPT ![w] = [IdleWorker EXCEPT !.pc = "done"]]
    /\ UNCHANGED <<phase, issuedPurpose, dbAttempts, expired, wrongCount, expiredRedeemed>>

\* End-of-lifecycle transition once no OTP remains in either store and no DB read is in flight.
FinishLifecycle ==
    /\ phase = "live"
    /\ dbAttempts = 0
    /\ memAttempts = 0
    /\ \A w \in Workers : worker[w].pc # "db_read"
    /\ phase' = "done"
    /\ UNCHANGED <<issuedPurpose, dbAttempts, memAttempts, expired, worker, wrongCount, redeemedCount, crossPurposeRedeemed, expiredRedeemed>>

\* Valid terminal stuttering step so TLC deadlock checking flags only unintended deadlocks.
StutterDone ==
    /\ phase \in {"done", "failed_delivery"}
    /\ UNCHANGED vars

Next ==
    \/ IssueSmsLoginOtp
    \/ SmsDeliverySucceeds
    \/ SmsDeliveryFails
    \/ IssueResetOtp
    \/ ResetDeliverySucceeds
    \/ ResetDeliveryFails
    \/ OtpExpires
    \/ \E w \in Workers, p \in Purposes, g \in Guesses : VerifyDbRead(w, p, g)
    \/ \E w \in Workers : VerifyDbExpired(w)
    \/ \E w \in Workers : VerifyDbWrongDecrement(w)
    \/ \E w \in Workers : VerifyDbWrongLockout(w)
    \/ \E w \in Workers : VerifyDbSuccessConsume(w)
    \/ \E w \in Workers : VerifyMemExpired(w)
    \/ \E w \in Workers : VerifyMemWrong(w)
    \/ \E w \in Workers, p \in Purposes : VerifyMemSuccessConsume(w, p)
    \/ FinishLifecycle
    \/ StutterDone

Spec == Init /\ [][Next]_vars

(* ------------------------------------------------------------------------- *)
(* Safety invariants                                                         *)
(* ------------------------------------------------------------------------- *)

\* 1. One issued OTP can be consumed by at most one successful verification.
SingleUseRedemption ==
    redeemedCount <= 1

\* 2. Wrong guesses against an issued OTP never exceed MaxAttempts.
AttemptCapRespected ==
    wrongCount <= MaxAttempts

\* 3. An SMS-login OTP cannot redeem a password reset, and vice versa.
PurposeIsolation ==
    ~crossPurposeRedeemed

\* 4. If SMS login delivery fails, no active OTP remains in DB or memory.
NoLiveOtpAfterSmsSendFailure ==
    (phase = "failed_delivery" /\ issuedPurpose = "sms_login") => (dbAttempts = 0 /\ memAttempts = 0)

\* 5. If password-reset delivery fails, no active OTP remains in DB or memory.
NoLiveOtpAfterResetSendFailure ==
    (phase = "failed_delivery" /\ issuedPurpose = "password_reset") => (dbAttempts = 0 /\ memAttempts = 0)

\* 6. A verify call that starts after OTP expiry never succeeds.
NoRedemptionStartedAfterExpiry ==
    ~expiredRedeemed

=============================================================================
