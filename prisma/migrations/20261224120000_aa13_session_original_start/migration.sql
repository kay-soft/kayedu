-- AA13 (D-AA13-6) — the start a session was scheduled at, for the two-hour rule.
--
-- `changeSessionHours` writes it on a session's first change of hours and
-- never again; the rule compares every later start with it, so steps cannot
-- walk a session more than two hours. It is a column of its own because AA6's
-- "originalStartTime" is the class's weekly slot: null on a manual or one-time
-- session, cleared when the hours come back, and read by the class engine.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only, no shadow
-- database; it held no DROP INDEX to remove). One nullable column: no new
-- table and no trigger (so no RLS or REVOKE step), nothing dropped, no backfill.

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "scheduledStartTime" TEXT;
