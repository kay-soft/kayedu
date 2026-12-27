-- BUG3 (note 16, D-BUG3-12): a teacher's default subject AT THIS BRANCH, beside
-- the branch's own name and contact for them (rule 4). It pre-fills new classes
-- and sessions there; null: the subject in the teacher's own account, if any.
-- Additive: null for every row there is.
ALTER TABLE "Membership" ADD COLUMN "defaultSubjectId" TEXT;

ALTER TABLE "Membership" ADD CONSTRAINT "Membership_defaultSubjectId_fkey" FOREIGN KEY ("defaultSubjectId") REFERENCES "CatalogSubject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
