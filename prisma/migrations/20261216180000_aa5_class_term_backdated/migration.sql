-- AA5 (T13, T53) — a class remembers the term it was created from, and a
-- session staff add after its own date is marked with when it was added.
-- Additive: two nullable columns, one index, one foreign key, one CHECK that
-- no existing row can break (the column is new), and the backfill below.
-- "ClassGroup" and "Session" already have their RLS lockdown.

-- AlterTable
ALTER TABLE "ClassGroup" ADD COLUMN     "termId" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "backdatedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ClassGroup_termId_idx" ON "ClassGroup"("termId");

-- AddForeignKey — a deleted term leaves its classes exactly as they are.
ALTER TABLE "ClassGroup" ADD CONSTRAINT "ClassGroup_termId_fkey" FOREIGN KEY ("termId") REFERENCES "CenterTerm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only a session made by hand is ever added after its date: the class-sessions
-- engine never creates one in the past. Hand-written (Prisma has no CHECK).
ALTER TABLE "Session" ADD CONSTRAINT "Session_backdated_manual" CHECK ("backdatedAt" IS NULL OR "isManual");

-- Backfill: a class whose two dates are exactly an ACTIVE term's, at the same
-- branch, came from that term. Two such terms: the older one. Dates untouched.
UPDATE "ClassGroup" cg
SET "termId" = matched."termId"
FROM (
  SELECT DISTINCT ON (c."id") c."id" AS "classGroupId", t."id" AS "termId"
  FROM "ClassGroup" c
  JOIN "CenterTerm" t
    ON t."centerId" = c."centerId"
   AND t."active"
   AND t."startDate" = c."startDate"
   AND t."endDate" = c."endDate"
  ORDER BY c."id", t."createdAt", t."id"
) matched
WHERE cg."id" = matched."classGroupId";
