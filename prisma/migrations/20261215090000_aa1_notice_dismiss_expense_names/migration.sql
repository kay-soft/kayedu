-- AA1 (D-AA1): a person can delete a notice from their inbox, and an expense
-- category has a name in English and in Arabic. Additive only: two tables gain
-- nullable columns, nothing is dropped or renamed. No new table, trigger or
-- index: every notice read already leads with "userId" (the W1 indexes).

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "nameAr" TEXT,
ADD COLUMN     "nameEn" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dismissedAt" TIMESTAMP(3);

-- ── Backfill (hand-written) ─────────────────────────────────────────────
-- A category has one name today. Whichever script it is in, the other
-- language starts as the same text until someone edits it, so both columns
-- take "name": an Arabic one is its Arabic name (and stands in for the English
-- one), any other is its English name (and stands in for the Arabic one).
-- "name" is kept and DEPRECATED.
UPDATE "ExpenseCategory"
SET "nameEn" = "name", "nameAr" = "name"
WHERE "nameEn" IS NULL AND "nameAr" IS NULL;
