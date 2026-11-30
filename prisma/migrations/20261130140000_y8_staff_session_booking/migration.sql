-- Y8 (D-Y08): staff book one session for a student from the session page
-- ("This session only" on a future session). The booking is CONFIRMED at once
-- and names the staff member who made it; every online booking keeps null.
-- Additive only: no backfill (no existing booking was made by staff).

-- AlterTable
ALTER TABLE "SessionBooking" ADD COLUMN     "createdByStaffId" TEXT;
