-- Y2 (D-Y02): the session cut-off, removing a staff member, and the
-- ACCESS_CHANGED notice. Additive: two User columns, two Membership columns,
-- one enum value, one new CHECK, and the notice payload CHECK widened by one
-- key for the new kind (replaced, never loosened for any other kind).

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'ACCESS_CHANGED';

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "removedAt" TIMESTAMP(3),
ADD COLUMN     "removedBy" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionCutoffAt" TIMESTAMP(3),
ADD COLUMN     "sessionCutoffKeepId" TEXT;

-- Hand-written: a removed membership is never active (it is deactivated
-- first, and accepting a new invitation clears both columns as it
-- reactivates), and `removedBy` is set exactly when `removedAt` is.
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_removed_inactive_check"
  CHECK (
    ("removedAt" IS NULL) = ("removedBy" IS NULL)
    AND ("removedAt" IS NULL OR "active" = false)
  );

-- Hand-written: the W1 payload rule (every value a uuid) still holds for every
-- key but one: an ACCESS_CHANGED notice also carries `access`, which is a
-- role name or "removed" — a closed list, never a name or free text. The kind
-- is compared as text so this statement does not use the enum value added
-- above in the same transaction.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access',
      '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))'
    )
    AND (
      ("payload" -> 'access') IS NULL
      OR (
        "kind"::text = 'ACCESS_CHANGED'
        AND ("payload" ->> 'access') IN ('OWNER', 'MANAGER', 'RECEPTIONIST', 'ACCOUNTANT', 'TEACHER', 'removed')
      )
    )
  );
