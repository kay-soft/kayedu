-- CP2's open items 1–3 (docs/batch-Y-log.md, CP2 "Still failing"; closed at Y24's final run).
-- Hand-written: no schema change Prisma models — RLS, function grants and a CHECK.

-- ── 1. Row-level security: on, zero policies (SEC-2a D-19; check:rls, SEC-10) ─
-- Y18 created StudentYearDecision and Y9 TeacherRequestBlock without it.
ALTER TABLE "StudentYearDecision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeacherRequestBlock" ENABLE ROW LEVEL SECURITY;

-- ── 2. Trigger functions executable by nobody but their owner (as W8c's) ──
-- Y14's SessionWorkbook_same_center and Y20's two support-mode functions.
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public."SessionWorkbook_same_center"()',
    'public.kayedu_support_session_close_only()',
    'public.kayedu_audit_log_support_mode()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- ── 3. Y18's year-end CHECK: a half-set year end is refused ───────────────
-- With "yearEndDay" NULL the second branch was NULL (not false), and a CHECK
-- passes on NULL, so (6, NULL) was stored. Both columns are now required there.
ALTER TABLE "CatalogEducationSystem" DROP CONSTRAINT "CatalogEducationSystem_year_end_check";
ALTER TABLE "CatalogEducationSystem" ADD CONSTRAINT "CatalogEducationSystem_year_end_check"
  CHECK (
    ("yearEndMonth" IS NULL AND "yearEndDay" IS NULL)
    OR (
      "yearEndMonth" IS NOT NULL
      AND "yearEndDay" IS NOT NULL
      AND "yearEndMonth" BETWEEN 1 AND 12
      AND "yearEndDay" >= 1
      AND "yearEndDay" <= CASE "yearEndMonth"
        WHEN 2 THEN 29
        WHEN 4 THEN 30
        WHEN 6 THEN 30
        WHEN 9 THEN 30
        WHEN 11 THEN 30
        ELSE 31
      END
    )
  );
