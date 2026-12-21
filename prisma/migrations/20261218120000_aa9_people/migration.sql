-- AA9 (D-AA9) — people: parents linked by phone, and three teacher-only
-- permissions. Additive: three enum values, the Notification payload CHECK
-- re-stated with two more kinds, and a delete of permission rows no ceiling
-- lets take effect any more. No table, trigger or hand-written index is added
-- (CLAUDE.md rule 7's list is unchanged). `StudentProfile.photoUrl` is kept,
-- DEPRECATED (never read or written since AA9); no column is dropped.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove). The new enum values are compared as text below, so
-- nothing here uses a value in the transaction that added it.

-- AlterEnum (T8: a link made by the parent phone on a child's record)
ALTER TYPE "FamilyLinkSource" ADD VALUE 'PARENT_PHONE';

-- AlterEnum (T8: the parent's and the student's notices)
ALTER TYPE "NotificationKind" ADD VALUE 'FAMILY_AUTO_LINKED';
ALTER TYPE "NotificationKind" ADD VALUE 'FAMILY_AUTO_LINKED_STUDENT';

-- ── The payload CHECK, re-stated (Y21's, plus the two AA9 kinds) ──────────
-- Every value is still a uuid string (ids only, D-20). A FAMILY_AUTO_LINKED
-- notice carries exactly {studentUserId}; a FAMILY_AUTO_LINKED_STUDENT notice
-- exactly {parentUserId}. Read-only check before writing this: no row of
-- either kind exists (staging 0, dev 0).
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
  );

-- ── T5: three actions are TEACHER-only (lib/auth/permissions.ts's ceiling) ─
-- "View own analytics", "Submit class/session requests" and "Manage own class
-- reservations" can no longer take effect for any other role, so their rows
-- for those roles are deleted. Read-only count before writing this: 0 such
-- rows on staging and 0 on dev (every stored row is TEACHER's).
DELETE FROM "PermissionGrant"
WHERE "action" IN ('analytics.own.view', 'changeRequest.create', 'reservation.manage.own')
  AND "role"::text <> 'TEACHER';
