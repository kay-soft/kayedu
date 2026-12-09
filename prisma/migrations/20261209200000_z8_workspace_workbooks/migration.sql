-- Z8 (D-Z08) — a premium teacher's own workbooks and codes in a PERSONAL
-- workspace. prisma/schema.prisma is unchanged: the read-only
-- `prisma migrate diff --from-url <DIRECT_URL> --to-schema-datamodel
-- prisma/schema.prisma --script` against dev answered "This is an empty
-- migration." (no DROP INDEX to remove). Hand-written and additive only — no
-- table, column, index or enum value changes, no backfill (no workspace held
-- a workbook before Z8: `createWorkbook` refused a PERSONAL centre).
--
-- The code refuses first (lib/db/workbooks.ts: `workspaceCutFixed` on create,
-- edit and restock; `workspaceNotSettled` on a teacher payment). These make
-- D-Z08 item 1 true for every path, a hand-written statement included. A
-- CHECK cannot read another table, hence triggers (the W8a / W8c precedent):
--   1. a workspace product's cut is the forced PERCENTAGE 0;
--   2. a workspace sale freezes a 0 centre share (the teacher keeps 100 %);
--   3. a workspace holds no teacher payment (no advance, payout or settlement
--      — the teacher sold their own goods; CLAUDE.md rule 15's reasoning).

-- 1. Workbook: in a PERSONAL centre the cut is PERCENTAGE 0.
CREATE OR REPLACE FUNCTION "Workbook_workspace_cut"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'PERSONAL')
     AND NOT (NEW."centerShareType" = 'PERCENTAGE' AND NEW."centerShareValue" = 0) THEN
    RAISE EXCEPTION 'Workbook: a PERSONAL workspace''s product takes no cut (D-Z08)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Workbook_workspace_cut"
  BEFORE INSERT OR UPDATE OF "centerId", "centerShareType", "centerShareValue" ON "Workbook"
  FOR EACH ROW EXECUTE FUNCTION "Workbook_workspace_cut"();

-- 2. WorkbookSale: in a PERSONAL centre the frozen centre share is 0.
CREATE OR REPLACE FUNCTION "WorkbookSale_workspace_no_cut"() RETURNS trigger AS $$
BEGIN
  IF NEW."centerShareSnapshot" <> 0
     AND EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'PERSONAL') THEN
    RAISE EXCEPTION 'WorkbookSale: a PERSONAL workspace''s sale keeps no centre share (D-Z08)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkbookSale_workspace_no_cut"
  BEFORE INSERT OR UPDATE OF "centerId", "centerShareSnapshot" ON "WorkbookSale"
  FOR EACH ROW EXECUTE FUNCTION "WorkbookSale_workspace_no_cut"();

-- 3. WorkbookTeacherPayment: never in a PERSONAL centre.
CREATE OR REPLACE FUNCTION "WorkbookTeacherPayment_branch_only"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'PERSONAL') THEN
    RAISE EXCEPTION 'WorkbookTeacherPayment: a PERSONAL workspace pays no teacher (D-Z08)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkbookTeacherPayment_branch_only"
  BEFORE INSERT OR UPDATE OF "centerId" ON "WorkbookTeacherPayment"
  FOR EACH ROW EXECUTE FUNCTION "WorkbookTeacherPayment_branch_only"();

-- Executable by nobody but their owner (the CP2 lesson).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public."Workbook_workspace_cut"()',
    'public."WorkbookSale_workspace_no_cut"()',
    'public."WorkbookTeacherPayment_branch_only"()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
