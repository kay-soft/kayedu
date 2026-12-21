-- AA12 (T36, D-AA12-1) — a note for students on a session.
--
-- 1. Session.studentNote (the text, CHECK ≤ 500 characters), studentNoteBy
--    (who wrote it last), studentNoteAt (when). All nullable: null = no note.
--    "Editable until the session starts" is the writer's rule
--    (lib/db/session-notes.ts) — a CHECK cannot read the clock.
-- 2. Session.description is unchanged: it stays the branch-internal
--    "Note for the branch" (Z9), never shown to a student or a parent, so
--    nothing written as internal becomes public.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only, no shadow
-- database; it held no DROP INDEX to remove). Additive only: no new table and
-- no trigger (so no RLS or REVOKE step); nothing is dropped. Every existing
-- row reads null, so the CHECK holds on them.

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "studentNote" TEXT,
ADD COLUMN     "studentNoteAt" TIMESTAMP(3),
ADD COLUMN     "studentNoteBy" TEXT;

-- AddCheck
ALTER TABLE "Session" ADD CONSTRAINT "Session_student_note_length_check"
  CHECK ("studentNote" IS NULL OR char_length("studentNote") <= 500);
