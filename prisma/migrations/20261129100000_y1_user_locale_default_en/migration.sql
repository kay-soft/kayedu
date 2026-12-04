-- Y1 (D-Y01): English is the default language for new accounts. Additive: only the
-- column default changes; every existing row keeps the locale it has.
-- AlterTable
ALTER TABLE "User" ALTER COLUMN "locale" SET DEFAULT 'en';
