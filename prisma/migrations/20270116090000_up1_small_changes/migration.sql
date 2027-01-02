-- UP1 — small changes. Additive: nothing is dropped.

-- D-UP1-4: a branch's own order of its payment methods. Null for every row of today: they
-- keep the order they have (oldest first) until somebody moves one. Null sorts last, so a
-- method that older code adds stands after the ordered ones.
ALTER TABLE "CenterPaymentMethod" ADD COLUMN "position" INTEGER;

-- D-UP1-2: "Allow teacher assistants" is always on. The column is DEPRECATED and nothing in
-- this version reads it; the version before it still does, so a branch that had it off
-- becomes on.
UPDATE "CenterSettings" SET "allowTeacherAssistants" = true WHERE "allowTeacherAssistants" = false;
