-- BUG1 (D-BUG1) — how money that goes out was paid.
-- Additive: one table, and two nullable columns with no default on three
-- tables (no row is rewritten). No backfill: a row from before has no method
-- and reads "Not recorded" (D-BUG1-1). The code already deployed reads and
-- writes none of it and keeps working; what it goes on recording is "Not
-- recorded" too.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; it held no DROP INDEX to remove).

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "methodLabelSnapshot" TEXT,
ADD COLUMN     "paymentMethodId" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "methodLabelSnapshot" TEXT,
ADD COLUMN     "paymentMethodId" TEXT;

-- AlterTable
ALTER TABLE "WorkbookTeacherPayment" ADD COLUMN     "methodLabelSnapshot" TEXT,
ADD COLUMN     "paymentMethodId" TEXT;

-- CreateTable
CREATE TABLE "SettlementPart" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "methodLabelSnapshot" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettlementPart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SettlementPart_centerId_idx" ON "SettlementPart"("centerId");

-- CreateIndex
CREATE INDEX "SettlementPart_paymentMethodId_idx" ON "SettlementPart"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "SettlementPart_settlementId_paymentMethodId_key" ON "SettlementPart"("settlementId", "paymentMethodId");

-- CreateIndex
CREATE INDEX "Expense_paymentMethodId_idx" ON "Expense"("paymentMethodId");

-- CreateIndex
CREATE INDEX "Refund_paymentMethodId_idx" ON "Refund"("paymentMethodId");

-- CreateIndex
CREATE INDEX "WorkbookTeacherPayment_paymentMethodId_idx" ON "WorkbookTeacherPayment"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementPart" ADD CONSTRAINT "SettlementPart_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementPart" ADD CONSTRAINT "SettlementPart_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementPart" ADD CONSTRAINT "SettlementPart_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookTeacherPayment" ADD CONSTRAINT "WorkbookTeacherPayment_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "SettlementPart" ENABLE ROW LEVEL SECURITY;

-- 2. A method and its frozen name come together, or neither ("Not recorded").
--    Every existing row has neither, so all three hold on the data there is.
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_method_shape"
  CHECK (("paymentMethodId" IS NULL) = ("methodLabelSnapshot" IS NULL));
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_method_shape"
  CHECK (("paymentMethodId" IS NULL) = ("methodLabelSnapshot" IS NULL));
ALTER TABLE "WorkbookTeacherPayment" ADD CONSTRAINT "WorkbookTeacherPayment_method_shape"
  CHECK (("paymentMethodId" IS NULL) = ("methodLabelSnapshot" IS NULL));

ALTER TABLE "SettlementPart" ADD CONSTRAINT "SettlementPart_amount_positive"
  CHECK ("amount" > 0 AND "position" >= 0);

-- 3. A settlement's parts, checked when the transaction commits (all of them
--    are written by then): it is PAID, they add up to its total to the piastre,
--    and it, its parts and their methods are one branch's. The app refuses
--    first; this is the second guard. A settlement deleted with its branch has
--    nothing left to check.
CREATE OR REPLACE FUNCTION public.kayedu_settlement_parts_match() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target text := CASE WHEN TG_OP = 'DELETE' THEN OLD."settlementId" ELSE NEW."settlementId" END;
  paid "Settlement"%ROWTYPE;
  total bigint;
  foreign_rows bigint;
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
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "SettlementPart_match"
  AFTER INSERT OR DELETE ON "SettlementPart"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_settlement_parts_match();

-- 4. A part is never changed after (a PAID settlement is final).
CREATE OR REPLACE FUNCTION public.kayedu_settlement_part_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'How a settlement was paid is never changed' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER "SettlementPart_final"
  BEFORE UPDATE ON "SettlementPart"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_settlement_part_final();

-- Executable by nobody but their owner (CP2).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['kayedu_settlement_parts_match()', 'kayedu_settlement_part_final()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
