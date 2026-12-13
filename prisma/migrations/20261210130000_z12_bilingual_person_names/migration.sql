-- Z12 (D-Z12): every person has a name in Arabic and in English.
-- The existing firstName/lastName become the English name; the new …Ar
-- columns hold the Arabic name. Additive only: four tables gain nullable
-- columns, nothing is dropped or renamed.

-- AlterTable
ALTER TABLE "FamilyInvitation" ADD COLUMN     "declaredParentFirstNameAr" TEXT,
ADD COLUMN     "declaredParentLastNameAr" TEXT;

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "firstNameAr" TEXT,
ADD COLUMN     "lastNameAr" TEXT;

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "firstNameAr" TEXT,
ADD COLUMN     "lastNameAr" TEXT,
ADD COLUMN     "parentFirstNameAr" TEXT,
ADD COLUMN     "parentLastNameAr" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "firstNameAr" TEXT,
ADD COLUMN     "lastNameAr" TEXT;

-- ── Backfill (hand-written) ─────────────────────────────────────────────
-- A name written in Arabic script (an Arabic letter in the first or last
-- name, and no Latin letter in either) is copied into the Arabic columns and
-- KEPT in the English columns until someone edits it — no transliteration.
-- A Latin (or mixed) name keeps its English columns; the Arabic ones stay
-- empty. Nothing else changes. The ranges are U+0600–06FF, U+0750–077F,
-- U+08A0–08FF and the presentation forms U+FB50–FDFF, U+FE70–FEFF, built with
-- chr() so the patterns stay ASCII.

UPDATE "User"
SET "firstNameAr" = "firstName", "lastNameAr" = "lastName"
WHERE "firstNameAr" IS NULL AND "lastNameAr" IS NULL
  AND (coalesce("firstName", '') || coalesce("lastName", '')) ~ ('[' || chr(1536) || '-' || chr(1791) || chr(1872) || '-' || chr(1919) || chr(2208) || '-' || chr(2303) || chr(64336) || '-' || chr(65023) || chr(65136) || '-' || chr(65279) || ']')
  AND (coalesce("firstName", '') || coalesce("lastName", '')) !~ '[A-Za-z]';

UPDATE "Membership"
SET "firstNameAr" = "firstName", "lastNameAr" = "lastName"
WHERE "firstNameAr" IS NULL AND "lastNameAr" IS NULL
  AND (coalesce("firstName", '') || coalesce("lastName", '')) ~ ('[' || chr(1536) || '-' || chr(1791) || chr(1872) || '-' || chr(1919) || chr(2208) || '-' || chr(2303) || chr(64336) || '-' || chr(65023) || chr(65136) || '-' || chr(65279) || ']')
  AND (coalesce("firstName", '') || coalesce("lastName", '')) !~ '[A-Za-z]';

UPDATE "StudentProfile"
SET "firstNameAr" = "firstName", "lastNameAr" = "lastName"
WHERE "firstNameAr" IS NULL AND "lastNameAr" IS NULL
  AND (coalesce("firstName", '') || coalesce("lastName", '')) ~ ('[' || chr(1536) || '-' || chr(1791) || chr(1872) || '-' || chr(1919) || chr(2208) || '-' || chr(2303) || chr(64336) || '-' || chr(65023) || chr(65136) || '-' || chr(65279) || ']')
  AND (coalesce("firstName", '') || coalesce("lastName", '')) !~ '[A-Za-z]';

UPDATE "StudentProfile"
SET "parentFirstNameAr" = "parentFirstName", "parentLastNameAr" = "parentLastName"
WHERE "parentFirstNameAr" IS NULL AND "parentLastNameAr" IS NULL
  AND (coalesce("parentFirstName", '') || coalesce("parentLastName", '')) ~ ('[' || chr(1536) || '-' || chr(1791) || chr(1872) || '-' || chr(1919) || chr(2208) || '-' || chr(2303) || chr(64336) || '-' || chr(65023) || chr(65136) || '-' || chr(65279) || ']')
  AND (coalesce("parentFirstName", '') || coalesce("parentLastName", '')) !~ '[A-Za-z]';

UPDATE "FamilyInvitation"
SET "declaredParentFirstNameAr" = "declaredParentFirstName", "declaredParentLastNameAr" = "declaredParentLastName"
WHERE "declaredParentFirstNameAr" IS NULL AND "declaredParentLastNameAr" IS NULL
  AND (coalesce("declaredParentFirstName", '') || coalesce("declaredParentLastName", '')) ~ ('[' || chr(1536) || '-' || chr(1791) || chr(1872) || '-' || chr(1919) || chr(2208) || '-' || chr(2303) || chr(64336) || '-' || chr(65023) || chr(65136) || '-' || chr(65279) || ']')
  AND (coalesce("declaredParentFirstName", '') || coalesce("declaredParentLastName", '')) !~ '[A-Za-z]';
