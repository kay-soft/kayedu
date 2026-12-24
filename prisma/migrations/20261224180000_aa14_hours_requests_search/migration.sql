-- AA14 (D-AA14) — branch opening hours, requests the teacher confirms, search
-- on real names, and the "Change hours" right. Additive: two tables, columns
-- with defaults, enum values, the Notification payload CHECK re-stated with
-- four more kinds, one trigger, and permission rows for the new action.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove). The new enum values are compared as text below, so
-- nothing here uses a value in the transaction that added it — one migration.

-- AlterEnum (U4)
ALTER TYPE "ChangeRequestStatus" ADD VALUE 'AWAITING_TEACHER';
ALTER TYPE "ChangeRequestStatus" ADD VALUE 'EXPIRED';

-- AlterEnum (U4)
ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_CHANGES_PROPOSED';
ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_NEEDS_REVIEW';
ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_TEACHER_DECLINED';
ALTER TYPE "NotificationKind" ADD VALUE 'REQUEST_EXPIRED';

-- AlterTable (U4: days a teacher has to confirm)
ALTER TABLE "CenterSettings" ADD COLUMN     "teacherConfirmDays" INTEGER NOT NULL DEFAULT 3;

-- AlterTable (U4: the branch's version, waiting for the teacher)
ALTER TABLE "ChangeRequest" ADD COLUMN     "confirmBy" TIMESTAMP(3),
ADD COLUMN     "counterAt" TIMESTAMP(3),
ADD COLUMN     "counterBy" TEXT,
ADD COLUMN     "counterPayload" JSONB,
ADD COLUMN     "declinedByTeacher" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable (U1: the names, folded for search)
ALTER TABLE "Membership" ADD COLUMN     "nameSearch" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StudentProfile" ADD COLUMN     "nameSearch" TEXT NOT NULL DEFAULT '';
ALTER TABLE "User" ADD COLUMN     "nameSearch" TEXT NOT NULL DEFAULT '';

-- CreateTable (U2)
CREATE TABLE "BranchWeeklyHours" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "opensAt" TEXT,
    "closesAt" TEXT,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchWeeklyHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable (U2)
CREATE TABLE "BranchHoursException" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "opensAt" TEXT,
    "closesAt" TEXT,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchHoursException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BranchWeeklyHours_centerId_idx" ON "BranchWeeklyHours"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "BranchWeeklyHours_centerId_dayOfWeek_key" ON "BranchWeeklyHours"("centerId", "dayOfWeek");

-- CreateIndex
CREATE INDEX "BranchHoursException_centerId_idx" ON "BranchHoursException"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "BranchHoursException_centerId_date_key" ON "BranchHoursException"("centerId", "date");

-- CreateIndex
CREATE INDEX "ChangeRequest_requestedBy_status_idx" ON "ChangeRequest"("requestedBy", "status");

-- AddForeignKey
ALTER TABLE "BranchWeeklyHours" ADD CONSTRAINT "BranchWeeklyHours_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchHoursException" ADD CONSTRAINT "BranchHoursException_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "BranchWeeklyHours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BranchHoursException" ENABLE ROW LEVEL SECURITY;

-- 2. Opening hours: a closed day has no times; an open one has both, as
--    "HH:MM", closing after it opens (no overnight hours, D-AA14-6). Compared
--    in the C collation, so "09:00" < "22:00" whatever the database's locale.
ALTER TABLE "BranchWeeklyHours" ADD CONSTRAINT "BranchWeeklyHours_day_check"
  CHECK ("dayOfWeek" BETWEEN 0 AND 6);
ALTER TABLE "BranchWeeklyHours" ADD CONSTRAINT "BranchWeeklyHours_times_check" CHECK (
  ("closed" AND "opensAt" IS NULL AND "closesAt" IS NULL)
  OR (
    NOT "closed" AND "opensAt" IS NOT NULL AND "closesAt" IS NOT NULL
    AND "opensAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "closesAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "closesAt" COLLATE "C" > "opensAt" COLLATE "C"
  )
);
ALTER TABLE "BranchHoursException" ADD CONSTRAINT "BranchHoursException_times_check" CHECK (
  ("closed" AND "opensAt" IS NULL AND "closesAt" IS NULL)
  OR (
    NOT "closed" AND "opensAt" IS NOT NULL AND "closesAt" IS NOT NULL
    AND "opensAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "closesAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "closesAt" COLLATE "C" > "opensAt" COLLATE "C"
  )
);
ALTER TABLE "BranchHoursException" ADD CONSTRAINT "BranchHoursException_note_check"
  CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 120);

-- 3. The days a teacher has to confirm: one of the five choices.
ALTER TABLE "CenterSettings" ADD CONSTRAINT "CenterSettings_teacherConfirmDays_check"
  CHECK ("teacherConfirmDays" IN (1, 2, 3, 5, 7));

-- 4. A request waiting for the teacher always has the branch's version, who
--    made it and until when; the four are written and cleared together; only a
--    declined request was declined by the teacher. (No row waits yet.)
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_counter_check" CHECK (
  num_nonnulls("counterPayload", "counterBy", "counterAt", "confirmBy") IN (0, 4)
  AND ("status"::text NOT IN ('AWAITING_TEACHER', 'EXPIRED') OR "counterPayload" IS NOT NULL)
  AND (NOT "declinedByTeacher" OR "status"::text = 'DECLINED')
);

-- 5. The payload CHECK, re-stated (AA11's, plus the four request kinds). Every
--    value is still a uuid string (ids only, D-20). Each new kind carries
--    exactly {requestId}. No row of a new kind can exist yet.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey' - 'day',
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
    AND (
      ("payload" -> 'day') IS NULL
      OR (
        "kind"::text IN (
          'BILLING_ORG_DUE_SOON', 'BILLING_ORG_OVERDUE', 'BILLING_PREMIUM_DUE_SOON', 'BILLING_PREMIUM_OVERDUE',
          'SUBSCRIPTION_DUE_SOON', 'SUBSCRIPTION_OVERDUE', 'PREMIUM_ENDING_SOON', 'PREMIUM_ENDED'
        )
        AND jsonb_typeof("payload" -> 'day') = 'string'
        AND ("payload" ->> 'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      )
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED'
      OR (("payload" -> 'studentUserId') IS NOT NULL AND ("payload" - 'studentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED_STUDENT'
      OR (("payload" -> 'parentUserId') IS NOT NULL AND ("payload" - 'parentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'WORKSPACE_JOINED'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" - 'studentProfileId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'ASSESSMENT_GRADED'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('REQUEST_CHANGES_PROPOSED', 'REQUEST_NEEDS_REVIEW', 'REQUEST_TEACHER_DECLINED', 'REQUEST_EXPIRED')
      OR (("payload" -> 'requestId') IS NOT NULL AND ("payload" - 'requestId') = '{}'::jsonb)
    )
  );

-- 6. U1 (D-AA14-2) — "nameSearch": the English and Arabic names folded for
--    search, " word word …" with one space before every word, so `LIKE '% lai%'`
--    asks "does a word start with this". It is lib/search.ts `foldSearchText`
--    in SQL (check:people compares the two): compatibility forms and accents
--    undone, Arabic marks and tatweel removed, lower case, alef forms / alef
--    maqsura / taa marbuta to one letter each, apostrophes removed, hyphens,
--    dots and slashes to spaces. A trigger, not a generated column, because
--    Prisma cannot express one. No writer ever sets the column: the trigger
--    fires on the column itself too and overwrites whatever was sent.
--    Characters are built with chr() so this file stays ASCII.
CREATE OR REPLACE FUNCTION public.kayedu_name_search() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  folded text;
BEGIN
  folded := normalize(concat_ws(' ', NEW."firstName", NEW."lastName", NEW."firstNameAr", NEW."lastNameAr"), NFKD);
  folded := regexp_replace(
    folded,
    '[' || chr(768) || '-' || chr(879)      -- combining accents, U+0300-036F
        || chr(1552) || '-' || chr(1562)    -- Arabic signs, U+0610-061A
        || chr(1611) || '-' || chr(1631)    -- harakat, madda, hamza above/below, U+064B-065F
        || chr(1648)                        -- superscript alef, U+0670
        || chr(1750) || '-' || chr(1773)    -- Quranic marks, U+06D6-06ED
        || chr(1600) || ']',                -- tatweel, U+0640
    '', 'g');
  folded := lower(folded);
  -- alef wasla -> alef, alef maqsura -> yaa, taa marbuta -> haa, Persian kaf / yeh -> Arabic
  folded := translate(folded,
    chr(1649) || chr(1609) || chr(1577) || chr(1705) || chr(1740),
    chr(1575) || chr(1610) || chr(1607) || chr(1603) || chr(1610));
  -- ' ` and the curly apostrophes are not part of a word
  folded := translate(folded, chr(39) || chr(96) || chr(8216) || chr(8217) || chr(700), '');
  -- - . , / ( ) _ and the dashes separate words
  folded := translate(folded,
    '-.,/()_' || chr(8208) || chr(8209) || chr(8210) || chr(8211) || chr(8212) || chr(8213),
    '             ');
  folded := btrim(regexp_replace(folded, '\s+', ' ', 'g'));
  NEW."nameSearch" := CASE WHEN folded = '' THEN '' ELSE ' ' || folded END;
  RETURN NEW;
END $$;

CREATE TRIGGER "User_name_search"
  BEFORE INSERT OR UPDATE OF "firstName", "lastName", "firstNameAr", "lastNameAr", "nameSearch" ON "User"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_name_search();
CREATE TRIGGER "Membership_name_search"
  BEFORE INSERT OR UPDATE OF "firstName", "lastName", "firstNameAr", "lastNameAr", "nameSearch" ON "Membership"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_name_search();
CREATE TRIGGER "StudentProfile_name_search"
  BEFORE INSERT OR UPDATE OF "firstName", "lastName", "firstNameAr", "lastNameAr", "nameSearch" ON "StudentProfile"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_name_search();

-- Executable by nobody but its owner (CP2).
DO $$
DECLARE
  api_role text;
BEGIN
  REVOKE ALL ON FUNCTION public.kayedu_name_search() FROM PUBLIC;
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.kayedu_name_search() FROM %I', api_role);
    END IF;
  END LOOP;
END $$;

-- The backfill: the trigger computes the value. Only the new column changes
-- ("updatedAt" is Prisma's own and is not touched here).
UPDATE "User" SET "nameSearch" = '';
UPDATE "Membership" SET "nameSearch" = '';
UPDATE "StudentProfile" SET "nameSearch" = '';

-- 7. A1 (D-AA14-21): "Change hours" (`session.hours.change` — Change hours and
--    Overtime) is its own action now, instead of Manage sessions. Every
--    existing branch gets the baseline row a new branch gets: OWNER, MANAGER
--    and RECEPTIONIST allowed. No other row is touched, and a row that is
--    already there keeps its value. PERSONAL workspaces have no matrix.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", r."role"::"Role", 'session.hours.change', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES ('OWNER'), ('MANAGER'), ('RECEPTIONIST')) AS r("role")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
