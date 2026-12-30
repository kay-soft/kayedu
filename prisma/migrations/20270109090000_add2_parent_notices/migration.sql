-- ADD2 (D-ADD2) — parents are told about their child's day, and a teacher when
-- their homework or exam closes.
-- Additive: seven values on "NotificationKind", five columns on "User", one index
-- on "Assessment", and the notice payload CHECK stated again with the new kinds.
-- No row is changed by a statement here. The five columns are filled by their
-- default, the moment this migration runs: the switches start on for everybody,
-- and nothing that happened before it is ever told. A row of a new kind is written
-- only by the code that comes with this migration.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only).

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_ABSENT';
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_NOTEBOOK_NOT_DONE';
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_HOMEWORK_MISSED';
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_RESULT_OUT';
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_SESSION_CANCELLED';
ALTER TYPE "NotificationKind" ADD VALUE 'CHILD_SESSION_MOVED';
ALTER TYPE "NotificationKind" ADD VALUE 'ASSESSMENT_CLOSED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "childAbsentSince" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "childHomeworkSince" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "childResultsSince" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "childSessionsSince" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "closedNoticesSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Assessment_teacherMembershipId_status_idx" ON "Assessment"("teacherMembershipId", "status");

-- Hand-written from here on.

-- The payload CHECK, re-stated (FIX1's, plus the kinds above). Every value is still
-- a uuid string (ids only, D-20), and each new kind carries exactly its own ids. The
-- kinds are compared as text, because a new enum value cannot be used in the
-- transaction that adds it. No row of a new kind can exist yet, and the rules of the
-- others are unchanged.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey' - 'day',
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
          'SUBSCRIPTION_DUE_SOON', 'SUBSCRIPTION_OVERDUE', 'PREMIUM_ENDING_SOON', 'PREMIUM_ENDED'
        )
        AND jsonb_typeof("payload" -> 'day') = 'string'
        AND ("payload" ->> 'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      )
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
