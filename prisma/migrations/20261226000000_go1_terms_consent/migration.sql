-- GO1 (D-GO1-4, D-GO1-6, D-GO1-7): agreement to the Terms of Use and Privacy
-- Policy, a student's own "under 15" answer, and a guardian's consent as each
-- branch has it on record. Hand-written and additive: one enum and seven
-- nullable columns with no default, so no row is rewritten and the code already
-- deployed (which neither reads nor writes them) keeps working. No new table,
-- so row-level security is unchanged.
CREATE TYPE "GuardianConsentMethod" AS ENUM ('SIGNED_PAPER', 'PARENT_PORTAL');

ALTER TABLE "User"
  ADD COLUMN "termsVersion" TEXT,
  ADD COLUMN "termsAcceptedAt" TIMESTAMP(3),
  ADD COLUMN "declaredUnder15" BOOLEAN;

-- A version without a time, or a time without a version, is not an agreement.
ALTER TABLE "User" ADD CONSTRAINT "User_terms_check"
  CHECK (("termsVersion" IS NULL) = ("termsAcceptedAt" IS NULL));

ALTER TABLE "StudentProfile"
  ADD COLUMN "guardianConsentNeeded" BOOLEAN,
  ADD COLUMN "guardianConsentMethod" "GuardianConsentMethod",
  ADD COLUMN "guardianConsentAt" TIMESTAMP(3),
  ADD COLUMN "guardianConsentByUserId" TEXT;

-- Received means all three are known: how, when and by whom.
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_guardianConsent_check"
  CHECK (
    ("guardianConsentMethod" IS NULL) = ("guardianConsentAt" IS NULL)
    AND ("guardianConsentMethod" IS NULL) = ("guardianConsentByUserId" IS NULL)
  );
