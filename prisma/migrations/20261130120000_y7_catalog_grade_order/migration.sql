-- Y7 (D-Y07) — a real order for catalog grades (delivers backlog entry 27).
-- Additive: one column with a default, plus a backfill of existing rows.

-- AlterTable
ALTER TABLE "CatalogGrade" ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- Backfill: number every grade 1..n inside its education system (the
-- systemless grades are one group of their own). The order is the number in
-- the English name where there is one, else creation order — read per name
-- "stem" (the name with its digits removed), so "Primary 1..6",
-- "Preparatory 1..3", "Secondary 1..3" in one system stay three runs, in the
-- order each run was first created, instead of interleaving every "… 1".
-- A name with no number sorts by creation order. The seed then sets the real
-- order for its three systems through the admin writer; a platform admin
-- corrects any other system at /admin/catalog.
WITH keyed AS (
  SELECT
    "id",
    "educationSystemId",
    "createdAt",
    lower(btrim(regexp_replace(regexp_replace("nameEn", '[0-9]+', '', 'g'), '\s+', ' ', 'g'))) AS stem,
    left(substring("nameEn" from '[0-9]+'), 9)::integer AS num
  FROM "CatalogGrade"
),
stems AS (
  SELECT
    keyed.*,
    min("createdAt") OVER (PARTITION BY "educationSystemId", stem) AS "stemCreatedAt"
  FROM keyed
),
ranked AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "educationSystemId"
      ORDER BY "stemCreatedAt", stem, num NULLS LAST, "createdAt", "id"
    ) AS position
  FROM stems
)
UPDATE "CatalogGrade" AS grade
SET "sortOrder" = ranked.position
FROM ranked
WHERE grade."id" = ranked."id";
