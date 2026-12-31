-- ADD8 (D-ADD8) — fast attendance: a name on one session, and nothing else.
-- Additive: one table, one nullable column on "SessionAttendee" and one on
-- "Payment", "Payment"."studentProfileId" may be null, and CHECKs that say who a
-- row is about: a student or a fast name, exactly one. Every row that is there has
-- a student, so no row is changed and none can break a CHECK (counted before this
-- was applied). No money column is touched.
--
-- Generated part: `prisma migrate diff --from-url <every migration before this
-- one> --to-schema-datamodel prisma/schema.prisma --script` (read-only).

-- DropForeignKey
ALTER TABLE "SessionAttendee" DROP CONSTRAINT "SessionAttendee_studentProfileId_fkey";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "fastNameId" TEXT,
ALTER COLUMN "studentProfileId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SessionAttendee" ADD COLUMN     "fastNameId" TEXT;

-- CreateTable
CREATE TABLE "SessionFastName" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "addedBy" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "renamedBy" TEXT,
    "renamedAt" TIMESTAMP(3),
    "removedBy" TEXT,
    "removedAt" TIMESTAMP(3),
    "removeReason" TEXT,

    CONSTRAINT "SessionFastName_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SessionFastName_sessionId_idx" ON "SessionFastName"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "SessionFastName_centerId_formId_position_key" ON "SessionFastName"("centerId", "formId", "position");

-- CreateIndex
CREATE INDEX "Payment_fastNameId_idx" ON "Payment"("fastNameId");

-- CreateIndex
CREATE UNIQUE INDEX "SessionAttendee_fastNameId_key" ON "SessionAttendee"("fastNameId");

-- AddForeignKey
ALTER TABLE "SessionAttendee" ADD CONSTRAINT "SessionAttendee_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionAttendee" ADD CONSTRAINT "SessionAttendee_fastNameId_fkey" FOREIGN KEY ("fastNameId") REFERENCES "SessionFastName"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionFastName" ADD CONSTRAINT "SessionFastName_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionFastName" ADD CONSTRAINT "SessionFastName_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_fastNameId_fkey" FOREIGN KEY ("fastNameId") REFERENCES "SessionFastName"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written from here on.

-- 1. Who a row is about: a student, or a fast name. Exactly one (D-ADD8-1).
ALTER TABLE "SessionAttendee" ADD CONSTRAINT "SessionAttendee_who_check"
  CHECK (num_nonnulls("studentProfileId", "fastNameId") = 1);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_who_check"
  CHECK (num_nonnulls("studentProfileId", "fastNameId") = 1);

-- 2. A fast name is Present. It is never expected, so never Late, never "not let
--    in" and never enrolled; ABSENT on it is a name that was removed, which reads
--    as a drop-in who never came (D-ADD8-3).
ALTER TABLE "SessionAttendee" ADD CONSTRAINT "SessionAttendee_fast_name_shape_check"
  CHECK (
    "fastNameId" IS NULL
    OR ("isDropIn" AND "enrollmentId" IS NULL AND "notLetIn" IS NULL AND "attendanceStatus" IN ('PRESENT', 'ABSENT'))
  );

-- 3. The name: one line, 2 to 80 characters. Who and when go together, and a reason
--    belongs to a removed name.
ALTER TABLE "SessionFastName" ADD CONSTRAINT "SessionFastName_name_check"
  CHECK (char_length("name") BETWEEN 2 AND 80 AND "name" !~ '[\n\r\t]' AND "name" = btrim("name"));
ALTER TABLE "SessionFastName" ADD CONSTRAINT "SessionFastName_shape_check"
  CHECK (
    "position" BETWEEN 0 AND 99
    AND ("renamedBy" IS NULL) = ("renamedAt" IS NULL)
    AND ("removedBy" IS NULL) = ("removedAt" IS NULL)
    AND ("removeReason" IS NULL OR "removedAt" IS NOT NULL)
  );

-- 4. Row-level security, as every table (the app reads as the owner; anon and
--    authenticated read nothing).
ALTER TABLE "SessionFastName" ENABLE ROW LEVEL SECURITY;
