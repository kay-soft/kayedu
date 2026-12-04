-- Y3 (D-Y03): the default view, a role-switcher key. A preference only: sign-in
-- lands there while it still resolves through listExperiences, else clears it.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "defaultExperienceKey" TEXT;
