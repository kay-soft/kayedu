-- Y20 (D-Y20): support mode.
--
-- 1. SupportSession — KayEdu opening one branch as support for 60 minutes,
--    with a required reason (kept here, never in an audit row — D-20).
-- 2. AuditLog.actorKind (USER | PLATFORM_SUPPORT, default USER) and
--    AuditLog.supportSessionId. Added with their defaults: no existing row is
--    updated (the append-only trigger stays in force).
-- 3. Hand-written: the SupportSession CHECKs and its close-only guard; the
--    partial unique index SupportSession_one_open_per_admin (CLAUDE.md rule
--    7); AuditLog_actor_kind_check; the BEFORE INSERT trigger
--    AuditLog_support_mode, which marks every row an admin writes during a
--    live support session at that branch and refuses its money writes
--    (supportReadOnlyMoney — every money write audits on its own transaction,
--    SEC-60, so the refusal rolls the money back with it); and the append-only
--    function re-created to compare the new columns too (stricter, never
--    looser).

-- CreateEnum
CREATE TYPE "AuditActorKind" AS ENUM ('USER', 'PLATFORM_SUPPORT');

-- CreateEnum
CREATE TYPE "SupportSessionEnd" AS ENUM ('EXIT', 'SIGN_OUT', 'REPLACED', 'EXPIRED');

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "actorKind" "AuditActorKind" NOT NULL DEFAULT 'USER',
ADD COLUMN     "supportSessionId" TEXT;

-- CreateTable
CREATE TABLE "SupportSession" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" "SupportSessionEnd",

    CONSTRAINT "SupportSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportSession_adminUserId_startedAt_idx" ON "SupportSession"("adminUserId", "startedAt");

-- CreateIndex
CREATE INDEX "SupportSession_centerId_startedAt_idx" ON "SupportSession"("centerId", "startedAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorKind_createdAt_idx" ON "AuditLog"("actorKind", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_supportSessionId_idx" ON "AuditLog"("supportSessionId");

-- AddForeignKey
ALTER TABLE "SupportSession" ADD CONSTRAINT "SupportSession_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportSession" ADD CONSTRAINT "SupportSession_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written ───────────────────────────────────────────────────────────

-- SupportSession: a reason is required; it ends after it starts; an end is
-- recorded within the session's own time, with its reason.
ALTER TABLE "SupportSession" ADD CONSTRAINT "SupportSession_reason_check"
  CHECK (char_length(btrim("reason")) BETWEEN 1 AND 500);
ALTER TABLE "SupportSession" ADD CONSTRAINT "SupportSession_time_check"
  CHECK ("endsAt" > "startedAt"
    AND ("endedAt" IS NULL OR ("endedAt" >= "startedAt" AND "endedAt" <= "endsAt")));
ALTER TABLE "SupportSession" ADD CONSTRAINT "SupportSession_end_check"
  CHECK (("endedAt" IS NULL) = ("endReason" IS NULL));

-- At most one open support session per admin (a new one closes the last).
CREATE UNIQUE INDEX "SupportSession_one_open_per_admin"
  ON "SupportSession"("adminUserId") WHERE "endedAt" IS NULL;

-- A support session is only ever closed: nothing else about it changes, and
-- a closed one never reopens.
CREATE FUNCTION public.kayedu_support_session_close_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS NOT DISTINCT FROM OLD."id"
     AND NEW."adminUserId" IS NOT DISTINCT FROM OLD."adminUserId"
     AND NEW."centerId" IS NOT DISTINCT FROM OLD."centerId"
     AND NEW."reason" IS NOT DISTINCT FROM OLD."reason"
     AND NEW."startedAt" IS NOT DISTINCT FROM OLD."startedAt"
     AND NEW."endsAt" IS NOT DISTINCT FROM OLD."endsAt"
     AND OLD."endedAt" IS NULL
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'SupportSession may only be closed once' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER "SupportSession_close_only"
  BEFORE UPDATE ON "SupportSession"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_support_session_close_only();

-- A support row always names its session; a USER row never does.
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actor_kind_check"
  CHECK (("actorKind" = 'USER') = ("supportSessionId" IS NULL));

-- Every audit row written by an admin while their support session at that
-- branch is live is a support row — whichever writer wrote it, so no call
-- site has to remember. platform.* rows (the admin console's own) are left
-- alone; the start and end rows set both columns themselves. Two minutes of
-- grace past the end cover the app's and the database's clocks disagreeing:
-- after the end the admin holds no relation at the branch, so nothing else
-- of theirs can land there. A money write in support mode is refused here —
-- the list matches SUPPORT_READ_ONLY_MONEY_ACTIONS (lib/db/support-sessions.ts;
-- check:admin compares them).
CREATE FUNCTION public.kayedu_audit_log_support_mode() RETURNS trigger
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
       'session.discount.set', 'session.discount.clear',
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

CREATE TRIGGER "AuditLog_support_mode"
  BEFORE INSERT ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_audit_log_support_mode();

-- The append-only rule (SEC-60) now also holds the W7b and Y20 columns still:
-- the only UPDATE allowed is a foreign key's own ON DELETE SET NULL.
CREATE OR REPLACE FUNCTION public.kayedu_audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Test cleanup only (scripts/lib/audit-maintenance.ts), inside one
    -- transaction that opts in explicitly. Nothing in the app deletes audit.
    IF current_setting('kayedu.audit_maintenance', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'AuditLog is append-only: DELETE refused' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The only UPDATE allowed is a foreign key's ON DELETE SET NULL: centerId
  -- and/or actorUserId going to NULL, every other column unchanged.
  IF NEW."id" IS NOT DISTINCT FROM OLD."id"
     AND NEW."action" IS NOT DISTINCT FROM OLD."action"
     AND NEW."entityType" IS NOT DISTINCT FROM OLD."entityType"
     AND NEW."entityId" IS NOT DISTINCT FROM OLD."entityId"
     AND NEW."before"::text IS NOT DISTINCT FROM OLD."before"::text
     AND NEW."after"::text IS NOT DISTINCT FROM OLD."after"::text
     AND NEW."createdAt" IS NOT DISTINCT FROM OLD."createdAt"
     AND NEW."onBehalfOfUserId" IS NOT DISTINCT FROM OLD."onBehalfOfUserId"
     AND NEW."actorKind" IS NOT DISTINCT FROM OLD."actorKind"
     AND NEW."supportSessionId" IS NOT DISTINCT FROM OLD."supportSessionId"
     AND (NEW."centerId" IS NOT DISTINCT FROM OLD."centerId" OR NEW."centerId" IS NULL)
     AND (NEW."actorUserId" IS NOT DISTINCT FROM OLD."actorUserId" OR NEW."actorUserId" IS NULL)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AuditLog is append-only: UPDATE refused' USING ERRCODE = 'insufficient_privilege';
END $$;
