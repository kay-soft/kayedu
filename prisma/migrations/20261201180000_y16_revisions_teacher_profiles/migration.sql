-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('REGULAR', 'REVISION');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "bookingMode" "SessionBookingMode",
ADD COLUMN     "kind" "SessionKind" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "maxBookingSeats" INTEGER,
ADD COLUMN     "seatLimit" INTEGER;

-- CreateTable
CREATE TABLE "TeacherPublicProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bio" TEXT,
    "photoMembershipId" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherPublicProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherPublicProfile_userId_key" ON "TeacherPublicProfile"("userId");

-- CreateIndex
CREATE INDEX "TeacherPublicProfile_photoMembershipId_idx" ON "TeacherPublicProfile"("photoMembershipId");

-- CreateIndex
CREATE INDEX "Session_centerId_kind_date_idx" ON "Session"("centerId", "kind", "date");

-- AddForeignKey
ALTER TABLE "TeacherPublicProfile" ADD CONSTRAINT "TeacherPublicProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherPublicProfile" ADD CONSTRAINT "TeacherPublicProfile_photoMembershipId_fkey" FOREIGN KEY ("photoMembershipId") REFERENCES "Membership"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- ── Hand-written (Y16, D-Y16) ─────────────────────────────────────────────

-- 1. Every table in `public` has RLS on with zero policies (docs/02 §12,
--    `check:rls`); a new table enables it in its own migration.
ALTER TABLE "TeacherPublicProfile" ENABLE ROW LEVEL SECURITY;

-- 2. A revision's booking settings: only a REVISION carries them, and a
--    revision always has a booking mode (Off / Instant / Needs approval).
--    Every existing row is REGULAR with all three null, so nothing to backfill.
ALTER TABLE "Session" ADD CONSTRAINT "Session_revision_fields_check" CHECK (
  ("kind" = 'REVISION' AND "bookingMode" IS NOT NULL)
  OR ("kind" = 'REGULAR' AND "bookingMode" IS NULL AND "seatLimit" IS NULL AND "maxBookingSeats" IS NULL)
);

-- 3. A seat limit and a booking cap are at least 1 when set (null = none).
ALTER TABLE "Session" ADD CONSTRAINT "Session_seatLimit_check"
  CHECK ("seatLimit" IS NULL OR ("seatLimit" >= 1 AND "seatLimit" <= 10000));
ALTER TABLE "Session" ADD CONSTRAINT "Session_maxBookingSeats_check"
  CHECK ("maxBookingSeats" IS NULL OR ("maxBookingSeats" >= 1 AND "maxBookingSeats" <= 10000));

-- 4. A public bio is 1–300 characters after trimming, or null.
ALTER TABLE "TeacherPublicProfile" ADD CONSTRAINT "TeacherPublicProfile_bio_length"
  CHECK ("bio" IS NULL OR (char_length(btrim("bio")) BETWEEN 1 AND 300));
