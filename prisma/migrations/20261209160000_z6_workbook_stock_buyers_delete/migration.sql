-- Z6 (D-Z06) — workbooks: stock at creation, restock at a price, out of stock
-- at 0, who may buy, and a soft delete once the teacher is settled. Additive:
-- one enum, three columns on Workbook, one on WorkbookStockMovement. No table,
-- trigger or hand-written index is added (CLAUDE.md rule 7's list is
-- unchanged).
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "WorkbookBuyerRule" AS ENUM ('ANYONE', 'CLASS_WARN', 'CLASS_ONLY');

-- AlterTable
ALTER TABLE "Workbook" ADD COLUMN     "buyerRule" "WorkbookBuyerRule" NOT NULL DEFAULT 'ANYONE',
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT;

-- AlterTable
ALTER TABLE "WorkbookStockMovement" ADD COLUMN     "unitPrice" INTEGER;


-- ── Hand-written (Z6, D-Z06) ───────────────────────────────────────────────

-- 1. The soft delete (D-Z06 item 6): who and when are set together, and a
--    deleted workbook is never active (it takes no sale and no copies).
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_deleted_pair"
  CHECK (("deletedAt" IS NULL) = ("deletedBy" IS NULL));

ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_deleted_inactive"
  CHECK ("deletedAt" IS NULL OR "active" = false);

-- 2. Restock at a price (D-Z06 item 2): the price in force is recorded on a
--    RECEIVED movement only, and is a positive number of piastres. RECEIVED
--    rows from before Z6 keep NULL (the price then is not known).
ALTER TABLE "WorkbookStockMovement" ADD CONSTRAINT "WorkbookStockMovement_unit_price"
  CHECK ("unitPrice" IS NULL OR ("kind" = 'RECEIVED' AND "unitPrice" > 0));

-- 3. Backfill (D-Z06 item 3): a workbook whose copies ran out before Z6 is
--    "Out of stock" now — inactive, as a sale, return or adjustment reaching
--    0 makes it from Z6 on. Only a workbook that has received copies and has
--    none left; one that never received any stays as it is. Receiving copies
--    makes it active again.
UPDATE "Workbook" w SET "active" = false
WHERE w."active" = true
  AND w."deletedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "WorkbookStockMovement" m
    WHERE m."workbookId" = w."id" AND m."centerId" = w."centerId" AND m."kind" = 'RECEIVED'
  )
  AND (
    COALESCE((SELECT SUM(CASE WHEN m."kind" = 'RECEIVED' THEN m."quantity" ELSE -m."quantity" END)
              FROM "WorkbookStockMovement" m
              WHERE m."workbookId" = w."id" AND m."centerId" = w."centerId"), 0)
    - COALESCE((SELECT SUM(s."quantity") FROM "WorkbookSale" s
                WHERE s."workbookId" = w."id" AND s."centerId" = w."centerId" AND s."voided" = false), 0)
  ) <= 0;
