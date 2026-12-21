-- AA6 (T17, T21) — a session's hours change in place, and its branch cut
-- changes with the payments already recorded voided and recorded again.
-- Additive: one new table, two nullable columns on "Session" that no existing
-- row fills, and one more action on the support-mode money list. No backfill.

-- AlterTable — the weekly slot a session was made for, kept when its hours are
-- changed in place (D-AA6-5); the class-sessions engine reads them.
ALTER TABLE "Session" ADD COLUMN     "originalEndTime" TEXT,
ADD COLUMN     "originalStartTime" TEXT;

-- CreateTable
CREATE TABLE "SessionCutChange" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "fromType" "ShareType" NOT NULL,
    "fromValue" INTEGER NOT NULL,
    "toType" "ShareType" NOT NULL,
    "toValue" INTEGER NOT NULL,
    "paymentsResplit" INTEGER NOT NULL,
    "changedBy" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionCutChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SessionCutChange_centerId_idx" ON "SessionCutChange"("centerId");

-- CreateIndex
CREATE INDEX "SessionCutChange_centerId_sessionId_idx" ON "SessionCutChange"("centerId", "sessionId");

-- AddForeignKey
ALTER TABLE "SessionCutChange" ADD CONSTRAINT "SessionCutChange_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionCutChange" ADD CONSTRAINT "SessionCutChange_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "SessionCutChange" ENABLE ROW LEVEL SECURITY;

-- 2. A cut is whole piastres from 0, or a whole percent 0–100.
ALTER TABLE "SessionCutChange" ADD CONSTRAINT "SessionCutChange_values_check" CHECK (
  "fromValue" >= 0 AND ("fromType" = 'FIXED' OR "fromValue" <= 100)
  AND "toValue" >= 0 AND ("toType" = 'FIXED' OR "toValue" <= 100)
  AND "paymentsResplit" >= 0
);

-- 3. The original slot is a start and an end together, or neither.
ALTER TABLE "Session" ADD CONSTRAINT "Session_original_hours_check"
  CHECK (("originalStartTime" IS NULL) = ("originalEndTime" IS NULL));

-- 4. Money is read-only in support mode (Y20, D-Y20): a session's cut change
--    joins the list. The function is Y20's, unchanged but for that one action;
--    the list matches SUPPORT_READ_ONLY_MONEY_ACTIONS
--    (lib/db/support-sessions.ts; check:admin compares them).
CREATE OR REPLACE FUNCTION public.kayedu_audit_log_support_mode() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  live_id TEXT;
BEGIN
  IF NEW."supportSessionId" IS NOT NULL OR NEW."actorUserId" IS NULL OR NEW."action" LIKE 'platform.%' THEN
    RETURN NEW;
  END IF;
  SELECT s."id" INTO live_id
    FROM "SupportSession" s
   WHERE s."adminUserId" = NEW."actorUserId"
     AND (NEW."centerId" IS NULL OR s."centerId" = NEW."centerId")
     AND s."startedAt" <= now()
     AND COALESCE(s."endedAt", s."endsAt") > now() - interval '2 minutes'
   ORDER BY s."startedAt" DESC
   LIMIT 1;
  IF live_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."action" IN (
       'payment.record', 'payment.void', 'payment.refund', 'payment.discount',
       'session.discount.set', 'session.discount.clear', 'session.cut.change',
       'expense.create', 'expense.void',
       'workbook.sale', 'workbook.sale.void', 'workbook.teacher.pay')
     OR NEW."action" LIKE 'settlement.%'
  THEN
    RAISE EXCEPTION 'supportReadOnlyMoney: money is read-only in support mode (%)', NEW."action"
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW."actorKind" := 'PLATFORM_SUPPORT';
  NEW."supportSessionId" := live_id;
  RETURN NEW;
END $$;

-- Executable by nobody but its owner (CP2) — said again beside the new body.
DO $$
DECLARE
  api_role text;
BEGIN
  REVOKE ALL ON FUNCTION public.kayedu_audit_log_support_mode() FROM PUBLIC;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kayedu_audit_log_support_mode() FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
