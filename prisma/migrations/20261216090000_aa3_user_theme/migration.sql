-- AA3 (T19, D-AA3-8): a person's light or dark pick, kept with their account.
-- "light" | "dark"; null = follows the device, which is what every existing row
-- means. Additive only: one nullable column, no backfill. "User" already has its
-- RLS lockdown.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "theme" TEXT;
