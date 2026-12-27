-- BUG1B (D-BUG1B) — a wrong payment method is corrected, and its history kept.
-- Additive: one enum and two tables, no new column on a table that exists, and no
-- money row is rewritten. The row (and a settlement's "SettlementPart" rows) goes
-- on carrying the method it has now, so the code already deployed reads the
-- corrected method without knowing about corrections. New guards refuse only
-- writes that code never makes: a method or an amount changed on a recorded row.
-- The one change to existing data is the new permission's rows (part 9).
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; it held no DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "MethodCorrectionSide" AS ENUM ('OLD', 'NEW');

-- CreateTable
CREATE TABLE "MethodCorrection" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "paymentId" TEXT,
    "workbookSaleId" TEXT,
    "settlementId" TEXT,
    "refundId" TEXT,
    "expenseId" TEXT,
    "workbookTeacherPaymentId" TEXT,
    "number" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "correctedBy" TEXT NOT NULL,
    "correctedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "formId" TEXT,

    CONSTRAINT "MethodCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MethodCorrectionPart" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "correctionId" TEXT NOT NULL,
    "side" "MethodCorrectionSide" NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "methodLabelSnapshot" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "MethodCorrectionPart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_formId_key" ON "MethodCorrection"("formId");

-- CreateIndex
CREATE INDEX "MethodCorrection_centerId_idx" ON "MethodCorrection"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_paymentId_number_key" ON "MethodCorrection"("paymentId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_workbookSaleId_number_key" ON "MethodCorrection"("workbookSaleId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_settlementId_number_key" ON "MethodCorrection"("settlementId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_refundId_number_key" ON "MethodCorrection"("refundId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_expenseId_number_key" ON "MethodCorrection"("expenseId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrection_workbookTeacherPaymentId_number_key" ON "MethodCorrection"("workbookTeacherPaymentId", "number");

-- CreateIndex
CREATE INDEX "MethodCorrectionPart_centerId_idx" ON "MethodCorrectionPart"("centerId");

-- CreateIndex
CREATE INDEX "MethodCorrectionPart_paymentMethodId_idx" ON "MethodCorrectionPart"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "MethodCorrectionPart_correctionId_side_paymentMethodId_key" ON "MethodCorrectionPart"("correctionId", "side", "paymentMethodId");

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_workbookSaleId_fkey" FOREIGN KEY ("workbookSaleId") REFERENCES "WorkbookSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_workbookTeacherPaymentId_fkey" FOREIGN KEY ("workbookTeacherPaymentId") REFERENCES "WorkbookTeacherPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrectionPart" ADD CONSTRAINT "MethodCorrectionPart_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrectionPart" ADD CONSTRAINT "MethodCorrectionPart_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "MethodCorrection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MethodCorrectionPart" ADD CONSTRAINT "MethodCorrectionPart_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "MethodCorrection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MethodCorrectionPart" ENABLE ROW LEVEL SECURITY;

-- 2. A correction is about exactly one row, is numbered from 1 and says why.
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_one_row" CHECK (
  num_nonnulls("paymentId", "workbookSaleId", "settlementId", "refundId", "expenseId", "workbookTeacherPaymentId") = 1
);
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_number_positive" CHECK ("number" >= 1);
ALTER TABLE "MethodCorrection" ADD CONSTRAINT "MethodCorrection_reason_given" CHECK (btrim("reason") <> '');
ALTER TABLE "MethodCorrectionPart" ADD CONSTRAINT "MethodCorrectionPart_amount_shape"
  CHECK ("amount" >= 0 AND "position" >= 0);

-- 3. How the row a correction is about is paid now: its own method, or a
--    settlement's parts. No row = "Not recorded".
CREATE OR REPLACE FUNCTION public.kayedu_corrected_row_parts(c "MethodCorrection")
RETURNS TABLE ("paymentMethodId" text, "methodLabelSnapshot" text, "amount" integer, "position" integer)
LANGUAGE sql STABLE AS $$
  SELECT m."paymentMethodId", m."methodLabelSnapshot", m."amount", m."position" FROM (
    SELECT p."paymentMethodId", p."methodLabelSnapshot", p."amount", 0 AS "position" FROM "Payment" p WHERE p."id" = c."paymentId"
    UNION ALL
    SELECT w."paymentMethodId", w."methodLabelSnapshot", w."amount", 0 FROM "WorkbookSale" w WHERE w."id" = c."workbookSaleId"
    UNION ALL
    SELECT r."paymentMethodId", r."methodLabelSnapshot", r."amount", 0 FROM "Refund" r WHERE r."id" = c."refundId"
    UNION ALL
    SELECT e."paymentMethodId", e."methodLabelSnapshot", e."amount", 0 FROM "Expense" e WHERE e."id" = c."expenseId"
    UNION ALL
    SELECT t."paymentMethodId", t."methodLabelSnapshot", t."amount", 0 FROM "WorkbookTeacherPayment" t WHERE t."id" = c."workbookTeacherPaymentId"
    UNION ALL
    SELECT s."paymentMethodId", s."methodLabelSnapshot", s."amount", s."position" FROM "SettlementPart" s WHERE s."settlementId" = c."settlementId"
  ) m
  WHERE m."paymentMethodId" IS NOT NULL
$$;

-- 4. The OLD side is written by the database, from the row as it is at that
--    moment: nobody can type what a row used to say.
CREATE OR REPLACE FUNCTION public.kayedu_method_correction_old_side() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "MethodCorrectionPart"
    ("id", "centerId", "correctionId", "side", "paymentMethodId", "methodLabelSnapshot", "amount", "position")
  SELECT gen_random_uuid()::text, NEW."centerId", NEW."id", 'OLD', was."paymentMethodId", was."methodLabelSnapshot", was."amount", was."position"
  FROM public.kayedu_corrected_row_parts(NEW) was;
  RETURN NULL;
END $$;

CREATE TRIGGER "MethodCorrection_old_side"
  AFTER INSERT ON "MethodCorrection"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_old_side();

CREATE OR REPLACE FUNCTION public.kayedu_method_correction_part_side() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."side" = 'OLD' AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'The old method of a correction is copied from the row' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "MethodCorrectionPart_old_side"
  BEFORE INSERT ON "MethodCorrectionPart"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_part_side();

-- 5. A correction is never changed, and is deleted only with the row (or the
--    branch) it is about.
CREATE OR REPLACE FUNCTION public.kayedu_method_correction_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = OLD."centerId") THEN
      RETURN OLD;
    END IF;
    IF TG_TABLE_NAME = 'MethodCorrectionPart' THEN
      IF NOT EXISTS (SELECT 1 FROM "MethodCorrection" c WHERE c."id" = OLD."correctionId") THEN
        RETURN OLD;
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM "Payment" p WHERE p."id" = OLD."paymentId"
      UNION ALL SELECT 1 FROM "WorkbookSale" w WHERE w."id" = OLD."workbookSaleId"
      UNION ALL SELECT 1 FROM "Settlement" s WHERE s."id" = OLD."settlementId"
      UNION ALL SELECT 1 FROM "Refund" r WHERE r."id" = OLD."refundId"
      UNION ALL SELECT 1 FROM "Expense" e WHERE e."id" = OLD."expenseId"
      UNION ALL SELECT 1 FROM "WorkbookTeacherPayment" t WHERE t."id" = OLD."workbookTeacherPaymentId"
    ) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'A payment method correction is never changed or deleted' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "MethodCorrection_append_only"
  BEFORE UPDATE OR DELETE ON "MethodCorrection"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_append_only();
CREATE TRIGGER "MethodCorrectionPart_append_only"
  BEFORE UPDATE OR DELETE ON "MethodCorrectionPart"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_append_only();

-- 6. A correction, checked when the transaction commits (its new side and the
--    row are written by then): the row is there, of the same branch, not voided,
--    and a settlement is PAID; corrections are numbered without a gap; each side
--    makes the row's amount to the piastre, with one method unless it is a
--    teacher's pay; the new side is not the old one; every method is the
--    branch's; and the row says what its last correction says.
CREATE OR REPLACE FUNCTION public.kayedu_method_correction_match() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target text;
  c "MethodCorrection"%ROWTYPE;
  about record;
  sides record;
BEGIN
  IF TG_TABLE_NAME = 'MethodCorrection' THEN
    target := NEW."id";
  ELSE
    target := NEW."correctionId";
  END IF;
  SELECT * INTO c FROM "MethodCorrection" WHERE "id" = target;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT m.* INTO about FROM (
    SELECT p."centerId", p."amount" AS total, p."voided" AS closed_to_it FROM "Payment" p WHERE p."id" = c."paymentId"
    UNION ALL SELECT w."centerId", w."amount", w."voided" FROM "WorkbookSale" w WHERE w."id" = c."workbookSaleId"
    UNION ALL SELECT s."centerId", s."totalAmount", s."status"::text <> 'PAID' FROM "Settlement" s WHERE s."id" = c."settlementId"
    UNION ALL SELECT r."centerId", r."amount", false FROM "Refund" r WHERE r."id" = c."refundId"
    UNION ALL SELECT e."centerId", e."amount", e."voided" FROM "Expense" e WHERE e."id" = c."expenseId"
    UNION ALL SELECT t."centerId", t."amount", false FROM "WorkbookTeacherPayment" t WHERE t."id" = c."workbookTeacherPaymentId"
  ) m;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*) FILTER (WHERE p."side" = 'NEW') AS new_parts,
         COUNT(*) FILTER (WHERE p."side" = 'OLD') AS old_parts,
         COALESCE(SUM(p."amount") FILTER (WHERE p."side" = 'NEW'), 0) AS new_total,
         COALESCE(SUM(p."amount") FILTER (WHERE p."side" = 'OLD'), 0) AS old_total,
         COUNT(*) FILTER (WHERE p."centerId" <> c."centerId" OR m."centerId" <> c."centerId") AS foreign_parts
    INTO sides
  FROM "MethodCorrectionPart" p JOIN "CenterPaymentMethod" m ON m."id" = p."paymentMethodId"
  WHERE p."correctionId" = c."id";

  IF about."centerId" <> c."centerId" OR about.closed_to_it OR sides.foreign_parts > 0
     OR sides.new_parts = 0 OR sides.new_total <> about.total
     OR (sides.old_parts > 0 AND sides.old_total <> about.total)
     OR (c."settlementId" IS NULL AND sides.new_parts > 1)
     OR c."number" <> 1 + (
       SELECT COUNT(*) FROM "MethodCorrection" b
       WHERE b."number" < c."number"
         AND (b."paymentId" = c."paymentId" OR b."workbookSaleId" = c."workbookSaleId" OR b."settlementId" = c."settlementId"
              OR b."refundId" = c."refundId" OR b."expenseId" = c."expenseId" OR b."workbookTeacherPaymentId" = c."workbookTeacherPaymentId"))
     OR NOT EXISTS (
       SELECT p."paymentMethodId", p."amount" FROM "MethodCorrectionPart" p WHERE p."correctionId" = c."id" AND p."side" = 'NEW'
       EXCEPT
       SELECT p."paymentMethodId", p."amount" FROM "MethodCorrectionPart" p WHERE p."correctionId" = c."id" AND p."side" = 'OLD')
  THEN
    RAISE EXCEPTION 'The payment method correction % does not match its row', c."id" USING ERRCODE = 'check_violation';
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM "MethodCorrection" b
       WHERE b."number" > c."number"
         AND (b."paymentId" = c."paymentId" OR b."workbookSaleId" = c."workbookSaleId" OR b."settlementId" = c."settlementId"
              OR b."refundId" = c."refundId" OR b."expenseId" = c."expenseId" OR b."workbookTeacherPaymentId" = c."workbookTeacherPaymentId"))
     AND (
       EXISTS (
         SELECT r."paymentMethodId", r."methodLabelSnapshot", r."amount", r."position" FROM public.kayedu_corrected_row_parts(c) r
         EXCEPT
         SELECT p."paymentMethodId", p."methodLabelSnapshot", p."amount", p."position" FROM "MethodCorrectionPart" p WHERE p."correctionId" = c."id" AND p."side" = 'NEW')
       OR EXISTS (
         SELECT p."paymentMethodId", p."methodLabelSnapshot", p."amount", p."position" FROM "MethodCorrectionPart" p WHERE p."correctionId" = c."id" AND p."side" = 'NEW'
         EXCEPT
         SELECT r."paymentMethodId", r."methodLabelSnapshot", r."amount", r."position" FROM public.kayedu_corrected_row_parts(c) r))
  THEN
    RAISE EXCEPTION 'The payment method correction % was not made on its row', c."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "MethodCorrection_match"
  AFTER INSERT ON "MethodCorrection"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_match();
CREATE CONSTRAINT TRIGGER "MethodCorrectionPart_match"
  AFTER INSERT ON "MethodCorrectionPart"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_method_correction_match();

-- 7. A recorded row. Its method changes only to what its last correction says,
--    from what that correction says it was; its amounts never change.
CREATE OR REPLACE FUNCTION public.kayedu_method_changed_by_correction() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  latest text;
BEGIN
  EXECUTE format('SELECT c."id" FROM "MethodCorrection" c WHERE c.%I = $1 ORDER BY c."number" DESC LIMIT 1', TG_ARGV[0])
    INTO latest USING OLD."id";
  IF latest IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM "MethodCorrectionPart" p
       WHERE p."correctionId" = latest AND p."side" = 'NEW'
         AND p."paymentMethodId" = NEW."paymentMethodId" AND p."methodLabelSnapshot" = NEW."methodLabelSnapshot")
     OR (OLD."paymentMethodId" IS NULL) <> NOT EXISTS (
       SELECT 1 FROM "MethodCorrectionPart" p WHERE p."correctionId" = latest AND p."side" = 'OLD')
     OR (OLD."paymentMethodId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "MethodCorrectionPart" p
       WHERE p."correctionId" = latest AND p."side" = 'OLD'
         AND p."paymentMethodId" = OLD."paymentMethodId" AND p."methodLabelSnapshot" = OLD."methodLabelSnapshot"))
  THEN
    RAISE EXCEPTION 'The payment method of a recorded % changes only with its correction', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.kayedu_recorded_amount_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A recorded amount is never changed (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "Payment_method_corrected" BEFORE UPDATE ON "Payment" FOR EACH ROW
  WHEN ((OLD."paymentMethodId", OLD."methodLabelSnapshot") IS DISTINCT FROM (NEW."paymentMethodId", NEW."methodLabelSnapshot"))
  EXECUTE FUNCTION public.kayedu_method_changed_by_correction('paymentId');
CREATE TRIGGER "WorkbookSale_method_corrected" BEFORE UPDATE ON "WorkbookSale" FOR EACH ROW
  WHEN ((OLD."paymentMethodId", OLD."methodLabelSnapshot") IS DISTINCT FROM (NEW."paymentMethodId", NEW."methodLabelSnapshot"))
  EXECUTE FUNCTION public.kayedu_method_changed_by_correction('workbookSaleId');
CREATE TRIGGER "Refund_method_corrected" BEFORE UPDATE ON "Refund" FOR EACH ROW
  WHEN ((OLD."paymentMethodId", OLD."methodLabelSnapshot") IS DISTINCT FROM (NEW."paymentMethodId", NEW."methodLabelSnapshot"))
  EXECUTE FUNCTION public.kayedu_method_changed_by_correction('refundId');
CREATE TRIGGER "Expense_method_corrected" BEFORE UPDATE ON "Expense" FOR EACH ROW
  WHEN ((OLD."paymentMethodId", OLD."methodLabelSnapshot") IS DISTINCT FROM (NEW."paymentMethodId", NEW."methodLabelSnapshot"))
  EXECUTE FUNCTION public.kayedu_method_changed_by_correction('expenseId');
CREATE TRIGGER "WorkbookTeacherPayment_method_corrected" BEFORE UPDATE ON "WorkbookTeacherPayment" FOR EACH ROW
  WHEN ((OLD."paymentMethodId", OLD."methodLabelSnapshot") IS DISTINCT FROM (NEW."paymentMethodId", NEW."methodLabelSnapshot"))
  EXECUTE FUNCTION public.kayedu_method_changed_by_correction('workbookTeacherPaymentId');

CREATE TRIGGER "Payment_amount_final" BEFORE UPDATE ON "Payment" FOR EACH ROW
  WHEN ((OLD."amount", OLD."priceSnapshot", OLD."centerShareSnapshot", OLD."teacherShareSnapshot",
         OLD."discountSnapshot", OLD."discountCenterPartSnapshot", OLD."discountTeacherPartSnapshot")
        IS DISTINCT FROM
        (NEW."amount", NEW."priceSnapshot", NEW."centerShareSnapshot", NEW."teacherShareSnapshot",
         NEW."discountSnapshot", NEW."discountCenterPartSnapshot", NEW."discountTeacherPartSnapshot"))
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();
CREATE TRIGGER "WorkbookSale_amount_final" BEFORE UPDATE ON "WorkbookSale" FOR EACH ROW
  WHEN ((OLD."amount", OLD."quantity", OLD."unitPriceSnapshot", OLD."centerShareSnapshot", OLD."teacherShareSnapshot")
        IS DISTINCT FROM
        (NEW."amount", NEW."quantity", NEW."unitPriceSnapshot", NEW."centerShareSnapshot", NEW."teacherShareSnapshot"))
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();
CREATE TRIGGER "Refund_amount_final" BEFORE UPDATE ON "Refund" FOR EACH ROW
  WHEN ((OLD."amount", OLD."centerShareReversed", OLD."teacherShareReversed")
        IS DISTINCT FROM (NEW."amount", NEW."centerShareReversed", NEW."teacherShareReversed"))
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();
CREATE TRIGGER "Expense_amount_final" BEFORE UPDATE ON "Expense" FOR EACH ROW
  WHEN (OLD."amount" IS DISTINCT FROM NEW."amount")
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();
CREATE TRIGGER "WorkbookTeacherPayment_amount_final" BEFORE UPDATE ON "WorkbookTeacherPayment" FOR EACH ROW
  WHEN (OLD."amount" IS DISTINCT FROM NEW."amount")
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();
CREATE TRIGGER "SettlementClaim_amount_final" BEFORE UPDATE ON "SettlementClaim" FOR EACH ROW
  WHEN (OLD."teacherShare" IS DISTINCT FROM NEW."teacherShare")
  EXECUTE FUNCTION public.kayedu_recorded_amount_final();

-- 8. A PAID settlement is final: its row is never updated again. (Its total is
--    corrected downwards only while it is still a DRAFT or APPROVED, as before.)
--    How it was paid can be corrected: its parts are replaced whole, with a
--    correction. Without one they are written once, by the transaction that pays
--    it, and never deleted.
CREATE OR REPLACE FUNCTION public.kayedu_paid_settlement_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A paid settlement is final (%)', OLD."id" USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "Settlement_paid_final" BEFORE UPDATE ON "Settlement" FOR EACH ROW
  WHEN (OLD."status" = 'PAID')
  EXECUTE FUNCTION public.kayedu_paid_settlement_final();

CREATE OR REPLACE FUNCTION public.kayedu_settlement_parts_match() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target text := CASE WHEN TG_OP = 'DELETE' THEN OLD."settlementId" ELSE NEW."settlementId" END;
  paid "Settlement"%ROWTYPE;
  paid_now boolean;
  total bigint;
  foreign_rows bigint;
  latest text;
BEGIN
  SELECT * INTO paid FROM "Settlement" WHERE "id" = target;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(p."amount"), 0),
         COUNT(*) FILTER (WHERE p."centerId" <> paid."centerId" OR m."centerId" <> paid."centerId")
    INTO total, foreign_rows
  FROM "SettlementPart" p JOIN "CenterPaymentMethod" m ON m."id" = p."paymentMethodId"
  WHERE p."settlementId" = target;
  IF paid."status"::text <> 'PAID' OR total <> paid."totalAmount" OR foreign_rows > 0 THEN
    RAISE EXCEPTION 'The parts of settlement % do not match it', target USING ERRCODE = 'check_violation';
  END IF;

  SELECT c."id" INTO latest FROM "MethodCorrection" c WHERE c."settlementId" = target ORDER BY c."number" DESC LIMIT 1;
  IF latest IS NULL THEN
    -- A PAID row is never updated, so the transaction that wrote it is the one that paid it.
    SELECT s.xmin = pg_current_xact_id()::xid INTO paid_now FROM "Settlement" s WHERE s."id" = target;
    IF TG_OP = 'DELETE' OR NOT paid_now THEN
      RAISE EXCEPTION 'How settlement % was paid changes only with its correction', target USING ERRCODE = 'check_violation';
    END IF;
  ELSIF EXISTS (
      SELECT p."paymentMethodId", p."methodLabelSnapshot", p."amount", p."position" FROM "SettlementPart" p WHERE p."settlementId" = target
      EXCEPT
      SELECT n."paymentMethodId", n."methodLabelSnapshot", n."amount", n."position" FROM "MethodCorrectionPart" n WHERE n."correctionId" = latest AND n."side" = 'NEW')
    OR EXISTS (
      SELECT n."paymentMethodId", n."methodLabelSnapshot", n."amount", n."position" FROM "MethodCorrectionPart" n WHERE n."correctionId" = latest AND n."side" = 'NEW'
      EXCEPT
      SELECT p."paymentMethodId", p."methodLabelSnapshot", p."amount", p."position" FROM "SettlementPart" p WHERE p."settlementId" = target)
  THEN
    RAISE EXCEPTION 'The parts of settlement % are not its last correction', target USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- 9. The new permission "Correct a payment method", on at every existing branch
--    for the four staff roles that hold it by default (D-BUG1B-4). A teacher
--    never holds it, and a workspace has no matrix. No row that exists changes.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", r."role"::"Role", 'payment.method.correct', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES ('OWNER'), ('MANAGER'), ('RECEPTIONIST'), ('ACCOUNTANT')) AS r("role")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;

-- 10. Money is read-only in support mode (Y20, D-Y20): a correction joins the
--     list. The function is AA6's, unchanged but for that one action; the list
--     matches SUPPORT_READ_ONLY_MONEY_ACTIONS (lib/db/support-sessions.ts;
--     check:admin compares them).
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
       'payment.record', 'payment.void', 'payment.refund', 'payment.discount', 'payment.method.correct',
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

-- 11. Executable by nobody but their owner (CP2) — the two replaced ones said again.
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'kayedu_corrected_row_parts("MethodCorrection")',
    'kayedu_method_correction_old_side()',
    'kayedu_method_correction_part_side()',
    'kayedu_method_correction_append_only()',
    'kayedu_method_correction_match()',
    'kayedu_method_changed_by_correction()',
    'kayedu_recorded_amount_final()',
    'kayedu_paid_settlement_final()',
    'kayedu_settlement_parts_match()',
    'kayedu_audit_log_support_mode()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
