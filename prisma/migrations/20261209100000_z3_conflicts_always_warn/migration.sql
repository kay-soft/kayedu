-- Z3 (D-Z03 item 4): conflicts are always Warn. The DENY ("Block") option of R3/Y5 is
-- retired: nothing reads the policy any more, so every branch behaves as WARN.
-- Data only — the column and the ConflictPolicy enum stay (additive-only); no
-- schema change Prisma models, so there is nothing generated to keep or drop.
UPDATE "CenterSettings" SET "scheduleConflictPolicy" = 'WARN' WHERE "scheduleConflictPolicy" <> 'WARN';
