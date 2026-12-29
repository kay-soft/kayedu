-- D-SUB-7, D-SUB-8, D-SUB-11. Adds only: a receipt number on every payment, the
-- proof and notes KayEdu keeps with one, a center's free trial, one private bucket.

-- ── A receipt number (D-SUB-7) ─────────────────────────────────────────────
-- Payments already recorded are numbered by the column's own default.
ALTER TABLE "PlatformPayment" ADD COLUMN "receiptNo" SERIAL NOT NULL;
CREATE UNIQUE INDEX "PlatformPayment_receiptNo_key" ON "PlatformPayment"("receiptNo");

-- The trigger of Y21, unchanged but for the new column: a void never renumbers.
CREATE OR REPLACE FUNCTION public.kayedu_platform_payment_void_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('kayedu.audit_maintenance', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'PlatformPayment is append-only: DELETE refused (void it instead)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."voidedAt" IS NULL
     AND NEW."voidedAt" IS NOT NULL
     AND NEW."id" IS NOT DISTINCT FROM OLD."id"
     AND NEW."receiptNo" IS NOT DISTINCT FROM OLD."receiptNo"
     AND NEW."organizationId" IS NOT DISTINCT FROM OLD."organizationId"
     AND NEW."teacherUserId" IS NOT DISTINCT FROM OLD."teacherUserId"
     AND NEW."amount" IS NOT DISTINCT FROM OLD."amount"
     AND NEW."periodFrom" IS NOT DISTINCT FROM OLD."periodFrom"
     AND NEW."periodTo" IS NOT DISTINCT FROM OLD."periodTo"
     AND NEW."method" IS NOT DISTINCT FROM OLD."method"
     AND NEW."reference" IS NOT DISTINCT FROM OLD."reference"
     AND NEW."paidAt" IS NOT DISTINCT FROM OLD."paidAt"
     AND NEW."recordedById" IS NOT DISTINCT FROM OLD."recordedById"
     AND NEW."createdAt" IS NOT DISTINCT FROM OLD."createdAt"
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'PlatformPayment is append-only: only a void may change it, once' USING ERRCODE = 'insufficient_privilege';
END $$;

-- ── Proof and notes kept with a payment (D-SUB-8) ──────────────────────────
CREATE TABLE "PlatformPaymentProof" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "imageKey" TEXT,
    "note" TEXT,
    "addedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformPaymentProof_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformPaymentProof_paymentId_idx" ON "PlatformPaymentProof"("paymentId");
ALTER TABLE "PlatformPaymentProof" ADD CONSTRAINT "PlatformPaymentProof_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PlatformPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlatformPaymentProof" ADD CONSTRAINT "PlatformPaymentProof_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A picture, a note, or both.
ALTER TABLE "PlatformPaymentProof" ADD CONSTRAINT "PlatformPaymentProof_content_check"
  CHECK (("imageKey" IS NOT NULL OR "note" IS NOT NULL) AND ("note" IS NULL OR char_length(btrim("note")) BETWEEN 1 AND 500));
ALTER TABLE "PlatformPaymentProof" ENABLE ROW LEVEL SECURITY;

-- ── A center's free trial (D-SUB-11) ───────────────────────────────────────
-- The trial runs from this day to the day before `startDate`, the first paid day.
ALTER TABLE "OrganizationBilling" ADD COLUMN "trialFrom" DATE;
ALTER TABLE "OrganizationBilling" ADD CONSTRAINT "OrganizationBilling_trial_check"
  CHECK ("trialFrom" IS NULL OR "trialFrom" < "startDate");

-- ── The fallback file store's private bucket (the AA7 pattern) ─────────────
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    BEGIN
      INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      VALUES ('payment-proofs', 'payment-proofs', false, 1048576, ARRAY['image/png', 'image/jpeg', 'image/webp'])
      ON CONFLICT (id) DO UPDATE
        SET public = false,
            file_size_limit = EXCLUDED.file_size_limit,
            allowed_mime_types = EXCLUDED.allowed_mime_types;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'SUB: storage.buckets left unchanged — create a private "payment-proofs" bucket by hand';
    END;
  END IF;
END $$;
