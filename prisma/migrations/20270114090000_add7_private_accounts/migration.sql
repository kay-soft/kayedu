-- ADD7 (D-ADD7) — a teacher's private students, part 2: accounts, parents, and
-- becoming the center's.
-- Additive: two values on "NotificationKind", two columns on "StudentProfile" and
-- one on "TeacherStudentContact" (each with a value that changes nothing for a row
-- that exists), one table, three indexes, two functions that answer with ids only,
-- four triggers, and the notice payload CHECK stated again with the new kinds. No
-- row is changed by a statement here.
--
-- Generated part: `prisma migrate diff --from-url <every migration before this
-- one> --to-schema-datamodel prisma/schema.prisma --script` (read-only).

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'OWN_STUDENTS_SESSION_CANCELLED';
ALTER TYPE "NotificationKind" ADD VALUE 'OWN_STUDENTS_SESSION_MOVED';

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "accountHidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "privateEndedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TeacherStudentContact" ADD COLUMN     "nameSearch" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "numbersAsk" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "FamilyTeacherAccess" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "teacherUserId" TEXT NOT NULL,
    "numberField" TEXT,
    "numberWrittenAt" TIMESTAMP(3),
    "phoneAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilyTeacherAccess_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FamilyTeacherAccess_centerId_idx" ON "FamilyTeacherAccess"("centerId");

-- CreateIndex
CREATE INDEX "FamilyTeacherAccess_teacherUserId_idx" ON "FamilyTeacherAccess"("teacherUserId");

-- CreateIndex
CREATE UNIQUE INDEX "FamilyTeacherAccess_accessId_teacherUserId_key" ON "FamilyTeacherAccess"("accessId", "teacherUserId");

-- CreateIndex
CREATE INDEX "TeacherStudentContact_phone_idx" ON "TeacherStudentContact"("phone");

-- CreateIndex
CREATE INDEX "TeacherStudentContact_parentPhone_idx" ON "TeacherStudentContact"("parentPhone");

-- CreateIndex
CREATE INDEX "TeacherStudentContact_parentAltPhone_idx" ON "TeacherStudentContact"("parentAltPhone");

-- AddForeignKey
ALTER TABLE "FamilyTeacherAccess" ADD CONSTRAINT "FamilyTeacherAccess_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyTeacherAccess" ADD CONSTRAINT "FamilyTeacherAccess_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "FamilyAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyTeacherAccess" ADD CONSTRAINT "FamilyTeacherAccess_teacherUserId_fkey" FOREIGN KEY ("teacherUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written from here on.

-- 0. The names on a teacher's copy, folded for search by the one function every
--    name goes through (D-AA14-2), and the rows that are there already: the trigger
--    computes the value, and only the new column changes.
CREATE TRIGGER "TeacherStudentContact_name_search"
  BEFORE INSERT OR UPDATE OF "firstName", "lastName", "firstNameAr", "lastNameAr", "nameSearch" ON "TeacherStudentContact"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_name_search();
UPDATE "TeacherStudentContact" SET "nameSearch" = '';

-- 1. A record is private, or was once: never both (D-ADD7-14).
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_private_or_ended"
  CHECK ("privateAt" IS NULL OR "privateEndedAt" IS NULL);

-- 2. It stops being private only when the branch holds a contact of its own,
--    written by the same statement (D-ADD7-13), and it is said when.
CREATE OR REPLACE FUNCTION public.kayedu_private_ends() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."privateEndedAt" IS NULL THEN
    RAISE EXCEPTION 'StudentProfile: when a student stops being private is kept (D-ADD7-14)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."phone" IS NULL AND NEW."email" IS NULL AND NEW."parentPhone" IS NULL AND NEW."parentAltPhone" IS NULL THEN
    RAISE EXCEPTION 'StudentProfile: a private student becomes the branch''s with a contact of the branch''s own (D-ADD7-13)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "StudentProfile_private_ends"
  BEFORE UPDATE OF "privateAt" ON "StudentProfile"
  FOR EACH ROW WHEN (OLD."privateAt" IS NOT NULL AND NEW."privateAt" IS NULL)
  EXECUTE FUNCTION public.kayedu_private_ends();

-- 3. A way in through a teacher's number (D-ADD7-4): which number, all or nothing;
--    a row that opens nothing is deleted, not kept; it sits beside a parent's row of
--    the same branch, never one the branch closed; and it goes when the branch
--    closes it, so a later code does not bring it back.
ALTER TABLE "FamilyTeacherAccess" ADD CONSTRAINT "FamilyTeacherAccess_way_check"
  CHECK (
    ("numberField" IS NULL) = ("phoneAt" IS NULL)
    AND ("numberField" IS NOT NULL OR "numberWrittenAt" IS NULL)
    AND ("numberField" IS NULL OR "numberField" IN ('parentPhone', 'parentAltPhone'))
    AND ("phoneAt" IS NOT NULL OR "answeredAt" IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION public.kayedu_family_teacher_access() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "FamilyAccess" a WHERE a."id" = NEW."accessId" AND a."centerId" = NEW."centerId" AND a."removedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'FamilyTeacherAccess: not a parent of this branch, or one it removed (D-ADD7-4)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "FamilyTeacherAccess_same_branch"
  BEFORE INSERT OR UPDATE OF "accessId", "centerId" ON "FamilyTeacherAccess"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_family_teacher_access();

CREATE OR REPLACE FUNCTION public.kayedu_family_access_removed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "FamilyTeacherAccess" WHERE "accessId" = NEW."id";
  RETURN NULL;
END $$;

CREATE TRIGGER "FamilyAccess_removed_teacher_ways"
  AFTER UPDATE OF "removedAt" ON "FamilyAccess"
  FOR EACH ROW WHEN (NEW."removedAt" IS NOT NULL)
  EXECUTE FUNCTION public.kayedu_family_access_removed();

-- 4. THE DOOR (D-ADD7-2). The one file that reads "TeacherStudentContact" is the
--    teacher's (lib/db/private-contacts.ts), and nothing a branch opens reaches it.
--    What the rest of the app may know of these numbers is answered here, with ids
--    and moments, never with a number, an email or a name: a caller brings a number
--    and learns whose record it is written for.
--    `asks`: it may ask "Is this you?" and open the record to a parent — its teacher
--    still teaches there, and it was written while they might (`numbersAsk`).
CREATE OR REPLACE FUNCTION public.kayedu_private_numbers(p_phone text, p_center text DEFAULT NULL)
RETURNS TABLE ("centerId" text, "studentProfileId" text, "teacherUserId" text, "field" text, "writtenAt" timestamp(3), "asks" boolean)
LANGUAGE sql STABLE AS $$
  SELECT c."centerId", c."studentProfileId", c."teacherUserId", n."field", n."writtenAt",
         c."numbersAsk" AND EXISTS (
           SELECT 1 FROM "Membership" m
           WHERE m."centerId" = c."centerId" AND m."userId" = c."teacherUserId" AND m."role" = 'TEACHER' AND m."active"
         )
  FROM "TeacherStudentContact" c
  JOIN "StudentProfile" p ON p."id" = c."studentProfileId" AND p."centerId" = c."centerId" AND p."privateAt" IS NOT NULL
  JOIN "PrivateStudentTeacher" t ON t."studentProfileId" = p."id" AND t."teacherUserId" = c."teacherUserId"
  CROSS JOIN LATERAL (VALUES
    ('phone', c."phone", c."phoneWrittenAt"),
    ('parentPhone', c."parentPhone", c."parentPhoneWrittenAt"),
    ('parentAltPhone', c."parentAltPhone", c."parentAltPhoneWrittenAt")
  ) AS n("field", "number", "writtenAt")
  WHERE (c."phone" = p_phone OR c."parentPhone" = p_phone OR c."parentAltPhone" = p_phone)
    AND n."number" = p_phone
    AND (p_center IS NULL OR c."centerId" = p_center)
$$;

--    Whether this teacher keeps a contact of their own for one of these students of
--    a branch: yes or no, for the notice about a cancelled or moved session.
CREATE OR REPLACE FUNCTION public.kayedu_keeps_contact(p_center text, p_teacher text, p_students text[])
RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "TeacherStudentContact" c
    WHERE c."centerId" = p_center AND c."teacherUserId" = p_teacher AND c."studentProfileId" = ANY(p_students)
      AND (c."phone" IS NOT NULL OR c."parentPhone" IS NOT NULL)
  )
$$;

-- 5. Row-level security, as every table, and functions nobody else may run.
ALTER TABLE "FamilyTeacherAccess" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['kayedu_private_ends()', 'kayedu_family_teacher_access()', 'kayedu_family_access_removed()',
                            'kayedu_private_numbers(text, text)', 'kayedu_keeps_contact(text, text, text[])'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 6. The payload CHECK, re-stated (ADD6's, plus the two kinds above). The kinds are
--    compared as text, because a new enum value cannot be used in the transaction
--    that adds it.
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey' - 'day' - 'level' - 'count',
      '$.* ? (@.type() != "string" || !(@ like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"))'
    )
    AND (
      ("payload" -> 'access') IS NULL
      OR (
        "kind"::text = 'ACCESS_CHANGED'
        AND ("payload" ->> 'access') IN ('OWNER', 'MANAGER', 'RECEPTIONIST', 'ACCOUNTANT', 'TEACHER', 'removed')
      )
    )
    AND (
      ("payload" -> 'yearKey') IS NULL
      OR (
        "kind"::text = 'GRADE_YEAR_END'
        AND jsonb_typeof("payload" -> 'yearKey') = 'string'
        AND ("payload" ->> 'yearKey') ~ '^[0-9]{4}$'
      )
    )
    AND (
      ("payload" -> 'day') IS NULL
      OR (
        "kind"::text IN (
          'BILLING_ORG_DUE_SOON', 'BILLING_ORG_OVERDUE', 'BILLING_PREMIUM_DUE_SOON', 'BILLING_PREMIUM_OVERDUE',
          'SUBSCRIPTION_DUE_SOON', 'SUBSCRIPTION_OVERDUE', 'PREMIUM_ENDING_SOON', 'PREMIUM_ENDED',
          'PHONE_CODES_USED'
        )
        AND jsonb_typeof("payload" -> 'day') = 'string'
        AND ("payload" ->> 'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      )
    )
    AND (
      ("payload" -> 'level') IS NULL
      OR (
        "kind"::text = 'PHONE_CODES_USED'
        AND jsonb_typeof("payload" -> 'level') = 'string'
        AND ("payload" ->> 'level') IN ('50', '80', '100')
      )
    )
    AND (
      "kind"::text <> 'PHONE_CODES_USED'
      OR (("payload" -> 'day') IS NOT NULL AND ("payload" -> 'level') IS NOT NULL
          AND ("payload" - 'day' - 'level') = '{}'::jsonb AND "centerId" IS NULL)
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED'
      OR (("payload" -> 'studentUserId') IS NOT NULL AND ("payload" - 'studentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'FAMILY_AUTO_LINKED_STUDENT'
      OR (("payload" -> 'parentUserId') IS NOT NULL AND ("payload" - 'parentUserId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'WORKSPACE_JOINED'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" - 'studentProfileId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'ASSESSMENT_GRADED'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('REQUEST_CHANGES_PROPOSED', 'REQUEST_NEEDS_REVIEW', 'REQUEST_TEACHER_DECLINED', 'REQUEST_EXPIRED',
                             'REQUEST_APPROVED', 'REQUEST_DECLINED')
      OR (("payload" -> 'requestId') IS NOT NULL AND ("payload" - 'requestId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('TEACHER_ADDED_TO_CLASS', 'TEACHER_REMOVED_FROM_CLASS')
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" -> 'classGroupId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId' - 'classGroupId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'TEACHER_ADDED_TO_SESSION'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'TEACHER_REGISTERED_STUDENT'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'studentProfileId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'studentProfileId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CLASS_REMOVED'
      OR (("payload" -> 'classGroupId') IS NOT NULL AND ("payload" - 'classGroupId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'EXAM_TIMES_KEPT'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'assessmentId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('CHILD_ABSENT', 'CHILD_SESSION_CANCELLED')
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CHILD_SESSION_MOVED'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" -> 'newSessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'sessionId' - 'newSessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'CHILD_NOTEBOOK_NOT_DONE'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'homeworkId') IS NOT NULL
          AND ("payload" -> 'sessionId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'homeworkId' - 'sessionId') = '{}'::jsonb)
    )
    AND (
      "kind"::text NOT IN ('CHILD_HOMEWORK_MISSED', 'CHILD_RESULT_OUT')
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'assessmentId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'ASSESSMENT_CLOSED'
      OR (("payload" -> 'assessmentId') IS NOT NULL AND ("payload" - 'assessmentId') = '{}'::jsonb)
    )
    AND (
      "kind"::text <> 'REQUIRED_ENTRY_CLOSED'
      OR (("payload" -> 'sessionId') IS NOT NULL AND ("payload" - 'sessionId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    -- ADD6: how many students, a number of 1 to 999 in the one kind that says it.
    AND (
      ("payload" -> 'count') IS NULL
      OR (
        "kind"::text = 'TEACHER_BROUGHT_STUDENTS'
        AND jsonb_typeof("payload" -> 'count') = 'string'
        AND ("payload" ->> 'count') ~ '^[1-9][0-9]{0,2}$'
      )
    )
    AND (
      "kind"::text <> 'TEACHER_BROUGHT_STUDENTS'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'count') IS NOT NULL
          AND (("payload" -> 'classGroupId') IS NULL) <> (("payload" -> 'sessionId') IS NULL)
          AND ("payload" - 'teacherUserId' - 'count' - 'classGroupId' - 'sessionId') = '{}'::jsonb
          AND "centerId" IS NOT NULL)
    )
    AND (
      "kind"::text <> 'TEACHER_LINK_USED'
      OR (("payload" -> 'teacherUserId') IS NOT NULL AND ("payload" -> 'classGroupId') IS NOT NULL
          AND ("payload" - 'teacherUserId' - 'classGroupId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    AND (
      "kind"::text <> 'STUDENT_JOINED_BY_LINK'
      OR (("payload" -> 'studentProfileId') IS NOT NULL AND ("payload" -> 'classGroupId') IS NOT NULL
          AND ("payload" - 'studentProfileId' - 'classGroupId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    -- ADD7: a session the branch cancelled or moved, told to a teacher who keeps a contact of their own there.
    AND (
      "kind"::text <> 'OWN_STUDENTS_SESSION_CANCELLED'
      OR (("payload" -> 'sessionId') IS NOT NULL AND ("payload" - 'sessionId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    AND (
      "kind"::text <> 'OWN_STUDENTS_SESSION_MOVED'
      OR (("payload" -> 'sessionId') IS NOT NULL AND ("payload" -> 'newSessionId') IS NOT NULL
          AND ("payload" - 'sessionId' - 'newSessionId') = '{}'::jsonb AND "centerId" IS NOT NULL)
    )
    -- A notice about a child always names its branch: the row's own centerId is
    -- half of what decides whether the parent may still see it.
    AND ("centerId" IS NOT NULL OR "kind"::text NOT LIKE 'CHILD\_%')
  );
