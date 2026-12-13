/**
 * Every notification kind the gates expect, sorted — hand-written on purpose,
 * NOT derived from `NOTIFICATION_KINDS`, so it stays an independent oracle:
 * adding a kind must be a deliberate edit here too. One constant for every
 * gate that pins the catalogue (`check:notifications` kept the only copy until
 * Y18 moved it here).
 * Y2 (D-Y02): + ACCESS_CHANGED. Y18 (D-Y18): + GRADE_YEAR_END.
 * Y21 (D-Y21): + the eight billing reminders (BILLING_*, SUBSCRIPTION_*, PREMIUM_*).
 * Y22 (D-Y22): + PLATFORM_ANNOUNCEMENT.
 * Z13 (D-Z13): + ACCOUNT_LINKED, ACCOUNT_LINKED_BRANCH.
 */
export const EXPECTED_NOTIFICATION_KINDS = [
  "ACCESS_CHANGED",
  "ACCOUNT_LINKED",
  "ACCOUNT_LINKED_BRANCH",
  "ASSESSMENT_DUE_SOON",
  "ASSESSMENT_EXTENDED",
  "ASSESSMENT_OPENS_SOON",
  "ASSESSMENT_PUBLISHED",
  "BILLING_ORG_DUE_SOON",
  "BILLING_ORG_OVERDUE",
  "BILLING_PREMIUM_DUE_SOON",
  "BILLING_PREMIUM_OVERDUE",
  "BOOKING_APPROVED",
  "BOOKING_DECLINED",
  "ENROLLMENT_APPROVED",
  "ENROLLMENT_DECLINED",
  "GRADE_YEAR_END",
  "PLATFORM_ANNOUNCEMENT",
  "PREMIUM_ENDED",
  "PREMIUM_ENDING_SOON",
  "SESSION_CANCELLED",
  "SESSION_RESCHEDULED",
  "SUBSCRIPTION_DUE_SOON",
  "SUBSCRIPTION_OVERDUE",
  "WORKSPACE_INVITATION",
] as const;
