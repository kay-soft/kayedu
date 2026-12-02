/**
 * Every notification kind the gates expect, sorted — hand-written on purpose,
 * NOT derived from `NOTIFICATION_KINDS`, so it stays an independent oracle:
 * adding a kind must be a deliberate edit here too. One constant for every
 * gate that pins the catalogue (`check:notifications` kept the only copy until
 * Y18 moved it here).
 * Y2 (D-Y02): + ACCESS_CHANGED. Y18 (D-Y18): + GRADE_YEAR_END.
 */
export const EXPECTED_NOTIFICATION_KINDS = [
  "ACCESS_CHANGED",
  "ASSESSMENT_DUE_SOON",
  "ASSESSMENT_EXTENDED",
  "ASSESSMENT_OPENS_SOON",
  "ASSESSMENT_PUBLISHED",
  "BOOKING_APPROVED",
  "BOOKING_DECLINED",
  "ENROLLMENT_APPROVED",
  "ENROLLMENT_DECLINED",
  "GRADE_YEAR_END",
  "SESSION_CANCELLED",
  "SESSION_RESCHEDULED",
  "WORKSPACE_INVITATION",
] as const;
