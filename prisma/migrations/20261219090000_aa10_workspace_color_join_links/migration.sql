-- AA10 (D-AA10) — workspace colours and registration links.
--
-- 1. Center.color — a PERSONAL workspace's colour, the light value of one of
--    the ten in lib/workspace-colors.ts. Null on every branch (CHECK). Every
--    existing row is null (the column is new), so the CHECK holds at once.
-- 2. WorkspaceJoinLink — a registration link to one workspace class or one
--    workspace session (`/{locale}/join/<token>`): only the token's sha256 is
--    stored. RLS on with zero policies (docs/02 §12); exactly one target
--    (CHECK); only on a PERSONAL centre and only to that centre's own class or
--    session (trigger, revoked from the API roles).
-- 3. NotificationKind WORKSPACE_JOINED, and the payload CHECK re-stated with
--    it: exactly {studentProfileId}. The new value is compared as text below,
--    so nothing here uses it in the transaction that added it.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only, no shadow
-- database; it held no DROP INDEX to remove). Additive only: no table,
-- column, index or trigger is dropped, and no row is changed.

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'WORKSPACE_JOINED';

-- AlterTable
ALTER TABLE "Center" ADD COLUMN     "color" TEXT;

-- CreateTable
CREATE TABLE "WorkspaceJoinLink" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "classGroupId" TEXT,
    "sessionId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceJoinLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceJoinLink_codeHash_key" ON "WorkspaceJoinLink"("codeHash");

-- CreateIndex
CREATE INDEX "WorkspaceJoinLink_centerId_idx" ON "WorkspaceJoinLink"("centerId");

-- CreateIndex
CREATE INDEX "WorkspaceJoinLink_classGroupId_idx" ON "WorkspaceJoinLink"("classGroupId");

-- CreateIndex
CREATE INDEX "WorkspaceJoinLink_sessionId_idx" ON "WorkspaceJoinLink"("sessionId");

-- AddForeignKey
ALTER TABLE "WorkspaceJoinLink" ADD CONSTRAINT "WorkspaceJoinLink_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceJoinLink" ADD CONSTRAINT "WorkspaceJoinLink_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceJoinLink" ADD CONSTRAINT "WorkspaceJoinLink_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceJoinLink" ADD CONSTRAINT "WorkspaceJoinLink_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Hand-written (AA10) ────────────────────────────────────────────────────

-- 1. A colour only on a PERSONAL workspace, and only as "#rrggbb" (lower
--    case). Which ten are allowed is the writer's (lib/workspace-colors.ts).
ALTER TABLE "Center" ADD CONSTRAINT "Center_color_check"
  CHECK ("color" IS NULL OR ("kind" = 'PERSONAL' AND "color" ~ '^#[0-9a-f]{6}$'));

-- 2. Every table in `public` has RLS on with zero policies (docs/02 §12,
--    `check:rls`).
ALTER TABLE "WorkspaceJoinLink" ENABLE ROW LEVEL SECURITY;

-- Exactly one target: a class or a session.
ALTER TABLE "WorkspaceJoinLink" ADD CONSTRAINT "WorkspaceJoinLink_target_check"
  CHECK (("classGroupId" IS NULL) <> ("sessionId" IS NULL));

-- A link lives only in a PERSONAL workspace, and points at that workspace's
-- own class or session (a CHECK cannot read another table — the W8a / Z8
-- precedent).
CREATE OR REPLACE FUNCTION public.kayedu_workspace_join_link_personal_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'PERSONAL') THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: only a PERSONAL workspace has registration links (D-AA10)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."classGroupId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "ClassGroup" g WHERE g."id" = NEW."classGroupId" AND g."centerId" = NEW."centerId") THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: the class is not this workspace''s (D-AA10)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sessionId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "Session" s WHERE s."id" = NEW."sessionId" AND s."centerId" = NEW."centerId") THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: the session is not this workspace''s (D-AA10)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "WorkspaceJoinLink_personal_only"
  BEFORE INSERT OR UPDATE OF "centerId", "classGroupId", "sessionId" ON "WorkspaceJoinLink"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_workspace_join_link_personal_only();

DO $$
DECLARE
  api_role text;
BEGIN
  REVOKE ALL ON FUNCTION public.kayedu_workspace_join_link_personal_only() FROM PUBLIC;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kayedu_workspace_join_link_personal_only() FROM %I', api_role);
    END IF;
  END LOOP;
END $$;

-- 3. The payload CHECK, re-stated (AA9's, plus WORKSPACE_JOINED). Every value
--    is still a uuid string (ids only, D-20). A WORKSPACE_JOINED notice
--    carries exactly {studentProfileId}. No row of the kind can exist yet
--    (the value is new).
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
  );
