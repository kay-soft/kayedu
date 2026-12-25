-- One form, one record (docs/05 entry 82, D-UI1-6): the number a form carries
-- now also protects Pay teacher on a workbook, a workbook's stock and Add
-- expense. Hand-written and additive: three new enum values, nothing else.
-- None of them is used in this transaction (Postgres refuses that).
ALTER TYPE "OfflineMutationKind" ADD VALUE 'TEACHER_PAYMENT';
ALTER TYPE "OfflineMutationKind" ADD VALUE 'STOCK';
ALTER TYPE "OfflineMutationKind" ADD VALUE 'EXPENSE';
