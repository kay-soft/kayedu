-- AA7 (T29, D-AA7-2) — a staff member's signature at one branch. Additive: one
-- nullable column no existing row fills, and one empty private bucket. No
-- backfill, no row changed.

-- AlterTable — a key in the private `signatures` bucket, under `{centerId}/`.
ALTER TABLE "Membership" ADD COLUMN     "signatureKey" TEXT;

-- ── Hand-written ───────────────────────────────────────────────────────────

-- The fallback file store (Supabase Storage) needs the bucket to exist. Files
-- go to Cloudinary when it is configured (docs/02 §10), and then it stays
-- empty. Private, PNG only, 200 KB, no storage.objects policy — the pattern of
-- 20261017090100_sec2a_data_api_lockdown. A plain Postgres has no such schema.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    BEGIN
      INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      VALUES ('signatures', 'signatures', false, 204800, ARRAY['image/png'])
      ON CONFLICT (id) DO UPDATE
        SET public = false,
            file_size_limit = EXCLUDED.file_size_limit,
            allowed_mime_types = EXCLUDED.allowed_mime_types;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'AA7: storage.buckets left unchanged — create a private "signatures" bucket by hand';
    END;
  END IF;
END $$;
