-- GO3 (D-GO3) — one account, many centers, joined by the student's own phone.
-- Additive: two tables, two nullable columns with no default (no row is
-- rewritten), one enum, three enum values. The code already deployed reads and
-- writes none of it and keeps working; it does not know the three new notice
-- kinds, which only this code writes.
--
-- Generated part: `prisma migrate diff --from-url <DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove). Nothing here uses the new enum values.

-- CreateEnum
CREATE TYPE "PhoneAnswerKind" AS ENUM ('NOT_ME', 'UNLINKED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'PHONE_RECORD_FOUND';
ALTER TYPE "NotificationKind" ADD VALUE 'RECORD_UNLINKED';
ALTER TYPE "NotificationKind" ADD VALUE 'STUDENT_NEW_NUMBER';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "alsoStudiesAt" TIMESTAMP(3),
ADD COLUMN     "phoneShareAskAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PhoneAnswer" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "studentProfileId" TEXT,
    "membershipId" TEXT,
    "kind" "PhoneAnswerKind" NOT NULL,
    "phone" TEXT NOT NULL,
    "phoneWrittenAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "PhoneAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentNewNumber" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentNewNumber_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PhoneAnswer_userId_answeredAt_idx" ON "PhoneAnswer"("userId", "answeredAt");

-- CreateIndex
CREATE INDEX "PhoneAnswer_centerId_idx" ON "PhoneAnswer"("centerId");

-- CreateIndex
CREATE INDEX "PhoneAnswer_studentProfileId_idx" ON "PhoneAnswer"("studentProfileId");

-- CreateIndex
CREATE INDEX "PhoneAnswer_membershipId_idx" ON "PhoneAnswer"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentNewNumber_studentProfileId_key" ON "StudentNewNumber"("studentProfileId");

-- CreateIndex
CREATE INDEX "StudentNewNumber_centerId_idx" ON "StudentNewNumber"("centerId");

-- AddForeignKey
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNewNumber" ADD CONSTRAINT "StudentNewNumber_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNewNumber" ADD CONSTRAINT "StudentNewNumber_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "PhoneAnswer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudentNewNumber" ENABLE ROW LEVEL SECURITY;

-- 2. The new rows' own sense: an answer is about exactly one record, and only
--    the person's own "Not me" can be taken back.
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_one_record_check"
  CHECK (("studentProfileId" IS NULL) <> ("membershipId" IS NULL));
ALTER TABLE "PhoneAnswer" ADD CONSTRAINT "PhoneAnswer_undone_check"
  CHECK ("undoneAt" IS NULL OR ("kind" = 'NOT_ME' AND "undoneAt" >= "answeredAt"));
