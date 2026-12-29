-- BUG7 (D-BUG7-1, D-BUG7-4): what an exam session carries, and the one online
-- exam that may be attached to it. Additive: no row changes, nothing is dropped
-- but one CHECK, put back wider in the same statement.

-- 1. An EXAM session has the fields a REVISION has: always a booking mode, and
--    its own seat limit. A REGULAR session still has none of them.
ALTER TABLE "Session"
  DROP CONSTRAINT "Session_revision_fields_check",
  ADD CONSTRAINT "Session_revision_fields_check" CHECK (
    ("kind" IN ('REVISION', 'EXAM') AND "bookingMode" IS NOT NULL)
    OR ("kind" = 'REGULAR' AND "bookingMode" IS NULL AND "seatLimit" IS NULL AND "maxBookingSeats" IS NULL)
  );

-- 2. The exam attached to an exam session. Cascade like "sessionId", which it
--    always equals: a session is never deleted while an exam is on it (the app
--    refuses), only with its whole branch.
ALTER TABLE "Assessment" ADD COLUMN "examSessionId" TEXT;

-- One online exam per exam session.
CREATE UNIQUE INDEX "Assessment_examSessionId_key" ON "Assessment"("examSessionId");

ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_examSessionId_fkey" FOREIGN KEY ("examSessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. A one-time exam session has no class, so neither has its online exam.
ALTER TABLE "Assessment" ALTER COLUMN "classGroupId" DROP NOT NULL;

-- Every assessment still has a class, or the exam session it is attached to.
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_place_check"
  CHECK ("classGroupId" IS NOT NULL OR "examSessionId" IS NOT NULL);

-- Only an exam is attached, and to the very session it is linked to. The IS NOT
-- NULL matters: a comparison with NULL would let the CHECK pass.
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_exam_session_check"
  CHECK (
    "examSessionId" IS NULL
    OR ("type" = 'EXAM' AND "sessionId" IS NOT NULL AND "examSessionId" = "sessionId")
  );
