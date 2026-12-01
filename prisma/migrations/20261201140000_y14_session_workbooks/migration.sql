-- Y14 (D-Y14) — a workbook bought in the same step as checking in. Additive
-- only: one tenant table, `SessionWorkbook` (a workbook attached to one
-- session beyond its class's own), RLS on, and a trigger that keeps a link's
-- session and workbook on the link's own branch. No money column: a sale made
-- at check-in is an ordinary `WorkbookSale` (Y13) with its `sessionId` and
-- `sessionAttendeeId` set.
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- CreateTable
CREATE TABLE "SessionWorkbook" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "workbookId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionWorkbook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SessionWorkbook_centerId_idx" ON "SessionWorkbook"("centerId");

-- CreateIndex
CREATE INDEX "SessionWorkbook_workbookId_idx" ON "SessionWorkbook"("workbookId");

-- CreateIndex
CREATE UNIQUE INDEX "SessionWorkbook_sessionId_workbookId_key" ON "SessionWorkbook"("sessionId", "workbookId");

-- AddForeignKey
ALTER TABLE "SessionWorkbook" ADD CONSTRAINT "SessionWorkbook_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionWorkbook" ADD CONSTRAINT "SessionWorkbook_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionWorkbook" ADD CONSTRAINT "SessionWorkbook_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "Workbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;




-- ── Hand-written (Y14, D-Y14) ─────────────────────────────────────────────

-- 1. Every table in `public` has RLS on with zero policies (docs/02 §12,
--    `check:rls`); a new table enables it in its own migration.
ALTER TABLE "SessionWorkbook" ENABLE ROW LEVEL SECURITY;

-- 2. Tenant isolation in the database too (CLAUDE.md rule 1): a link's
--    session and workbook are both on the link's own branch. The writer
--    (lib/db/session-workbooks.ts) checks this first; the trigger refuses a
--    row that would slip past it.
CREATE OR REPLACE FUNCTION "SessionWorkbook_same_center"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Session" s WHERE s."id" = NEW."sessionId" AND s."centerId" = NEW."centerId")
     OR NOT EXISTS (SELECT 1 FROM "Workbook" w WHERE w."id" = NEW."workbookId" AND w."centerId" = NEW."centerId") THEN
    RAISE EXCEPTION 'SessionWorkbook: the session and the workbook must belong to the link''s centre'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SessionWorkbook_same_center"
  BEFORE INSERT OR UPDATE ON "SessionWorkbook"
  FOR EACH ROW EXECUTE FUNCTION "SessionWorkbook_same_center"();
