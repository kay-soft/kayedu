-- Y10 (D-Y10): teacher schedule requests and withdrawing a request.
-- Additive only: three ChangeRequestType values and one ChangeRequestStatus
-- value. No backfill — existing rows keep their type and status.
-- Generated with the read-only `prisma migrate diff --from-url … --script`;
-- it held no DROP INDEX of a hand-written partial index.

-- AlterEnum
ALTER TYPE "ChangeRequestStatus" ADD VALUE 'CANCELLED';

-- AlterEnum
ALTER TYPE "ChangeRequestType" ADD VALUE 'RESCHEDULE_SESSION';
ALTER TYPE "ChangeRequestType" ADD VALUE 'CANCEL_SESSION';
ALTER TYPE "ChangeRequestType" ADD VALUE 'END_CLASS';
