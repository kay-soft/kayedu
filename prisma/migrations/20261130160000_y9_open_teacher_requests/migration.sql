-- Y9 (D-Y09): open teacher requests.
-- CenterSettings.openToTeacherRequests ("Any teacher can send class and session
-- requests", on by default: every existing branch opens) and TeacherRequestBlock
-- (a teacher a branch declined for good). Additive only; no backfill needed —
-- the column default is the decided value for every existing row.

-- AlterTable
ALTER TABLE "CenterSettings" ADD COLUMN     "openToTeacherRequests" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "TeacherRequestBlock" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherRequestBlock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeacherRequestBlock_centerId_idx" ON "TeacherRequestBlock"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherRequestBlock_centerId_userId_key" ON "TeacherRequestBlock"("centerId", "userId");

-- AddForeignKey
ALTER TABLE "TeacherRequestBlock" ADD CONSTRAINT "TeacherRequestBlock_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

