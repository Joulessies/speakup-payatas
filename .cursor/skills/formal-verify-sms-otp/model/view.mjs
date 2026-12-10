export const title = "SpeakUp Payatas SMS OTP and Password-Reset Protocol";

export const colors = {
  Idle: "tan",
  Sending: "yellow",
  Active: "blue",
  Broken: "orange",
  Done: "teal",
};

export const state = (v) => {
  if (v.phase === "idle") return "No active code";
  if (v.phase === "sms_sending") return "SMS login code written, sending SMS";
  if (v.phase === "reset_sending") return "Reset code written, sending email or SMS";
  if (v.phase === "failed_delivery") {
    return v.dbAttempts > 0 || v.memAttempts > 0
      ? "Delivery failed, code still active"
      : "Delivery failed, code cleared";
  }
  if (v.phase === "done") return "Code closed";

  if (v.redeemedCount > 1) return "Code redeemed twice";
  if (v.crossPurposeRedeemed) return "Code redeemed on wrong flow";
  if (v.wrongCount > 2) return "More wrong guesses than limit";
  if (v.expired) return "Code expired";

  const reading = Object.values(v.worker || {}).filter((w) => w.pc === "db_read").length;
  if (v.redeemedCount === 1 && reading >= 1) return "Code redeemed once, second check holds stale DB read";
  if (reading >= 2) return "Two checks hold active DB read";
  if (reading === 1) return "One check holds active DB read";
  if (v.wrongCount === 2 && v.memAttempts > 0) return "Limit reached, stale memory still allows guesses";
  if (v.dbAttempts !== v.memAttempts) return "DB and memory attempt counts diverged";
  if (v.dbAttempts === 0 && v.memAttempts === 0) return "Code cleared, closing";
  return "Code active";
};

export const group = (v) => {
  if (v.phase === "idle") return "Idle";
  if (v.phase === "sms_sending" || v.phase === "reset_sending") return "Sending";
  if (v.redeemedCount > 1 || v.crossPurposeRedeemed || v.wrongCount > 2) return "Broken";
  if (v.phase === "failed_delivery" && (v.dbAttempts > 0 || v.memAttempts > 0)) return "Broken";
  if (v.phase === "done" || v.phase === "failed_delivery") return "Done";
  return "Active";
};

export const step = (action, from, to) => {
  switch (action) {
    case "IssueSmsLoginOtp":
      return "request SMS login code";
    case "SmsDeliverySucceeds":
      return "SMS login message delivered";
    case "SmsDeliveryFails":
      return "SMS send fails and clears code";
    case "IssueResetOtp":
      return "request password reset code";
    case "ResetDeliverySucceeds":
      return "reset message delivered";
    case "ResetDeliveryFails":
      return "reset send fails without clearing code";
    case "OtpExpires":
      return "5-minute code expires";
    case "VerifyDbRead":
      return "check reads code from Supabase";
    case "VerifyDbExpired":
      return "check rejects expired DB code";
    case "VerifyDbWrongDecrement":
      return "wrong guess updates DB only";
    case "VerifyDbWrongLockout":
      return "final wrong guess locks out code";
    case "VerifyDbSuccessConsume":
      if (to.redeemedCount > 1) return "second concurrent check redeems same code";
      if (to.crossPurposeRedeemed && !from.crossPurposeRedeemed) return "check redeems code on wrong endpoint";
      return "check redeems valid DB code";
    case "VerifyMemExpired":
      return "fallback rejects expired memory code";
    case "VerifyMemWrong":
      return to.wrongCount > 2
        ? "fallback accepts extra wrong guess from stale memory"
        : "fallback records wrong guess in memory";
    case "VerifyMemSuccessConsume":
      if (to.crossPurposeRedeemed && !from.crossPurposeRedeemed) return "fallback redeems code on wrong endpoint";
      return "fallback redeems valid memory code";
    case "FinishLifecycle":
      return "finish code lifecycle";
    case "StutterDone":
      return null;
    default:
      return action;
  }
};
