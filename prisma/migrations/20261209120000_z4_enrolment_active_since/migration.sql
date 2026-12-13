-- Z4 (D-Z04) — a student is expected at a session only while enrolled.
-- Additive: one column, one index, one trigger, one backfill.

-- ── 1. Enrollment.activeSince: the start of the current ACTIVE period ─────
-- Added with the column default so the NOT NULL holds at once, then
-- backfilled from enrolledAt (U8 already resets enrolledAt on a rejoin, so it
-- is the start of every row's current period).
ALTER TABLE "Enrollment" ADD COLUMN     "activeSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Enrollment" SET "activeSince" = "enrolledAt";

-- ── 2. The roster reads: a class's ACTIVE enrolments up to a session start ─
CREATE INDEX "Enrollment_classGroupId_status_activeSince_idx" ON "Enrollment"("classGroupId", "status", "activeSince");

-- ── 3. Every activation starts a new period ──────────────────────────────
-- The writers set activeSince themselves (lib/db/reservations.ts's
-- claimClassSeat, the scoped setStatus/reactivate). This is the net under
-- them: a status flip to ACTIVE from anything else, by a writer that did not
-- set activeSince, stamps it now. A writer's own value always wins.
CREATE OR REPLACE FUNCTION "Enrollment_active_since"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'ACTIVE'
     AND OLD."status" IS DISTINCT FROM NEW."status"
     AND NEW."activeSince" IS NOT DISTINCT FROM OLD."activeSince" THEN
    NEW."activeSince" := CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Enrollment_active_since"
  BEFORE UPDATE ON "Enrollment"
  FOR EACH ROW EXECUTE FUNCTION "Enrollment_active_since"();

-- Executable by nobody but its owner (the CP2 lesson).
DO $$
DECLARE
  fn text := 'public."Enrollment_active_since"()';
  api_role text;
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, api_role);
    END IF;
  END LOOP;
END $$;
