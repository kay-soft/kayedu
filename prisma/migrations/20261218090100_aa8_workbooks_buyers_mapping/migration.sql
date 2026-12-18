-- AA8 (D-AA8-1, D-AA8-4) — the second half of `..._aa8_workbooks_buyers_sessions_codes`:
-- the old class rules mapped to the new ones, a codes product loses its
-- class, and two CHECKs keep both true from now on. Hand-written; the schema
-- is unchanged by it (the read-only diff after it is empty).
--
-- Read-only counts before (18 Dec 2026), in docs/batch-AA-log.md "AA8":
--   staging — CLASS_WARN 0, CLASS_ONLY 1, codes products with a class 0;
--   dev     — CLASS_WARN 0, CLASS_ONLY 1, codes products with a class 1.

-- 1. Who can buy (D-AA8-1, given): CLASS_WARN → ANYONE, CLASS_ONLY →
--    TEACHER_STUDENTS. The old values stay in the enum (DEPRECATED, never
--    written again). Deleted workbooks are mapped too, so the CHECK holds on
--    every row.
UPDATE "Workbook" SET "buyerRule" = 'ANYONE' WHERE "buyerRule" = 'CLASS_WARN';
UPDATE "Workbook" SET "buyerRule" = 'TEACHER_STUDENTS' WHERE "buyerRule" = 'CLASS_ONLY';

ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_buyer_rule_current"
  CHECK ("buyerRule"::text IN ('ANYONE', 'TEACHER_STUDENTS'));

-- 2. Codes are not tied to classes or sessions (D-AA8-4): a codes product
--    has no class and is never "Sell at: Chosen sessions"; a workbook is
--    sessions-only only with a class. The class of an existing codes product
--    is cleared (config, not money — its sales keep their own snapshots).
--    Session links to a codes product are left in place and never read
--    (`offeredWorkbooks` reads workbooks only); the writer refuses new ones.
UPDATE "Workbook" SET "classGroupId" = NULL WHERE "kind" = 'CODE' AND "classGroupId" IS NOT NULL;

ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_code_no_class"
  CHECK (
    ("kind"::text <> 'CODE' OR ("classGroupId" IS NULL AND "sessionsOnly" = false))
    AND ("sessionsOnly" = false OR "classGroupId" IS NOT NULL)
  );
