-- AA8 (D-AA8-1, D-AA8-3) — workbooks: "Students of this teacher", and a
-- workbook sold at chosen sessions of its class. Additive: one enum value
-- and one column. No table, trigger or hand-written index is added (CLAUDE.md
-- rule 7's list is unchanged).
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).
--
-- Postgres refuses to use an enum value in the transaction that added it
-- ("unsafe use of new value"), so the mapping of the old rules to the new one
-- and the CHECK are the next migration,
-- `20261218090100_aa8_workbooks_buyers_mapping`.

-- AlterEnum
ALTER TYPE "WorkbookBuyerRule" ADD VALUE 'TEACHER_STUDENTS';

-- AlterTable
ALTER TABLE "Workbook" ADD COLUMN     "sessionsOnly" BOOLEAN NOT NULL DEFAULT false;
