-- Z7 (D-Z07) — access codes for a teacher's online sessions, sold one code per
-- copy on the workbook ledger. Additive: one enum, one column on Workbook
-- (`kind`, default WORKBOOK — every existing row stays a workbook, so no
-- backfill), one tenant table (`WorkbookCode`, RLS on), its CHECKs and two
-- trigger functions (each with the CP2 REVOKE block). No hand-written index:
-- CLAUDE.md rule 7's list is unchanged.
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- index drop to remove).

-- CreateEnum
CREATE TYPE "WorkbookKind" AS ENUM ('WORKBOOK', 'CODE');

-- AlterTable
ALTER TABLE "Workbook" ADD COLUMN     "kind" "WorkbookKind" NOT NULL DEFAULT 'WORKBOOK';

-- CreateTable
CREATE TABLE "WorkbookCode" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "workbookId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "addedMovementId" TEXT NOT NULL,
    "batchLine" INTEGER NOT NULL,
    "addedBy" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "saleId" TEXT,
    "voidedBack" BOOLEAN NOT NULL DEFAULT false,
    "outMovementId" TEXT,

    CONSTRAINT "WorkbookCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkbookCode_centerId_idx" ON "WorkbookCode"("centerId");

-- CreateIndex
CREATE INDEX "WorkbookCode_workbookId_saleId_idx" ON "WorkbookCode"("workbookId", "saleId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkbookCode_workbookId_code_key" ON "WorkbookCode"("workbookId", "code");

-- AddForeignKey
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "Workbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_addedMovementId_fkey" FOREIGN KEY ("addedMovementId") REFERENCES "WorkbookStockMovement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "WorkbookSale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_outMovementId_fkey" FOREIGN KEY ("outMovementId") REFERENCES "WorkbookStockMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- ── Hand-written (Z7, D-Z07) ───────────────────────────────────────────────

-- 1. Every table in `public` has RLS on with zero policies (docs/02 §12,
--    `check:rls`); a new table enables it in its own migration.
ALTER TABLE "WorkbookCode" ENABLE ROW LEVEL SECURITY;

-- 2. The code itself: trimmed, 1 to 100 characters, on one line (D-Z07
--    item 2 — the writer trims each pasted line and refuses blanks).
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_code_shape"
  CHECK ("code" = btrim("code") AND char_length("code") BETWEEN 1 AND 100
    AND position(E'\n' IN "code") = 0 AND position(E'\r' IN "code") = 0);

--    Its line in its batch: a batch holds at most 1,000 codes.
ALTER TABLE "WorkbookCode" ADD CONSTRAINT "WorkbookCode_batch_line_range"
  CHECK ("batchLine" BETWEEN 1 AND 1000);

-- 3. A code belongs to a CODE product of its own branch, came in on a
--    RECEIVED movement of that product, is sold only on a live sale of that
--    product, and leaves stock only by a RETURNED or ADJUSTMENT movement of
--    it. Its identity (branch, product, text, batch, who and when) never
--    changes. Clearing `saleId` or `outMovementId` is never refused here: a
--    void returns codes that way, and a branch's cascade delete (the gates'
--    cleanup) sets them null on its way out.
CREATE OR REPLACE FUNCTION "WorkbookCode_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."centerId" IS DISTINCT FROM OLD."centerId"
       OR NEW."workbookId" IS DISTINCT FROM OLD."workbookId"
       OR NEW."code" IS DISTINCT FROM OLD."code"
       OR NEW."addedMovementId" IS DISTINCT FROM OLD."addedMovementId"
       OR NEW."batchLine" IS DISTINCT FROM OLD."batchLine"
       OR NEW."addedBy" IS DISTINCT FROM OLD."addedBy"
       OR NEW."addedAt" IS DISTINCT FROM OLD."addedAt" THEN
      RAISE EXCEPTION 'WorkbookCode: a code''s branch, product, text and batch never change'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM "Workbook" w
      WHERE w."id" = NEW."workbookId" AND w."centerId" = NEW."centerId" AND w."kind" = 'CODE'
    ) THEN
      RAISE EXCEPTION 'WorkbookCode: codes belong to a CODE product of the same branch'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "WorkbookStockMovement" m
      WHERE m."id" = NEW."addedMovementId" AND m."workbookId" = NEW."workbookId"
        AND m."centerId" = NEW."centerId" AND m."kind" = 'RECEIVED'
    ) THEN
      RAISE EXCEPTION 'WorkbookCode: a code is added by a RECEIVED movement of its product'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."saleId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."saleId" IS DISTINCT FROM OLD."saleId") THEN
    IF NOT EXISTS (
      SELECT 1 FROM "WorkbookSale" s
      WHERE s."id" = NEW."saleId" AND s."workbookId" = NEW."workbookId"
        AND s."centerId" = NEW."centerId" AND s."voided" = false
    ) THEN
      RAISE EXCEPTION 'WorkbookCode: a code is sold only on a live sale of its own product'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."outMovementId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."outMovementId" IS DISTINCT FROM OLD."outMovementId") THEN
    IF NOT EXISTS (
      SELECT 1 FROM "WorkbookStockMovement" m
      WHERE m."id" = NEW."outMovementId" AND m."workbookId" = NEW."workbookId"
        AND m."centerId" = NEW."centerId" AND m."kind" IN ('RETURNED', 'ADJUSTMENT')
    ) THEN
      RAISE EXCEPTION 'WorkbookCode: a code leaves stock by a RETURNED or ADJUSTMENT movement of its product'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkbookCode_guard"
  BEFORE INSERT OR UPDATE ON "WorkbookCode"
  FOR EACH ROW EXECUTE FUNCTION "WorkbookCode_guard"();

-- 4. A product's kind is fixed at creation (D-Z07 item 1): its stock is
--    counted from copies or from codes, and the two never mix.
CREATE OR REPLACE FUNCTION "Workbook_kind_fixed"() RETURNS trigger AS $$
BEGIN
  IF NEW."kind" IS DISTINCT FROM OLD."kind" THEN
    RAISE EXCEPTION 'Workbook: a product''s kind never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Workbook_kind_fixed"
  BEFORE UPDATE ON "Workbook"
  FOR EACH ROW EXECUTE FUNCTION "Workbook_kind_fixed"();

-- Executable by nobody but their owner (the CP2 lesson).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public."WorkbookCode_guard"()', 'public."Workbook_kind_fixed"()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
