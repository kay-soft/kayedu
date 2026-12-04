-- Y15 (D-Y15) — a branch's location: one address line and a Google Maps link
-- on `CenterSettings`, set in Settings → General and shown on the branch
-- pages (Discover; Explore when the branch is listed). Additive only: two
-- nullable columns, no backfill (null = not set), and two CHECKs that hold
-- whatever writer comes later. The host allowlist (maps.google.com,
-- www.google.com/maps, maps.app.goo.gl, goo.gl/maps) lives in `lib/map-url.ts`;
-- the database keeps the shape every allowed link shares: https, bounded.
--
-- Generated part: `prisma migrate diff --from-url <dev DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only; it held no
-- DROP INDEX to remove).

-- AlterTable
ALTER TABLE "CenterSettings" ADD COLUMN     "address" TEXT,
ADD COLUMN     "mapUrl" TEXT;

-- Hand-written: an address is 1–200 characters (blank is stored as null).
ALTER TABLE "CenterSettings"
  ADD CONSTRAINT "CenterSettings_address_length"
  CHECK ("address" IS NULL OR char_length(btrim("address")) BETWEEN 1 AND 200);

-- Hand-written: a map link is an https URL of at most 500 characters.
ALTER TABLE "CenterSettings"
  ADD CONSTRAINT "CenterSettings_mapUrl_https"
  CHECK ("mapUrl" IS NULL OR ("mapUrl" LIKE 'https://%' AND char_length("mapUrl") <= 500));
