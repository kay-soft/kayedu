-- AA4 (T11, T20, T35) — one list of grades shared by every education system; the
-- system lives on the class, the session and the student; a subject is offered
-- everywhere unless a branch limits it; a branch's default cut per system; a
-- teacher's default subject. docs/00-master-product-spec.md §5.1 "AA-batch"
-- (D-AA4-1 … 14), docs/01-data-model.md "Academic catalog layer".
--
-- Additive: new nullable columns and one table. Nothing is dropped —
-- CatalogGrade.educationSystemId, CatalogSubjectGrade and
-- CenterSettings.defaultShareType / defaultShareValue are DEPRECATED and kept.
--
-- Data (the DO block at the end, one transaction with the DDL):
--   1. The 12 shared grades exist ("Grade 1" / "الصف الأول" … ).
--   2. Every old grade finds its shared grade (the rule is between the
--      aa4:rule markers; `npm run check:catalog` runs that very SQL).
--   3. The old grade's system is copied onto what named the grade, where that
--      record has none: classes, students, accounts, one-time sessions and
--      waiting requests.
--   4. Every reference moves to the shared grade; a branch's duplicate picks
--      merge into one.
--   5. The old grades, now named by nothing, are deleted; the rest become
--      systemless.
-- It RAISEs, and so changes nothing, if a reference would be lost, a promotion
-- would go from a grade to itself, or anything still names a deleted grade.
-- AuditLog before/after is append-only and keeps the ids it was written with.

-- ── 1. Generated (prisma migrate diff, read-only against staging) ─────────

-- DropForeignKey
ALTER TABLE "CatalogSubjectGrade" DROP CONSTRAINT "CatalogSubjectGrade_gradeId_fkey";

-- AlterTable
ALTER TABLE "CenterCatalogSelection" ADD COLUMN     "defaultShareType" "ShareType",
ADD COLUMN     "defaultShareValue" INTEGER;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "educationSystemId" TEXT;

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "educationSystemId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "defaultSubjectId" TEXT,
ADD COLUMN     "educationSystemId" TEXT;

-- CreateTable
CREATE TABLE "CenterSubjectScope" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "gradeId" TEXT,
    "educationSystemId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CenterSubjectScope_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CenterSubjectScope_centerId_idx" ON "CenterSubjectScope"("centerId");

-- CreateIndex
CREATE INDEX "CenterSubjectScope_subjectId_idx" ON "CenterSubjectScope"("subjectId");

-- CreateIndex
CREATE INDEX "CenterSubjectScope_gradeId_idx" ON "CenterSubjectScope"("gradeId");

-- CreateIndex
CREATE INDEX "CenterSubjectScope_educationSystemId_idx" ON "CenterSubjectScope"("educationSystemId");

-- CreateIndex — hand-edited: NULLS NOT DISTINCT, so "Grade 10 in every system"
-- is one row however often it is written (Prisma cannot express it; a diff does
-- not see the difference).
CREATE UNIQUE INDEX "CenterSubjectScope_centerId_subjectId_gradeId_educationSyst_key" ON "CenterSubjectScope"("centerId", "subjectId", "gradeId", "educationSystemId") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "StudentProfile_centerId_educationSystemId_idx" ON "StudentProfile"("centerId", "educationSystemId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_educationSystemId_fkey" FOREIGN KEY ("educationSystemId") REFERENCES "CatalogEducationSystem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_defaultSubjectId_fkey" FOREIGN KEY ("defaultSubjectId") REFERENCES "CatalogSubject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey — the links are deprecated: they no longer stop a grade being deleted.
ALTER TABLE "CatalogSubjectGrade" ADD CONSTRAINT "CatalogSubjectGrade_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "CatalogGrade"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterSubjectScope" ADD CONSTRAINT "CenterSubjectScope_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterSubjectScope" ADD CONSTRAINT "CenterSubjectScope_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "CatalogSubject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterSubjectScope" ADD CONSTRAINT "CenterSubjectScope_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "CatalogGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CenterSubjectScope" ADD CONSTRAINT "CenterSubjectScope_educationSystemId_fkey" FOREIGN KEY ("educationSystemId") REFERENCES "CatalogEducationSystem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_educationSystemId_fkey" FOREIGN KEY ("educationSystemId") REFERENCES "CatalogEducationSystem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_educationSystemId_fkey" FOREIGN KEY ("educationSystemId") REFERENCES "CatalogEducationSystem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── 2. Hand-written: RLS and the CHECKs ───────────────────────────────────

-- New tables carry RLS from birth (SEC-2a lockdown rule; check:rls asserts it).
ALTER TABLE "CenterSubjectScope" ENABLE ROW LEVEL SECURITY;

-- A limit names a grade, a system, or both — a row naming neither would mean
-- "everywhere", which is what having no row means.
ALTER TABLE "CenterSubjectScope" ADD CONSTRAINT "CenterSubjectScope_names_something_check"
  CHECK ("gradeId" IS NOT NULL OR "educationSystemId" IS NOT NULL);

-- A default cut is whole (type and value) or absent, on an education system's
-- pick only, and shaped like a class's: 0–100 percent, or piastres >= 0.
ALTER TABLE "CenterCatalogSelection" ADD CONSTRAINT "CenterCatalogSelection_default_cut_check"
  CHECK (
    ("defaultShareType" IS NULL AND "defaultShareValue" IS NULL)
    OR (
      "defaultShareType" IS NOT NULL AND "defaultShareValue" IS NOT NULL
      AND "kind" = 'EDUCATION_SYSTEM'
      AND "defaultShareValue" >= 0
      AND ("defaultShareType" <> 'PERCENTAGE' OR "defaultShareValue" <= 100)
    )
  );

-- ── 3. Hand-written: the shared grades ────────────────────────────────────

DO $$
DECLARE
  had_classes int; had_sessions int; had_students int; had_accounts int; had_requests int; had_batches int; had_items int;
  now_classes int; now_sessions int; now_students int; now_accounts int; now_requests int; now_batches int; now_items int;
  created int; moved int; sys_classes int; sys_students int; sys_accounts int; sys_sessions int; sys_requests int;
  picks_before int; picks_after int; links_before int; links_after int; removed int; kept int;
  bad int;
  report text;
BEGIN
  -- No grade may appear or move while its references are being re-pointed.
  LOCK TABLE "CatalogGrade" IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*) INTO had_classes FROM "ClassGroup" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO had_sessions FROM "Session" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO had_students FROM "StudentProfile" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO had_accounts FROM "User" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO had_requests FROM "ChangeRequest"
    WHERE jsonb_typeof(payload) = 'object' AND payload->>'gradeId' IS NOT NULL;
  SELECT count(*) INTO had_batches FROM "GradePromotionBatch";
  SELECT count(*) INTO had_items FROM "GradePromotionItem";
  SELECT count(*) INTO picks_before FROM "CenterCatalogSelection" WHERE kind = 'GRADE';
  SELECT count(*) INTO links_before FROM "CatalogSubjectGrade";

  -- 1. The twelve. An existing systemless grade with both names is reused.
  CREATE TEMP TABLE aa4_shared ON COMMIT DROP AS
  SELECT n, 'Grade ' || n AS name_en, name_ar, NULL::text AS id
  FROM (VALUES
    (1, 'الصف الأول'), (2, 'الصف الثاني'), (3, 'الصف الثالث'), (4, 'الصف الرابع'),
    (5, 'الصف الخامس'), (6, 'الصف السادس'), (7, 'الصف السابع'), (8, 'الصف الثامن'),
    (9, 'الصف التاسع'), (10, 'الصف العاشر'), (11, 'الصف الحادي عشر'), (12, 'الصف الثاني عشر')
  ) AS twelve(n, name_ar);

  UPDATE aa4_shared s SET id = (
    SELECT g.id FROM "CatalogGrade" g
    WHERE g."educationSystemId" IS NULL
      AND lower(regexp_replace(btrim(g."nameEn"), '\s+', ' ', 'g')) = lower(s.name_en)
      AND regexp_replace(btrim(g."nameAr"), '\s+', ' ', 'g') = s.name_ar
    ORDER BY g."createdAt", g.id LIMIT 1
  );
  SELECT count(*) INTO created FROM aa4_shared WHERE id IS NULL;

  -- 2. Old grade → shared grade, worked out before the new rows exist.
  CREATE TEMP TABLE aa4_grade_map ON COMMIT DROP AS
  WITH g AS (
    SELECT id, "educationSystemId" AS system_id, "nameEn" AS name_en,
           lower(regexp_replace(btrim("nameEn"), '\s+', ' ', 'g')) AS ken,
           row_number() OVER (PARTITION BY "educationSystemId" ORDER BY "sortOrder", "createdAt", id)::int AS pos,
           count(*) OVER (PARTITION BY "educationSystemId")::int AS size
    FROM "CatalogGrade"
  )
  SELECT id, system_id, name_en, pos, size,
    -- The grade's own name says which year it is, so it decides: a stage counts
    -- on from the one before it (Primary 1–6, Preparatory 1–3, Secondary 1–3),
    -- and "Grade n" / "Year n" is n. The position in the system decides only
    -- for a name that says no year, in a system that lists all twelve. Anything
    -- else maps to nothing and stays as it is. (Position first would have made
    -- "Grade 10", second of four American grades, the shared Grade 2.)
    -- aa4:rule:start
    CASE
      WHEN ken ~ '^primary [1-6]$' THEN substring(ken FROM '\d+')::int
      WHEN ken ~ '^preparatory [1-3]$' THEN 6 + substring(ken FROM '\d+')::int
      WHEN ken ~ '^secondary [1-3]$' THEN 9 + substring(ken FROM '\d+')::int
      WHEN ken !~ '^(primary|preparatory|secondary|kg|nursery|foundation)\M' AND ken ~ '\m([1-9]|1[0-2])\M' AND ken !~ '\d{3,}'
        THEN substring(ken FROM '\m(?:[1-9]|1[0-2])\M')::int
      WHEN ken !~ '\d' AND system_id IS NOT NULL AND size = 12 THEN pos
      ELSE NULL
    END AS n,
    -- aa4:rule:end
    NULL::text AS shared_id
  FROM g;

  INSERT INTO "CatalogGrade" (id, "nameEn", "nameAr", "educationSystemId", "sortOrder", active, "updatedAt")
  SELECT gen_random_uuid()::text, name_en, name_ar, NULL, n, true, CURRENT_TIMESTAMP FROM aa4_shared WHERE id IS NULL;
  UPDATE aa4_shared s SET id = g.id FROM "CatalogGrade" g
  WHERE s.id IS NULL AND g."educationSystemId" IS NULL AND g."nameEn" = s.name_en AND g."nameAr" = s.name_ar;

  SELECT count(*) INTO bad FROM aa4_shared WHERE id IS NULL;
  IF bad > 0 OR (SELECT count(DISTINCT id) FROM aa4_shared) <> 12 THEN
    RAISE EXCEPTION 'AA4: the twelve shared grades could not be resolved';
  END IF;
  UPDATE "CatalogGrade" g SET "sortOrder" = s.n FROM aa4_shared s WHERE g.id = s.id AND g."sortOrder" <> s.n;
  UPDATE aa4_grade_map m SET shared_id = s.id FROM aa4_shared s WHERE s.n = m.n;

  SELECT string_agg(format('%s / %s -> %s', coalesce(sys."nameEn", '(no system)'), m.name_en,
                           coalesce('Grade ' || m.n, '(stays as it is)')), '; ' ORDER BY sys."nameEn", m.pos)
    INTO report
  FROM aa4_grade_map m LEFT JOIN "CatalogEducationSystem" sys ON sys.id = m.system_id;
  RAISE NOTICE 'AA4 mapping: %', coalesce(report, '(no grades)');

  -- 3. The system each record had through its grade, where it has none of its own.
  UPDATE "ClassGroup" c SET "educationSystemId" = m.system_id
  FROM aa4_grade_map m WHERE c."gradeId" = m.id AND c."educationSystemId" IS NULL AND m.system_id IS NOT NULL;
  GET DIAGNOSTICS sys_classes = ROW_COUNT;
  UPDATE "StudentProfile" p SET "educationSystemId" = m.system_id
  FROM aa4_grade_map m WHERE p."gradeId" = m.id AND p."educationSystemId" IS NULL AND m.system_id IS NOT NULL;
  GET DIAGNOSTICS sys_students = ROW_COUNT;
  UPDATE "User" u SET "educationSystemId" = m.system_id
  FROM aa4_grade_map m WHERE u."gradeId" = m.id AND u."educationSystemId" IS NULL AND m.system_id IS NOT NULL;
  GET DIAGNOSTICS sys_accounts = ROW_COUNT;
  UPDATE "Session" se SET "educationSystemId" = m.system_id
  FROM aa4_grade_map m
  WHERE se."gradeId" = m.id AND se."classGroupId" IS NULL AND se."educationSystemId" IS NULL AND m.system_id IS NOT NULL;
  GET DIAGNOSTICS sys_sessions = ROW_COUNT;
  UPDATE "ChangeRequest" cr SET payload = jsonb_set(cr.payload, '{educationSystemId}', to_jsonb(m.system_id))
  FROM aa4_grade_map m
  WHERE jsonb_typeof(cr.payload) = 'object' AND cr.payload->>'gradeId' = m.id
    AND cr.payload->>'educationSystemId' IS NULL AND m.system_id IS NOT NULL;
  GET DIAGNOSTICS sys_requests = ROW_COUNT;

  -- 4. Every reference moves. A promotion from a grade to itself would break its
  -- CHECK and its meaning: refuse before touching anything.
  SELECT count(*) INTO bad FROM "GradePromotionBatch" b
  JOIN aa4_grade_map f ON f.id = b."fromGradeId" JOIN aa4_grade_map t ON t.id = b."toGradeId"
  WHERE coalesce(f.shared_id, f.id) = coalesce(t.shared_id, t.id);
  IF bad > 0 THEN
    RAISE EXCEPTION 'AA4: % promotion batch(es) would go from a grade to itself', bad;
  END IF;

  UPDATE "ClassGroup" c SET "gradeId" = m.shared_id FROM aa4_grade_map m
  WHERE c."gradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "Session" se SET "gradeId" = m.shared_id FROM aa4_grade_map m
  WHERE se."gradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "StudentProfile" p SET "gradeId" = m.shared_id FROM aa4_grade_map m
  WHERE p."gradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "User" u SET "gradeId" = m.shared_id FROM aa4_grade_map m
  WHERE u."gradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "GradePromotionBatch" b SET "fromGradeId" = m.shared_id FROM aa4_grade_map m
  WHERE b."fromGradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "GradePromotionBatch" b SET "toGradeId" = m.shared_id FROM aa4_grade_map m
  WHERE b."toGradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "GradePromotionItem" i SET "previousGradeId" = m.shared_id FROM aa4_grade_map m
  WHERE i."previousGradeId" = m.id AND m.shared_id <> m.id;
  UPDATE "ChangeRequest" cr SET payload = jsonb_set(cr.payload, '{gradeId}', to_jsonb(m.shared_id))
  FROM aa4_grade_map m
  WHERE jsonb_typeof(cr.payload) = 'object' AND cr.payload->>'gradeId' = m.id AND m.shared_id <> m.id;

  INSERT INTO "CatalogSubjectGrade" ("subjectId", "gradeId")
  SELECT DISTINCT l."subjectId", m.shared_id FROM "CatalogSubjectGrade" l JOIN aa4_grade_map m ON m.id = l."gradeId"
  WHERE m.shared_id <> m.id
  ON CONFLICT DO NOTHING;
  DELETE FROM "CatalogSubjectGrade" l USING aa4_grade_map m WHERE l."gradeId" = m.id AND m.shared_id <> m.id;
  SELECT count(*) INTO links_after FROM "CatalogSubjectGrade";

  -- A branch's picks: one per shared grade. The keeper is a pick already on it,
  -- else the oldest; active if any was; each display name the most recently
  -- updated non-empty one.
  CREATE TEMP TABLE aa4_pick_merge ON COMMIT DROP AS
  SELECT sel.id, sel."centerId", m.shared_id,
         row_number() OVER (PARTITION BY sel."centerId", m.shared_id
                            ORDER BY (sel."gradeId" = m.shared_id) DESC, sel."createdAt", sel.id) AS rank
  FROM "CenterCatalogSelection" sel JOIN aa4_grade_map m ON m.id = sel."gradeId"
  WHERE sel.kind = 'GRADE' AND m.shared_id IS NOT NULL;

  UPDATE "CenterCatalogSelection" keep SET active = agg.any_active, "displayNameEn" = agg.name_en, "displayNameAr" = agg.name_ar
  FROM (
    SELECT g."centerId", g.shared_id, bool_or(sel.active) AS any_active,
           (array_agg(btrim(sel."displayNameEn") ORDER BY sel."updatedAt" DESC, sel.id)
              FILTER (WHERE nullif(btrim(sel."displayNameEn"), '') IS NOT NULL))[1] AS name_en,
           (array_agg(btrim(sel."displayNameAr") ORDER BY sel."updatedAt" DESC, sel.id)
              FILTER (WHERE nullif(btrim(sel."displayNameAr"), '') IS NOT NULL))[1] AS name_ar
    FROM aa4_pick_merge g JOIN "CenterCatalogSelection" sel ON sel.id = g.id
    GROUP BY g."centerId", g.shared_id HAVING count(*) > 1
  ) agg JOIN aa4_pick_merge k ON k."centerId" = agg."centerId" AND k.shared_id = agg.shared_id AND k.rank = 1
  WHERE keep.id = k.id;
  DELETE FROM "CenterCatalogSelection" sel USING aa4_pick_merge g WHERE sel.id = g.id AND g.rank > 1;
  UPDATE "CenterCatalogSelection" sel SET "gradeId" = g.shared_id
  FROM aa4_pick_merge g WHERE sel.id = g.id AND g.rank = 1 AND sel."gradeId" <> g.shared_id;
  SELECT count(*) INTO picks_after FROM "CenterCatalogSelection" WHERE kind = 'GRADE';

  -- 5. Nothing may still name an old grade: the foreign keys would clear a class
  -- or a student (SET NULL) without a word.
  SELECT count(*) INTO bad FROM aa4_grade_map m WHERE m.shared_id <> m.id AND (
    EXISTS (SELECT 1 FROM "ClassGroup" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "Session" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "StudentProfile" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "User" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "CenterCatalogSelection" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "CatalogSubjectGrade" x WHERE x."gradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "GradePromotionBatch" x WHERE m.id IN (x."fromGradeId", x."toGradeId"))
    OR EXISTS (SELECT 1 FROM "GradePromotionItem" x WHERE x."previousGradeId" = m.id)
    OR EXISTS (SELECT 1 FROM "ChangeRequest" x WHERE jsonb_typeof(x.payload) = 'object' AND x.payload->>'gradeId' = m.id)
  );
  IF bad > 0 THEN
    RAISE EXCEPTION 'AA4: % old grade(s) are still referenced after the move', bad;
  END IF;
  DELETE FROM "CatalogGrade" g USING aa4_grade_map m WHERE g.id = m.id AND m.shared_id <> m.id;
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- What is left outside the twelve (a name that says no year) comes after them.
  UPDATE "CatalogGrade" g SET "educationSystemId" = NULL, "sortOrder" = 12 + r.place
  FROM (
    SELECT o.id, row_number() OVER (ORDER BY o."sortOrder", o."createdAt", o.id)::int AS place
    FROM "CatalogGrade" o WHERE o.id NOT IN (SELECT id FROM aa4_shared)
  ) r WHERE g.id = r.id;
  GET DIAGNOSTICS kept = ROW_COUNT;
  UPDATE "CatalogGrade" SET "educationSystemId" = NULL WHERE "educationSystemId" IS NOT NULL;

  -- Every record that had a grade still has one.
  SELECT count(*) INTO now_classes FROM "ClassGroup" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO now_sessions FROM "Session" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO now_students FROM "StudentProfile" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO now_accounts FROM "User" WHERE "gradeId" IS NOT NULL;
  SELECT count(*) INTO now_requests FROM "ChangeRequest" cr
    WHERE jsonb_typeof(cr.payload) = 'object' AND cr.payload->>'gradeId' IS NOT NULL;
  SELECT count(*) INTO now_batches FROM "GradePromotionBatch";
  SELECT count(*) INTO now_items FROM "GradePromotionItem";
  IF (had_classes, had_sessions, had_students, had_accounts, had_requests, had_batches, had_items)
     IS DISTINCT FROM (now_classes, now_sessions, now_students, now_accounts, now_requests, now_batches, now_items) THEN
    RAISE EXCEPTION 'AA4: a grade reference was lost (before/after: classes %/%, sessions %/%, students %/%, accounts %/%, requests %/%, batches %/%, items %/%)',
      had_classes, now_classes, had_sessions, now_sessions, had_students, now_students, had_accounts, now_accounts,
      had_requests, now_requests, had_batches, now_batches, had_items, now_items;
  END IF;
  SELECT count(*) INTO moved FROM aa4_grade_map WHERE shared_id <> id;

  RAISE NOTICE 'AA4 grades: % shared created, % old mapped, % deleted, % kept outside the twelve', created, moved, removed, kept;
  RAISE NOTICE 'AA4 systems copied from the grade: % classes, % students, % accounts, % one-time sessions, % requests',
    sys_classes, sys_students, sys_accounts, sys_sessions, sys_requests;
  RAISE NOTICE 'AA4 branch grade picks: % -> %; deprecated subject links: % -> %', picks_before, picks_after, links_before, links_after;
END $$;
