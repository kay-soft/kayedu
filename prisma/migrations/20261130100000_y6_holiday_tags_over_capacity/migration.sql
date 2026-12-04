-- Y6 (D-Y06): holidays cancel and tag their day's sessions; new classes take
-- single-session bookings Instantly by default; a class may accept more
-- students than its room set holds. Additive only.

-- AlterTable
ALTER TABLE "ClassGroup" ADD COLUMN     "maxStudents" INTEGER,
ADD COLUMN     "overCapacityEnabled" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "sessionBookingMode" SET DEFAULT 'INSTANT';

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "holidayId" TEXT;

-- CreateIndex
CREATE INDEX "Session_holidayId_idx" ON "Session"("holidayId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "Holiday"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: the over-capacity maximum is null, 0 (no limit) or at least 1.
ALTER TABLE "ClassGroup" ADD CONSTRAINT "ClassGroup_maxStudents_check"
  CHECK ("maxStudents" IS NULL OR "maxStudents" >= 0);
