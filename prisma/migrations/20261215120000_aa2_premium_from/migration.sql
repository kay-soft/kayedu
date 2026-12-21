-- AA2 (T57, D-AA2): premium gets a start date. The first covered day as an
-- inclusive instant (that day's Africa/Cairo midnight); null = already started,
-- which is what every existing row means. Additive only: one nullable column,
-- no backfill. "User" already has its RLS lockdown.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "premiumFrom" TIMESTAMP(3);
