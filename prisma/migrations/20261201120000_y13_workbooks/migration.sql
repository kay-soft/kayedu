-- Y13 (D-Y13) — workbooks: a teacher's workbooks the branch keeps, sells and
-- pays the teacher for. Additive only: two enums, four tenant tables (each
-- centerId-scoped, RLS on), their CHECKs (positive quantities, non-negative
-- amounts, shares sum to the amount, a void wholly set or wholly absent), and
-- the baseline grants for the four new actions on every existing BRANCH.
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- CreateEnum
CREATE TYPE "WorkbookStockKind" AS ENUM ('RECEIVED', 'RETURNED', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "WorkbookTeacherPaymentKind" AS ENUM ('ADVANCE', 'PAYOUT');

-- CreateTable
CREATE TABLE "Workbook" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "classGroupId" TEXT,
    "title" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "centerShareType" "ShareType" NOT NULL DEFAULT 'PERCENTAGE',
    "centerShareValue" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workbook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkbookStockMovement" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "workbookId" TEXT NOT NULL,
    "kind" "WorkbookStockKind" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "note" TEXT,
    "recordedBy" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkbookStockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkbookSale" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "workbookId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceSnapshot" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "centerShareSnapshot" INTEGER NOT NULL,
    "teacherShareSnapshot" INTEGER NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "methodLabelSnapshot" TEXT NOT NULL,
    "studentProfileId" TEXT,
    "buyerName" TEXT,
    "sessionId" TEXT,
    "sessionAttendeeId" TEXT,
    "recordedBy" TEXT NOT NULL,
    "soldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "voidReason" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkbookSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkbookTeacherPayment" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "workbookId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "kind" "WorkbookTeacherPaymentKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT,
    "paidBy" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkbookTeacherPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Workbook_centerId_idx" ON "Workbook"("centerId");

-- CreateIndex
CREATE INDEX "Workbook_centerId_teacherId_idx" ON "Workbook"("centerId", "teacherId");

-- CreateIndex
CREATE INDEX "WorkbookStockMovement_centerId_idx" ON "WorkbookStockMovement"("centerId");

-- CreateIndex
CREATE INDEX "WorkbookStockMovement_workbookId_idx" ON "WorkbookStockMovement"("workbookId");

-- CreateIndex
CREATE INDEX "WorkbookSale_centerId_idx" ON "WorkbookSale"("centerId");

-- CreateIndex
CREATE INDEX "WorkbookSale_workbookId_idx" ON "WorkbookSale"("workbookId");

-- CreateIndex
CREATE INDEX "WorkbookSale_centerId_soldAt_idx" ON "WorkbookSale"("centerId", "soldAt");

-- CreateIndex
CREATE INDEX "WorkbookSale_centerId_teacherId_idx" ON "WorkbookSale"("centerId", "teacherId");

-- CreateIndex
CREATE INDEX "WorkbookTeacherPayment_centerId_idx" ON "WorkbookTeacherPayment"("centerId");

-- CreateIndex
CREATE INDEX "WorkbookTeacherPayment_workbookId_idx" ON "WorkbookTeacherPayment"("workbookId");

-- CreateIndex
CREATE INDEX "WorkbookTeacherPayment_centerId_teacherId_idx" ON "WorkbookTeacherPayment"("centerId", "teacherId");

-- AddForeignKey
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookStockMovement" ADD CONSTRAINT "WorkbookStockMovement_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookStockMovement" ADD CONSTRAINT "WorkbookStockMovement_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "Workbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "Workbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "CenterPaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_sessionAttendeeId_fkey" FOREIGN KEY ("sessionAttendeeId") REFERENCES "SessionAttendee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookTeacherPayment" ADD CONSTRAINT "WorkbookTeacherPayment_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkbookTeacherPayment" ADD CONSTRAINT "WorkbookTeacherPayment_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "Workbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ── Hand-written (Y13, D-Y13) ─────────────────────────────────────────────

-- 1. Every table in `public` has RLS on with zero policies (docs/02 §12,
--    `check:rls`); a new table enables it in its own migration.
ALTER TABLE "Workbook" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkbookStockMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkbookSale" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkbookTeacherPayment" ENABLE ROW LEVEL SECURITY;

-- 2. Workbook: a non-negative price, and a cut that is valid for it — the
--    same rule as lib/money.ts `centerCutError` (a percent 0–100; a FIXED cut
--    per copy from 0 up to the price).
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_price_non_negative"
  CHECK ("price" >= 0);

ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_cut_valid"
  CHECK (
    "centerShareValue" >= 0
    AND ("centerShareType" <> 'PERCENTAGE' OR "centerShareValue" <= 100)
    AND ("centerShareType" <> 'FIXED' OR "centerShareValue" <= "price")
  );

-- 3. Stock movements: a positive quantity; an adjustment says why.
ALTER TABLE "WorkbookStockMovement" ADD CONSTRAINT "WorkbookStockMovement_quantity_positive"
  CHECK ("quantity" > 0);

ALTER TABLE "WorkbookStockMovement" ADD CONSTRAINT "WorkbookStockMovement_adjustment_reason"
  CHECK ("kind" <> 'ADJUSTMENT' OR ("note" IS NOT NULL AND length(btrim("note")) > 0));

-- 4. Sales: the money reconciles from the row's own frozen columns.
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_quantity_positive"
  CHECK ("quantity" > 0);

ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_amounts_non_negative"
  CHECK ("unitPriceSnapshot" >= 0 AND "amount" >= 0
    AND "centerShareSnapshot" >= 0 AND "teacherShareSnapshot" >= 0);

ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_amount_is_price_times_quantity"
  CHECK ("amount"::bigint = "unitPriceSnapshot"::bigint * "quantity"::bigint);

ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_shares_sum_to_amount"
  CHECK ("centerShareSnapshot" + "teacherShareSnapshot" = "amount");

--    A void is wholly set or wholly absent: who, when and why.
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_void_shape"
  CHECK (
    ("voided" = false AND "voidReason" IS NULL AND "voidedAt" IS NULL AND "voidedBy" IS NULL)
    OR ("voided" = true AND "voidReason" IS NOT NULL AND "voidedAt" IS NOT NULL AND "voidedBy" IS NOT NULL)
  );

--    One buyer at most: a student of the branch, or a walk-in's typed name
--    (a walk-in may give none).
ALTER TABLE "WorkbookSale" ADD CONSTRAINT "WorkbookSale_one_buyer"
  CHECK (NOT ("studentProfileId" IS NOT NULL AND "buyerName" IS NOT NULL));

-- 5. Teacher payments: a positive amount.
ALTER TABLE "WorkbookTeacherPayment" ADD CONSTRAINT "WorkbookTeacherPayment_amount_positive"
  CHECK ("amount" > 0);

-- 6. The baseline grants for the four new actions (D-Y13 item 2), on every
--    existing BRANCH — the rows `provisionCenterBaseline` writes for a new
--    one (DEFAULT_ROLE_GRANTS). A PERSONAL workspace gets no baseline
--    (CLAUDE.md rule 13). ACCOUNTANT `workbook.manage` is grantable but off
--    by default: no row (deny by default). ON CONFLICT keeps a centre's own
--    explicit row, so a re-run changes nothing.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", g."role"::"Role", g."action", true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES
  ('OWNER', 'workbook.view'), ('MANAGER', 'workbook.view'), ('RECEPTIONIST', 'workbook.view'), ('ACCOUNTANT', 'workbook.view'),
  ('OWNER', 'workbook.manage'), ('MANAGER', 'workbook.manage'),
  ('OWNER', 'workbook.sell'), ('MANAGER', 'workbook.sell'), ('RECEPTIONIST', 'workbook.sell'),
  ('TEACHER', 'workbook.own.view')
) AS g("role", "action")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
