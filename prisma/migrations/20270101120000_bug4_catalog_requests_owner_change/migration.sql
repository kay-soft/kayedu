-- BUG4 (D-BUG4) — a branch asks KayEdu for a catalog entry, KayEdu changes a
-- center's Owner, and why KayEdu suspended or reactivated a branch.
-- Additive: four enums, four tables, and five values on "NotificationKind". No
-- column is added to a table that exists, no existing row is read or changed, and
-- no guard is put on a table the deployed code writes. A row of a new notice kind
-- is written only by the code that comes with this migration.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; it held no DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "CatalogRequestStatus" AS ENUM ('WAITING', 'CHANGES_ASKED', 'ADDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CatalogRequestStep" AS ENUM ('SENT', 'RESENT', 'CHANGES_ASKED', 'ADDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OwnerChangeOutcome" AS ENUM ('STAYS_OWNER', 'OTHER_ROLE', 'REMOVED');

-- CreateEnum
CREATE TYPE "OwnerChangeStatus" AS ENUM ('PENDING', 'ACCEPTED', 'CANCELLED');

-- AlterEnum


ALTER TYPE "NotificationKind" ADD VALUE 'CATALOG_REQUEST_SENT';
ALTER TYPE "NotificationKind" ADD VALUE 'CATALOG_REQUEST_ADDED';
ALTER TYPE "NotificationKind" ADD VALUE 'CATALOG_REQUEST_REJECTED';
ALTER TYPE "NotificationKind" ADD VALUE 'CATALOG_REQUEST_CHANGES';
ALTER TYPE "NotificationKind" ADD VALUE 'OWNER_CHANGED';

-- CreateTable
CREATE TABLE "CatalogRequest" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "kind" "CatalogEntryKind" NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "CatalogRequestStatus" NOT NULL DEFAULT 'WAITING',
    "requestedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEntryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogRequestEntry" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "step" "CatalogRequestStep" NOT NULL,
    "kind" "CatalogEntryKind",
    "nameEn" TEXT,
    "nameAr" TEXT,
    "message" TEXT,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogRequestEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerChange" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "newOwnerEmail" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "currentOwnerUserId" TEXT,
    "outcome" "OwnerChangeOutcome",
    "outcomeRole" "Role",
    "outcomeCenterIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT NOT NULL,
    "status" "OwnerChangeStatus" NOT NULL DEFAULT 'PENDING',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedBy" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "OwnerChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CenterLifecycleChange" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "fromState" "CenterLifecycleState" NOT NULL,
    "toState" "CenterLifecycleState" NOT NULL,
    "reason" TEXT,
    "fromBilling" BOOLEAN NOT NULL DEFAULT false,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CenterLifecycleChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CatalogRequest_centerId_status_idx" ON "CatalogRequest"("centerId", "status");

-- CreateIndex
CREATE INDEX "CatalogRequest_status_lastEntryAt_idx" ON "CatalogRequest"("status", "lastEntryAt");

-- CreateIndex
CREATE INDEX "CatalogRequestEntry_requestId_createdAt_idx" ON "CatalogRequestEntry"("requestId", "createdAt");

-- CreateIndex
CREATE INDEX "CatalogRequestEntry_centerId_idx" ON "CatalogRequestEntry"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerChange_invitationId_key" ON "OwnerChange"("invitationId");

-- CreateIndex
CREATE INDEX "OwnerChange_organizationId_createdAt_idx" ON "OwnerChange"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "CenterLifecycleChange_centerId_createdAt_idx" ON "CenterLifecycleChange"("centerId", "createdAt");

-- AddForeignKey
ALTER TABLE "CatalogRequest" ADD CONSTRAINT "CatalogRequest_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogRequestEntry" ADD CONSTRAINT "CatalogRequestEntry_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogRequestEntry" ADD CONSTRAINT "CatalogRequestEntry_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CatalogRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerChange" ADD CONSTRAINT "OwnerChange_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerChange" ADD CONSTRAINT "OwnerChange_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "Invitation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterLifecycleChange" ADD CONSTRAINT "CenterLifecycleChange_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "CatalogRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CatalogRequestEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OwnerChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CenterLifecycleChange" ENABLE ROW LEVEL SECURITY;

-- 2. At most one change of Owner waits per organization. Prisma cannot express a
--    partial index: a generated diff shows it as a DROP INDEX (CLAUDE.md rule 7).
CREATE UNIQUE INDEX "OwnerChange_one_pending_per_organization"
  ON "OwnerChange"("organizationId") WHERE "status" = 'PENDING';

-- 3. What a catalog request and each line of its exchange must hold.
ALTER TABLE "CatalogRequest" ADD CONSTRAINT "CatalogRequest_text_check" CHECK (
  char_length(btrim("nameEn")) BETWEEN 1 AND 80
  AND char_length(btrim("nameAr")) BETWEEN 1 AND 80
  AND char_length(btrim("reason")) BETWEEN 1 AND 500
);
ALTER TABLE "CatalogRequestEntry" ADD CONSTRAINT "CatalogRequestEntry_step_check" CHECK (
  CASE
    WHEN "step" IN ('SENT', 'RESENT') THEN
      num_nonnulls("kind", "nameEn", "nameAr", "message") = 4
      AND char_length(btrim("nameEn")) BETWEEN 1 AND 80
      AND char_length(btrim("nameAr")) BETWEEN 1 AND 80
    WHEN "step" = 'ADDED' THEN num_nonnulls("kind", "nameEn", "nameAr") = 0
    ELSE num_nonnulls("kind", "nameEn", "nameAr") = 0 AND "message" IS NOT NULL
  END
  AND ("message" IS NULL OR char_length(btrim("message")) BETWEEN 1 AND 500)
);

-- 4. A change of Owner: what happens to the Owner before is asked exactly when
--    there is one; a role and its branches exactly for "another role", and never
--    OWNER or TEACHER; and who closed it goes with how it was closed.
ALTER TABLE "OwnerChange" ADD CONSTRAINT "OwnerChange_shape_check" CHECK (
  char_length(btrim("reason")) BETWEEN 1 AND 500
  AND char_length("newOwnerEmail") BETWEEN 3 AND 254
  AND "outcomeCenterIds" IS NOT NULL
  AND ("currentOwnerUserId" IS NULL) = ("outcome" IS NULL)
  AND CASE
    WHEN "outcome" = 'OTHER_ROLE' THEN
      "outcomeRole" IS NOT NULL
      AND "outcomeRole" IN ('MANAGER', 'RECEPTIONIST', 'ACCOUNTANT')
      AND cardinality("outcomeCenterIds") >= 1
    ELSE "outcomeRole" IS NULL AND cardinality("outcomeCenterIds") = 0
  END
);
ALTER TABLE "OwnerChange" ADD CONSTRAINT "OwnerChange_status_check" CHECK (
  CASE "status"
    WHEN 'PENDING' THEN num_nonnulls("acceptedBy", "acceptedAt", "cancelledBy", "cancelledAt") = 0
    WHEN 'ACCEPTED' THEN num_nonnulls("acceptedBy", "acceptedAt") = 2 AND num_nonnulls("cancelledBy", "cancelledAt") = 0
    ELSE num_nonnulls("cancelledBy", "cancelledAt") = 2 AND num_nonnulls("acceptedBy", "acceptedAt") = 0
  END
);

-- 5. A suspension or a reactivation says why, unless Billing's Suspend made it.
ALTER TABLE "CenterLifecycleChange" ADD CONSTRAINT "CenterLifecycleChange_reason_check" CHECK (
  "fromState" <> "toState"
  AND ("reason" IS NULL OR char_length(btrim("reason")) BETWEEN 1 AND 500)
  AND ("reason" IS NOT NULL OR "fromBilling" OR 'SUSPENDED' NOT IN ("fromState", "toState"))
);

-- 6. What was said, and why a branch was suspended, is never rewritten. A row
--    goes only with its branch.
CREATE OR REPLACE FUNCTION public.kayedu_bug4_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = OLD."centerId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A row of % is never changed or deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "CatalogRequestEntry_append_only"
  BEFORE UPDATE OR DELETE ON "CatalogRequestEntry"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_bug4_append_only();
CREATE TRIGGER "CenterLifecycleChange_append_only"
  BEFORE UPDATE OR DELETE ON "CenterLifecycleChange"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_bug4_append_only();

-- 7. A line of an exchange belongs to its request's branch, and nothing is said
--    on a request once it is closed (the line that closes it is written first).
CREATE OR REPLACE FUNCTION public.kayedu_catalog_request_entry_open() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "CatalogRequest" r
    WHERE r."id" = NEW."requestId" AND r."centerId" = NEW."centerId" AND r."status" IN ('WAITING', 'CHANGES_ASKED')
  ) THEN
    RAISE EXCEPTION 'This catalog request is closed or belongs to another branch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "CatalogRequestEntry_open"
  BEFORE INSERT ON "CatalogRequestEntry"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_catalog_request_entry_open();

-- 8. A change of Owner is decided once. While it waits only its link may be
--    replaced; who, what and why were chosen when it was started.
CREATE OR REPLACE FUNCTION public.kayedu_owner_change_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'PENDING'
     OR NEW."id" <> OLD."id"
     OR NEW."organizationId" <> OLD."organizationId"
     OR NEW."newOwnerEmail" <> OLD."newOwnerEmail"
     OR NEW."currentOwnerUserId" IS DISTINCT FROM OLD."currentOwnerUserId"
     OR NEW."outcome" IS DISTINCT FROM OLD."outcome"
     OR NEW."outcomeRole" IS DISTINCT FROM OLD."outcomeRole"
     OR NEW."outcomeCenterIds" IS DISTINCT FROM OLD."outcomeCenterIds"
     OR NEW."reason" <> OLD."reason"
     OR NEW."createdBy" <> OLD."createdBy"
     OR NEW."createdAt" <> OLD."createdAt"
  THEN
    RAISE EXCEPTION 'A change of Owner is never edited, and is closed once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "OwnerChange_final"
  BEFORE UPDATE ON "OwnerChange"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_owner_change_final();

-- 9. Executable by nobody but their owner (CP2).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'kayedu_bug4_append_only()',
    'kayedu_catalog_request_entry_open()',
    'kayedu_owner_change_final()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
