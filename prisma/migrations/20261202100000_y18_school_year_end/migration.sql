-- Y18 (D-Y18) — the school year's end, asked once a year.
-- Additive: one enum, one enum value, two nullable columns, one table, and
-- three hand-written CHECKs (one of them the notification payload CHECK,
-- widened by one key for the new kind). Nothing is dropped or renamed.

-- CreateEnum
CREATE TYPE "YearDecision" AS ENUM ('MOVED', 'STAYED', 'CHANGED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'GRADE_YEAR_END';

-- AlterTable
ALTER TABLE "CatalogEducationSystem" ADD COLUMN     "yearEndDay" INTEGER,
ADD COLUMN     "yearEndMonth" INTEGER;

-- CreateTable
CREATE TABLE "StudentYearDecision" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "systemId" TEXT NOT NULL,
    "yearKey" INTEGER NOT NULL,
    "decision" "YearDecision" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentYearDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentYearDecision_systemId_idx" ON "StudentYearDecision"("systemId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentYearDecision_userId_systemId_yearKey_key" ON "StudentYearDecision"("userId", "systemId", "yearKey");

-- AddForeignKey
ALTER TABLE "StudentYearDecision" ADD CONSTRAINT "StudentYearDecision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentYearDecision" ADD CONSTRAINT "StudentYearDecision_systemId_fkey" FOREIGN KEY ("systemId") REFERENCES "CatalogEducationSystem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written: a year end is both parts or neither, and a real day of the
-- year (29 February is allowed; lib/school-year.ts reads it as the 28th in a
-- year that has no 29th).
ALTER TABLE "CatalogEducationSystem" ADD CONSTRAINT "CatalogEducationSystem_year_end_check"
  CHECK (
    ("yearEndMonth" IS NULL AND "yearEndDay" IS NULL)
    OR (
      "yearEndMonth" BETWEEN 1 AND 12
      AND "yearEndDay" >= 1
      AND "yearEndDay" <= CASE "yearEndMonth"
        WHEN 2 THEN 29
        WHEN 4 THEN 30
        WHEN 6 THEN 30
        WHEN 9 THEN 30
        WHEN 11 THEN 30
        ELSE 31
      END
    )
  );

-- Hand-written: a year key is a four-digit calendar year.
ALTER TABLE "StudentYearDecision" ADD CONSTRAINT "StudentYearDecision_yearKey_check"
  CHECK ("yearKey" BETWEEN 2000 AND 9999);

-- Hand-written: the notification payload stays ids only (D-20, W1), with Y2's
-- one closed-list key (`access`, ACCESS_CHANGED only) and now Y18's one more:
-- `yearKey`, a four-digit year, GRADE_YEAR_END only. The kind is compared as
-- text so this statement does not use the enum value added above in the same
-- transaction.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey',
      '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))'
    )
    AND (
      ("payload" -> 'access') IS NULL
      OR (
        "kind"::text = 'ACCESS_CHANGED'
        AND ("payload" ->> 'access') IN ('OWNER', 'MANAGER', 'RECEPTIONIST', 'ACCOUNTANT', 'TEACHER', 'removed')
      )
    )
    AND (
      ("payload" -> 'yearKey') IS NULL
      OR (
        "kind"::text = 'GRADE_YEAR_END'
        AND jsonb_typeof("payload" -> 'yearKey') = 'string'
        AND ("payload" ->> 'yearKey') ~ '^[0-9]{4}$'
      )
    )
  );
