-- Y20 (D-Y20): every table in `public` has RLS on with zero policies (docs/02
-- §12, SEC-2a D-19 (a); `check:rls` and check:security SEC-10). The table was
-- created by 20261202140000_y20_support_mode, already applied, so this is its
-- own migration. Its trigger functions need nothing: the SEC-2a default
-- privileges already revoke EXECUTE from PUBLIC and the Data API roles.
ALTER TABLE "SupportSession" ENABLE ROW LEVEL SECURITY;
