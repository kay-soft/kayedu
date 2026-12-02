-- Y19 (D-Y19) — the platform admin's Users, ban and account support.
-- Additive: four columns on "User" (three nullable, one with a default), two
-- plain indexes and one hand-written CHECK. Nothing is dropped or renamed, and
-- no row changes (every existing account is unbanned, no forced change).
-- The read-only diff held no DROP INDEX.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "bannedAt" TIMESTAMP(3),
ADD COLUMN     "bannedBy" TEXT,
ADD COLUMN     "bannedReason" TEXT,
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE INDEX "User_premiumUntil_idx" ON "User"("premiumUntil");

-- Hand-written: a ban is all three columns or none; the reason (shown to the
-- person) is non-blank and at most 500 characters; nobody bans themselves;
-- a platform admin is never banned.
ALTER TABLE "User" ADD CONSTRAINT "User_ban_check" CHECK (
  (
    "bannedAt" IS NULL AND "bannedReason" IS NULL AND "bannedBy" IS NULL
  ) OR (
    "bannedAt" IS NOT NULL
    AND "bannedReason" IS NOT NULL
    AND char_length(btrim("bannedReason")) BETWEEN 1 AND 500
    AND "bannedBy" IS NOT NULL
    AND "bannedBy" <> "id"
    AND "isPlatformAdmin" = false
  )
);
