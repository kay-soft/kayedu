-- ADD5 (D-ADD5) — "Required to enter the next session": a warning at the door.
-- Additive: one enum, one value on "NotificationKind", one column on "Assessment"
-- (false for every row that is there), one nullable column on "SessionAttendee",
-- one table, and the notice payload CHECK stated again with the new kind. No row is
-- changed by a statement here. A row of the new kind, and of the new table, is
-- written only by the code that comes with this.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only).

-- CreateEnum
CREATE TYPE "EntryOutcome" AS ENUM ('REFUSED', 'ALLOWED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REQUIRED_ENTRY_CLOSED';

-- AlterTable
ALTER TABLE "Assessment" ADD COLUMN     "requiredToEnter" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SessionAttendee" ADD COLUMN     "notLetIn" "AssessmentType";

-- CreateTable
CREATE TABLE "SessionEntryDecision" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "outcome" "EntryOutcome" NOT NULL,
    "about" "AssessmentType" NOT NULL,
    "decidedBy" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cameInAt" TIMESTAMP(3),

    CONSTRAINT "SessionEntryDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SessionEntryDecision_centerId_idx" ON "SessionEntryDecision"("centerId");

-- CreateIndex
CREATE INDEX "SessionEntryDecision_studentProfileId_idx" ON "SessionEntryDecision"("studentProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "SessionEntryDecision_sessionId_studentProfileId_key" ON "SessionEntryDecision"("sessionId", "studentProfileId");

-- AddForeignKey
ALTER TABLE "SessionEntryDecision" ADD CONSTRAINT "SessionEntryDecision_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionEntryDecision" ADD CONSTRAINT "SessionEntryDecision_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionEntryDecision" ADD CONSTRAINT "SessionEntryDecision_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written from here on.

-- 1. Only a class's own homework or exam can be required, never one attached to an
--    exam session (D-ADD5-1).
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_requiredToEnter_check"
  CHECK (NOT "requiredToEnter" OR ("classGroupId" IS NOT NULL AND "examSessionId" IS NULL));

-- 2. "Not let in" explains an absence and nothing else (D-ADD5-8).
ALTER TABLE "SessionAttendee" ADD CONSTRAINT "SessionAttendee_notLetIn_check"
  CHECK ("notLetIn" IS NULL OR "attendanceStatus" = 'ABSENT');

-- 3. Row-level security, as every table (the app reads as the owner; anon and
--    authenticated read nothing).
ALTER TABLE "SessionEntryDecision" ENABLE ROW LEVEL SECURITY;

-- 4. The payload CHECK, re-stated (FIX2's, plus the kind above). The kinds are
--    compared as text, because a new enum value cannot be used in the transaction
--    that adds it.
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
    AND (
      "kind"::text <> 'REQUIRED_ENTRY_CLOSED'
      OR (("payload" -> 'sessionId') IS NOT NULL AND ("payload" - 'sessionId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    -- A notice about a child always names its branch: the row's own centerId is
    -- half of what decides whether the parent may still see it.
    AND ("centerId" IS NOT NULL OR "kind"::text NOT LIKE 'CHILD\_%')
  );
