-- One form, one sale (docs/10 §5.7) — the number a form carries, recorded with
-- the write it asked for, so the same form sent again changes nothing.
--
-- The first part of the offline desk's table (docs/10 §5.2): OF3 adds its own
-- columns and kinds to it. Hand-written and additive: one enum, one table. No
-- existing table, column, index or row is touched, and there is no backfill
-- (a sale recorded before this has no number, and no open form can repeat it).

-- CreateEnum
CREATE TYPE "OfflineMutationKind" AS ENUM ('SALE');

-- CreateTable
CREATE TABLE "OfflineMutation" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "kind" "OfflineMutationKind" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfflineMutation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OfflineMutation_centerId_idx" ON "OfflineMutation"("centerId");

-- AddForeignKey
ALTER TABLE "OfflineMutation" ADD CONSTRAINT "OfflineMutation_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: on, with zero policies (docs/02 §12, check:rls).
ALTER TABLE "OfflineMutation" ENABLE ROW LEVEL SECURITY;

-- The number is a UUID, the fingerprint a sha256 — never the content itself —
-- and the result an object.
ALTER TABLE "OfflineMutation" ADD CONSTRAINT "OfflineMutation_id_check"
  CHECK ("id" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
ALTER TABLE "OfflineMutation" ADD CONSTRAINT "OfflineMutation_fingerprint_check"
  CHECK ("fingerprint" ~ '^[0-9a-f]{64}$');
ALTER TABLE "OfflineMutation" ADD CONSTRAINT "OfflineMutation_result_check"
  CHECK (jsonb_typeof("result") = 'object');
