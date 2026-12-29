-- D-SUB: KayEdu's prices can be changed from the admin dashboard, and a center
-- may pay one price for a whole period (six months at once). Additive: one new
-- table and one new nullable column; no row changes.

-- 1. A price the platform admin changed. No row = the default in lib/plans.ts.
CREATE TABLE "PlanPrice" (
    "key" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanPrice_pkey" PRIMARY KEY ("key")
);

ALTER TABLE "PlanPrice" ADD CONSTRAINT "PlanPrice_price_check" CHECK ("price" BETWEEN 1 AND 10000000);

-- RLS from birth, no policy: the Data API reads and writes nothing here.
ALTER TABLE "PlanPrice" ENABLE ROW LEVEL SECURITY;

-- 2. What a center pays for one whole billing period, when that is not the
--    monthly price times the months. Never on a monthly plan.
ALTER TABLE "OrganizationBilling" ADD COLUMN "periodPrice" INTEGER;
ALTER TABLE "OrganizationBilling" ADD CONSTRAINT "OrganizationBilling_period_price_check"
  CHECK ("periodPrice" IS NULL OR ("periodPrice" BETWEEN 1 AND 100000000 AND "cycle" <> 'MONTHLY'));
