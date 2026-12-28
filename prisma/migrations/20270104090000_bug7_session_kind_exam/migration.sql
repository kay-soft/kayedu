-- BUG7 (D-BUG7-1): "Exam", a third kind of session beside Regular and Revision.
-- The new value alone, in its own migration: PostgreSQL cannot use a new enum
-- value in the transaction that adds it.
ALTER TYPE "SessionKind" ADD VALUE 'EXAM';
