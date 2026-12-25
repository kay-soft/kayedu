-- GO3B (D-GO3B) — a parent link made by a branch opens only that branch.
-- Additive: one table, one nullable column with no default (no row is
-- rewritten), three enum values, one trigger. The code already deployed reads
-- and writes none of it and keeps working. The links it goes on making get
-- their answer from the trigger below (D-GO3B-2). It does not know the two new
-- notice kinds or the new phone answer, which only this code writes.
--
-- Generated part: `prisma migrate diff --from-url <local> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; it held no DROP INDEX to remove).
-- Nothing here uses the new enum values as such (check 3 compares text).

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'FAMILY_BRANCH_OPENED';
ALTER TYPE "NotificationKind" ADD VALUE 'FAMILY_BRANCH_OPENED_STUDENT';

-- AlterEnum
ALTER TYPE "PhoneAnswerKind" ADD VALUE 'NOT_MINE';

-- AlterTable
ALTER TABLE "FamilyLink" ADD COLUMN     "accessSetAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FamilyAccess" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "parentUserId" TEXT NOT NULL,
    "codeAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "phone" TEXT,
    "phoneAt" TIMESTAMP(3),
    "phoneOffAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedBy" TEXT,
    "removedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilyAccess_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FamilyAccess_centerId_idx" ON "FamilyAccess"("centerId");

-- CreateIndex
CREATE INDEX "FamilyAccess_studentProfileId_idx" ON "FamilyAccess"("studentProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "FamilyAccess_parentUserId_studentProfileId_key" ON "FamilyAccess"("parentUserId", "studentProfileId");

-- AddForeignKey
ALTER TABLE "FamilyAccess" ADD CONSTRAINT "FamilyAccess_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyAccess" ADD CONSTRAINT "FamilyAccess_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyAccess" ADD CONSTRAINT "FamilyAccess_parentUserId_fkey" FOREIGN KEY ("parentUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "FamilyAccess" ENABLE ROW LEVEL SECURITY;

-- 2. A row's own sense: a number comes with its date, only a number can be
--    taken off, and a parent the branch removed has no other way in.
ALTER TABLE "FamilyAccess" ADD CONSTRAINT "FamilyAccess_phone_check"
  CHECK (("phone" IS NULL) = ("phoneAt" IS NULL) AND ("phoneOffAt" IS NULL OR "phone" IS NOT NULL));
ALTER TABLE "FamilyAccess" ADD CONSTRAINT "FamilyAccess_removed_check"
  CHECK ("removedAt" IS NULL OR ("codeAt" IS NULL AND "answeredAt" IS NULL AND "phone" IS NULL));

-- 3. "Not mine" can be taken back like "Not me".
ALTER TABLE "PhoneAnswer" DROP CONSTRAINT "PhoneAnswer_undone_check";
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_undone_check"
  CHECK ("undoneAt" IS NULL OR ("kind"::text IN ('NOT_ME', 'NOT_MINE') AND "undoneAt" >= "answeredAt"));

-- 4. What a link opens when only its source says so (D-GO3B-2):
--    CENTER_CODE  — the child's record at the branch that printed the code;
--    PARENT_PHONE — the child's records that hold the parent account's phone
--                   today, written there after KayEdu last released it (GO2);
--    STUDENT_INVITE needs no row, and any other source opens nothing.
--    A phone never touches a record that branch closed to this parent.
CREATE OR REPLACE FUNCTION public.kayedu_family_access_fill(link_id text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "FamilyAccess" ("id", "centerId", "studentProfileId", "parentUserId", "codeAt", "phone", "phoneAt")
  SELECT gen_random_uuid()::text, p."centerId", p."id", l."parentUserId",
    CASE WHEN l."source"::text = 'CENTER_CODE' THEN l."createdAt" END,
    CASE WHEN l."source"::text = 'PARENT_PHONE' THEN u."phone" END,
    CASE WHEN l."source"::text = 'PARENT_PHONE' THEN l."createdAt" END
  FROM "FamilyLink" l
  JOIN "User" u ON u."id" = l."parentUserId"
  JOIN "StudentProfile" p ON p."userId" = l."studentUserId"
  LEFT JOIN "FamilyInvitation" i ON i."id" = l."invitationId"
  LEFT JOIN LATERAL (SELECT max(r."releasedAt") AS "at" FROM "PhoneRelease" r WHERE r."phone" = u."phone") released ON true
  WHERE l."id" = link_id AND l."status"::text = 'ACTIVE' AND (
    (l."source"::text = 'CENTER_CODE' AND i."issuingCenterId" = p."centerId")
    OR (l."source"::text = 'PARENT_PHONE' AND (
      (p."parentPhone" = u."phone" AND (released."at" IS NULL OR p."parentPhoneWrittenAt" > released."at"))
      OR (p."parentAltPhone" = u."phone" AND (released."at" IS NULL OR p."parentAltPhoneWrittenAt" > released."at"))
    ))
  )
  ON CONFLICT ("parentUserId", "studentProfileId") DO UPDATE SET
    "codeAt" = COALESCE(EXCLUDED."codeAt", "FamilyAccess"."codeAt"),
    "phone" = COALESCE(EXCLUDED."phone", "FamilyAccess"."phone"),
    "phoneAt" = COALESCE(EXCLUDED."phoneAt", "FamilyAccess"."phoneAt"),
    "phoneOffAt" = CASE WHEN EXCLUDED."phone" IS NULL THEN "FamilyAccess"."phoneOffAt" END,
    "removedAt" = NULL, "removedBy" = NULL, "removedReason" = NULL
  WHERE "FamilyAccess"."removedAt" IS NULL OR EXCLUDED."codeAt" IS NOT NULL;
END $$;

-- 5. The same answer, whoever writes the link.
--    a. The link ends: what it opened goes with it; "that branch removed this
--       parent" stays.
--    b. An ended link opens again and a branch had ended it (before GO3B a
--       branch ended the whole link; its audit row says which one): that branch
--       stays closed, until a new code of its own.
--    c. The writer did not say what the link opens ("accessSetAt" is not newly
--       written — the code from before GO3B): the source answers.
CREATE OR REPLACE FUNCTION public.kayedu_family_link_access() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"::text = 'REVOKED' THEN
    IF TG_OP = 'UPDATE' AND OLD."status"::text = 'ACTIVE' THEN
      DELETE FROM "FamilyAccess" a USING "StudentProfile" p
      WHERE p."id" = a."studentProfileId" AND p."userId" = NEW."studentUserId"
        AND a."parentUserId" = NEW."parentUserId" AND a."removedAt" IS NULL;
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status"::text = 'REVOKED' THEN
    INSERT INTO "FamilyAccess" ("id", "centerId", "studentProfileId", "parentUserId", "removedAt", "removedBy", "removedReason")
    SELECT gen_random_uuid()::text, p."centerId", p."id", NEW."parentUserId", ended."createdAt", ended."actorUserId", OLD."revokedReason"
    FROM (
      SELECT "centerId", "createdAt", "actorUserId" FROM "AuditLog"
      WHERE "entityType" = 'FamilyLink' AND "entityId" = NEW."id" AND "action" = 'family.link.revoke'
      ORDER BY "createdAt" DESC LIMIT 1
    ) ended
    JOIN "StudentProfile" p ON p."centerId" = ended."centerId" AND p."userId" = NEW."studentUserId"
    ON CONFLICT ("parentUserId", "studentProfileId") DO NOTHING;
  END IF;

  IF NEW."accessSetAt" IS NULL OR (TG_OP = 'UPDATE' AND OLD."status"::text = 'REVOKED' AND NEW."accessSetAt" IS NOT DISTINCT FROM OLD."accessSetAt") THEN
    IF TG_OP = 'INSERT' OR OLD."status"::text = 'REVOKED' THEN
      PERFORM public.kayedu_family_access_fill(NEW."id");
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "FamilyLink_access"
  AFTER INSERT OR UPDATE OF "status" ON "FamilyLink"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_family_link_access();

-- 6. The links that exist (D-GO3B-2). The trigger above already holds the
--    table, so no link is made between it and this. A LEGACY_VERIFIED link
--    opens the branch of the old VERIFIED "ParentLink" row of the same parent
--    and child — the only place that table is read. Nothing is deleted.
SELECT public.kayedu_family_access_fill("id") FROM "FamilyLink"
WHERE "status"::text = 'ACTIVE' AND "source"::text IN ('CENTER_CODE', 'PARENT_PHONE');

INSERT INTO "FamilyAccess" ("id", "centerId", "studentProfileId", "parentUserId", "codeAt")
SELECT gen_random_uuid()::text, p."centerId", p."id", l."parentUserId", l."createdAt"
FROM "FamilyLink" l
JOIN "ParentLink" v ON v."parentUserId" = l."parentUserId" AND v."status"::text = 'VERIFIED'
JOIN "StudentProfile" p ON p."id" = v."studentProfileId" AND p."userId" = l."studentUserId"
WHERE l."status"::text = 'ACTIVE' AND l."source"::text = 'LEGACY_VERIFIED'
ON CONFLICT ("parentUserId", "studentProfileId") DO NOTHING;

-- Executable by nobody but their owner (CP2).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['kayedu_family_access_fill(text)', 'kayedu_family_link_access()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
