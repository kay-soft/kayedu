-- UP2 (D-UP2-2): one notice for a teacher whose students a branch deactivated.
-- A new enum value only, in a migration of its own. Older code never writes it.
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'STUDENTS_LEFT_BRANCH';
