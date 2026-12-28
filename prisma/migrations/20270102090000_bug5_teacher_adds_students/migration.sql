-- BUG5 (D-BUG5) — a teacher adds students to their own class or session at a
-- branch, and a teacher is told when the branch answers a request.
-- Additive: seven values on "NotificationKind", the notice payload CHECK stated
-- again with them, and one new permission row for each existing branch. No table
-- or column is added and no existing row is changed. A row of a new notice kind
-- is written only by the code that comes with this migration.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; the DROP INDEX lines of the
-- hand-written indexes, if any, are left out).

-- AlterEnum


ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_APPROVED';
ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_DECLINED';
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_ADDED_TO_CLASS';
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_ADDED_TO_SESSION';
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_REMOVED_FROM_CLASS';
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_REGISTERED_STUDENT';
ALTER TYPE "NotificationKind" ADD VALUE 'CLASS_REMOVED';

-- Hand-written from here on.

-- 1. The payload CHECK, re-stated (AA14's, plus the seven kinds above; BUG4 added
--    none). Every value is still a uuid string (ids only, D-20), and each new
--    kind carries exactly its own ids. The kinds are compared as text, because a
--    new enum value cannot be used in the transaction that adds it. No row of a
--    new kind can exist yet, and the rules of the others are unchanged.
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
  );

-- 2. The new permission "Add and remove students in own classes", on for the
--    Teacher role at every existing branch, as at a new one
--    (lib/auth/permissions.ts DEFAULT_ROLE_GRANTS; D-BUG5-1). A private workspace
--    has no matrix. ON CONFLICT keeps a branch's own row, so running this again,
--    or after an Owner switched it off, changes nothing.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", 'TEACHER'::"Role", 'student.manage.own', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
