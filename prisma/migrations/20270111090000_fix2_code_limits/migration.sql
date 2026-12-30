-- FIX2 (D-FIX2) — hard limits on phone codes, and a tracker of the day.
-- Additive: one value on "NotificationKind", three columns on "PhoneCodeDay" (their
-- defaults fill the rows that are there), three tables, and the notice payload CHECK
-- stated again with the new kind. No row is changed by a statement here. A row of the
-- new kind, and of the new tables, is written only by the code that comes with this.
--
-- Generated part: `prisma migrate diff --from-url <database> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only).

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'PHONE_CODES_USED';

-- AlterTable
ALTER TABLE "PhoneCodeDay" ADD COLUMN     "confirm" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noticed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reset" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PhoneCodeRefusal" (
    "day" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PhoneCodeRefusal_pkey" PRIMARY KEY ("day","reason")
);

-- CreateTable
CREATE TABLE "PhoneCodeState" (
    "phone" TEXT NOT NULL,
    "nextAt" TIMESTAMP(3) NOT NULL,
    "unanswered" INTEGER NOT NULL DEFAULT 0,
    "stoppedUntil" TIMESTAMP(3),
    "lastAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhoneCodeState_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "PhoneCodePause" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "pausedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedById" TEXT NOT NULL,

    CONSTRAINT "PhoneCodePause_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PhoneCodeState_lastAt_idx" ON "PhoneCodeState"("lastAt");

-- Hand-written from here on.

-- No grant, no policy: only the app's own server role reads or writes these, like
-- every table (docs/02 §3).
ALTER TABLE "PhoneCodeRefusal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PhoneCodeState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PhoneCodePause" ENABLE ROW LEVEL SECURITY;

-- Counts, and nothing else: a reason is one of a closed list, never typed text.
ALTER TABLE "PhoneCodeRefusal" ADD CONSTRAINT "PhoneCodeRefusal_reason_check"
  CHECK ("reason" IN ('paused', 'stopped', 'wait', 'phone', 'account', 'browser', 'network', 'total'));
ALTER TABLE "PhoneCodeRefusal" ADD CONSTRAINT "PhoneCodeRefusal_count_check" CHECK ("count" >= 0);
ALTER TABLE "PhoneCodeDay" ADD CONSTRAINT "PhoneCodeDay_fix2_check"
  CHECK ("confirm" >= 0 AND "reset" >= 0 AND "noticed" IN (0, 50, 80, 100));
ALTER TABLE "PhoneCodeState" ADD CONSTRAINT "PhoneCodeState_unanswered_check" CHECK ("unanswered" >= 0);

-- One switch: a second row could not say anything the first does not.
ALTER TABLE "PhoneCodePause" ADD CONSTRAINT "PhoneCodePause_one_row_check" CHECK ("id" = 1);

-- The payload CHECK, re-stated (ADD2's, plus the kind above). A notice about the day's
-- codes carries the day and one of three marks, names nobody, and has no branch. The
-- kinds are compared as text, because a new enum value cannot be used in the
-- transaction that adds it. The rules of the others are unchanged.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey' - 'day' - 'level',
      '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))'
    )
    AND (
      ("payload" -> 'access') IS NULL
      OR (
        "kind"::text = 'ACCESS_CHANGED'
        AND ("payload" ->> 'access') IN ('OWNER', 'MANAGER', 'RECEPTIONIST', 'ACCOUNTANT', 'TEACHER', 'removed')
      )
    )
    AND (
      ("payload" -> 'yearKey') IS NULL
      OR (
        "kind"::text = 'GRADE_YEAR_END'
        AND jsonb_typeof("payload" -> 'yearKey') = 'string'
        AND ("payload" ->> 'yearKey') ~ '^[0-9]{4}$'
      )
    )
    AND (
      ("payload" -> 'day') IS NULL
      OR (
        "kind"::text IN (
          'BILLING_ORG_DUE_SOON', 'BILLING_ORG_OVERDUE', 'BILLING_PREMIUM_DUE_SOON', 'BILLING_PREMIUM_OVERDUE',
          'SUBSCRIPTION_DUE_SOON', 'SUBSCRIPTION_OVERDUE', 'PREMIUM_ENDING_SOON', 'PREMIUM_ENDED',
          'PHONE_CODES_USED'
        )
        AND jsonb_typeof("payload" -> 'day') = 'string'
        AND ("payload" ->> 'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      )
    )
    AND (
      ("payload" -> 'level') IS NULL
      OR (
        "kind"::text = 'PHONE_CODES_USED'
        AND jsonb_typeof("payload" -> 'level') = 'string'
        AND ("payload" ->> 'level') IN ('50', '80', '100')
      )
    )
    AND (
      "kind"::text <> 'PHONE_CODES_USED'
      OR (("payload" -> 'day') IS NOT NULL AND ("payload" -> 'level') IS NOT NULL
          AND ("payload" - 'day' - 'level') = '{}'::jsonb AND "centerId" IS NULL)
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED'
      OR (("payload" -> 'studentUserId') IS NOT NULL AND ("payload" - 'studentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED_STUDENT'
      OR (("payload" -> 'parentUserId') IS NOT NULL AND ("payload" - 'parentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'WORKSPACE_JOINED'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" - 'studentProfileId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'ASSESSMENT_GRADED'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('REQUEST_CHANGES_PROPOSED', 'REQUEST_NEEDS_REVIEW', 'REQUEST_TEACHER_DECLINED', 'REQUEST_EXPIRED',
                             'REQUEST_APPROVED', 'REQUEST_DECLINED')
      OR (("payload" -> 'requestId') IS NOT NULL AND ("payload" - 'requestId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('TEACHER_ADDED_TO_CLASS', 'TEACHER_REMOVED_FROM_CLASS')
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" -> 'classGroupId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId' - 'classGroupId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'TEACHER_ADDED_TO_SESSION'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'TEACHER_REGISTERED_STUDENT'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CLASS_REMOVED'
      OR (("payload" -> 'classGroupId') IS NOT NULL AND ("payload" - 'classGroupId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'EXAM_TIMES_KEPT'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'assessmentId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('CHILD_ABSENT', 'CHILD_SESSION_CANCELLED')
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CHILD_SESSION_MOVED'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" -> 'newSessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'sessionId' - 'newSessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CHILD_NOTEBOOK_NOT_DONE'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'homeworkId') IS NOT NULL
          AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'homeworkId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('CHILD_HOMEWORK_MISSED', 'CHILD_RESULT_OUT')
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'assessmentId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'ASSESSMENT_CLOSED'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" - 'assessmentId') = '{}'::jsonb)
    )
    -- A notice about a child always names its branch: the row's own centerId is
    -- half of what decides whether the parent may still see it.
    AND ("centerId" IS NOT NULL OR "kind"::text NOT LIKE 'CHILD\_%')
  );
