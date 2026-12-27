-- GO2 (D-GO2) — phone sign-in and reset, WhatsApp codes, and "Release this
-- number". Additive: three tables, seven nullable columns with no default (no
-- row is rewritten), two enum values, one enum, three trigger functions. The
-- code already deployed reads and writes none of it and keeps working.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove). Nothing here uses the new enum values.

-- CreateEnum
CREATE TYPE "PhoneCodePurpose" AS ENUM ('CONFIRM', 'RESET');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'PASSWORD_RESET';
ALTER TYPE "NotificationKind" ADD VALUE 'PHONE_REMOVED';

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "phoneWrittenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "parentAltPhoneWrittenAt" TIMESTAMP(3),
ADD COLUMN     "parentPhoneWrittenAt" TIMESTAMP(3),
ADD COLUMN     "phoneWrittenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastUsedOn" DATE,
ADD COLUMN     "pendingPhone" TEXT,
ADD COLUMN     "phoneConfirmedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PhoneCode" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "purpose" "PhoneCodePurpose" NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "PhoneCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhoneCodeDay" (
    "day" DATE NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PhoneCodeDay_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "PhoneRelease" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "userId" TEXT,
    "releasedBy" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhoneRelease_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PhoneCode_phone_key" ON "PhoneCode"("phone");

-- CreateIndex
CREATE INDEX "PhoneCode_userId_idx" ON "PhoneCode"("userId");

-- CreateIndex
CREATE INDEX "PhoneCode_expiresAt_idx" ON "PhoneCode"("expiresAt");

-- CreateIndex
CREATE INDEX "PhoneRelease_phone_releasedAt_idx" ON "PhoneRelease"("phone", "releasedAt");

-- CreateIndex
CREATE INDEX "PhoneRelease_userId_idx" ON "PhoneRelease"("userId");

-- CreateIndex
CREATE INDEX "User_pendingPhone_idx" ON "User"("pendingPhone");

-- AddForeignKey
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneRelease" ADD CONSTRAINT "PhoneRelease_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- 1. Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "PhoneCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PhoneCodeDay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PhoneRelease" ENABLE ROW LEVEL SECURITY;

-- 2. The new rows' own sense. (Every new column is null on every row today, so
--    the check on "User" holds for all of them.)
ALTER TABLE "User" ADD CONSTRAINT "User_phoneConfirmed_check"
  CHECK ("phoneConfirmedAt" IS NULL OR "phone" IS NOT NULL);
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_tries_check"
  CHECK ("tries" >= 0 AND "expiresAt" > "createdAt");
ALTER TABLE "PhoneCodeDay" ADD CONSTRAINT "PhoneCodeDay_counts_check"
  CHECK ("sent" >= 0 AND "failed" >= 0);
ALTER TABLE "PhoneRelease" ADD CONSTRAINT "PhoneRelease_reason_check"
  CHECK (char_length(btrim("reason")) BETWEEN 1 AND 500);

-- 3. A confirmation is about the number it was made for. Whoever changes
--    "phone" (the code already deployed included) without saying when the new
--    one was confirmed leaves it unconfirmed.
CREATE OR REPLACE FUNCTION public.kayedu_phone_confirmation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."phone" IS DISTINCT FROM OLD."phone"
     AND NEW."phoneConfirmedAt" IS NOT DISTINCT FROM OLD."phoneConfirmedAt" THEN
    NEW."phoneConfirmedAt" := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "User_phone_confirmation"
  BEFORE UPDATE OF "phone" ON "User"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_phone_confirmation();

-- 4. When a centre last wrote each number on its own record (UTC, the
--    database's clock, like "PhoneRelease"."releasedAt"). Only a changed number
--    counts: a form saved again with the same number writes nothing new. No
--    writer ever sets these columns; what is sent is overwritten.
CREATE OR REPLACE FUNCTION public.kayedu_membership_phone_written() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."phone" IS DISTINCT FROM OLD."phone" THEN
    NEW."phoneWrittenAt" := CASE WHEN NEW."phone" IS NULL THEN NULL ELSE timezone('utc', clock_timestamp()) END;
  ELSE
    NEW."phoneWrittenAt" := OLD."phoneWrittenAt";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Membership_phone_written"
  BEFORE INSERT OR UPDATE OF "phone", "phoneWrittenAt" ON "Membership"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_membership_phone_written();

CREATE OR REPLACE FUNCTION public.kayedu_profile_phone_written() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  written timestamp(3) := timezone('utc', clock_timestamp());
BEGIN
  IF TG_OP = 'INSERT' OR NEW."phone" IS DISTINCT FROM OLD."phone" THEN
    NEW."phoneWrittenAt" := CASE WHEN NEW."phone" IS NULL THEN NULL ELSE written END;
  ELSE
    NEW."phoneWrittenAt" := OLD."phoneWrittenAt";
  END IF;
  IF TG_OP = 'INSERT' OR NEW."parentPhone" IS DISTINCT FROM OLD."parentPhone" THEN
    NEW."parentPhoneWrittenAt" := CASE WHEN NEW."parentPhone" IS NULL THEN NULL ELSE written END;
  ELSE
    NEW."parentPhoneWrittenAt" := OLD."parentPhoneWrittenAt";
  END IF;
  IF TG_OP = 'INSERT' OR NEW."parentAltPhone" IS DISTINCT FROM OLD."parentAltPhone" THEN
    NEW."parentAltPhoneWrittenAt" := CASE WHEN NEW."parentAltPhone" IS NULL THEN NULL ELSE written END;
  ELSE
    NEW."parentAltPhoneWrittenAt" := OLD."parentAltPhoneWrittenAt";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "StudentProfile_phone_written"
  BEFORE INSERT OR UPDATE OF "phone", "parentPhone", "parentAltPhone", "phoneWrittenAt", "parentPhoneWrittenAt", "parentAltPhoneWrittenAt" ON "StudentProfile"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_profile_phone_written();

-- Executable by nobody but their owner (CP2).
DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['kayedu_phone_confirmation', 'kayedu_membership_phone_written', 'kayedu_profile_phone_written'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
