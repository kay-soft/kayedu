-- ADD6 (D-ADD6) — a teacher's private students: the wall.
-- Additive: one value on "ChangeRequestType", three on "NotificationKind", one
-- column on "Membership" (false for everybody), one nullable column on
-- "StudentProfile" (NULL: no student who is there becomes private), two tables,
-- the trigger of the registration links stated again, and the notice payload CHECK
-- stated again with the new kinds. No row is changed by a statement here. A row of
-- a new kind, type or table is written only by the code that comes with this.
--
-- Generated part: `prisma migrate diff --from-url <every migration before this
-- one> --to-schema-datamodel prisma/schema.prisma --script` (read-only).

-- AlterEnum
ALTER TYPE "ChangeRequestType" ADD VALUE 'BRING_STUDENTS';

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_BROUGHT_STUDENTS';
ALTER TYPE "NotificationKind" ADD VALUE 'TEACHER_LINK_USED';
ALTER TYPE "NotificationKind" ADD VALUE 'STUDENT_JOINED_BY_LINK';

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "bringsPrivateStudents" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "privateAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PrivateStudentTeacher" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "teacherUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrivateStudentTeacher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherStudentContact" (
    "id" TEXT NOT NULL,
    "teacherUserId" TEXT NOT NULL,
    "centerId" TEXT,
    "studentProfileId" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "firstNameAr" TEXT,
    "lastNameAr" TEXT,
    "phone" TEXT,
    "altPhone" TEXT,
    "email" TEXT,
    "parentFirstName" TEXT,
    "parentLastName" TEXT,
    "parentFirstNameAr" TEXT,
    "parentLastNameAr" TEXT,
    "parentPhone" TEXT,
    "parentAltPhone" TEXT,
    "phoneWrittenAt" TIMESTAMP(3),
    "parentPhoneWrittenAt" TIMESTAMP(3),
    "parentAltPhoneWrittenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherStudentContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PrivateStudentTeacher_centerId_teacherUserId_idx" ON "PrivateStudentTeacher"("centerId", "teacherUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PrivateStudentTeacher_studentProfileId_teacherUserId_key" ON "PrivateStudentTeacher"("studentProfileId", "teacherUserId");

-- CreateIndex
CREATE INDEX "TeacherStudentContact_centerId_phone_idx" ON "TeacherStudentContact"("centerId", "phone");

-- CreateIndex
CREATE INDEX "TeacherStudentContact_studentProfileId_idx" ON "TeacherStudentContact"("studentProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherStudentContact_teacherUserId_studentProfileId_key" ON "TeacherStudentContact"("teacherUserId", "studentProfileId");

-- AddForeignKey
ALTER TABLE "PrivateStudentTeacher" ADD CONSTRAINT "PrivateStudentTeacher_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrivateStudentTeacher" ADD CONSTRAINT "PrivateStudentTeacher_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrivateStudentTeacher" ADD CONSTRAINT "PrivateStudentTeacher_teacherUserId_fkey" FOREIGN KEY ("teacherUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherStudentContact" ADD CONSTRAINT "TeacherStudentContact_teacherUserId_fkey" FOREIGN KEY ("teacherUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherStudentContact" ADD CONSTRAINT "TeacherStudentContact_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherStudentContact" ADD CONSTRAINT "TeacherStudentContact_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written from here on.

-- 1. THE WALL (D-ADD6-3). While a record is private, the branch's row holds no
--    contact at all: a writer that forgets it is refused here, not only in code.
ALTER TABLE "StudentProfile" ADD CONSTRAINT "StudentProfile_private_no_contact"
  CHECK (
    "privateAt" IS NULL
    OR ("email" IS NULL AND "phone" IS NULL AND "altPhone" IS NULL
        AND "parentFirstName" IS NULL AND "parentLastName" IS NULL
        AND "parentFirstNameAr" IS NULL AND "parentLastNameAr" IS NULL
        AND "parentPhone" IS NULL AND "parentAltPhone" IS NULL)
  );

-- 2. What a CHECK cannot read. A private record: only at a branch, only from its
--    first moment (an ordinary student never becomes one), and the person behind it
--    holds no contact of their own while they have no login. An account's own phone
--    is the account's: the code never shows it to the branch (docs/02 §21).
CREATE OR REPLACE FUNCTION public.kayedu_private_student() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."privateAt" IS NULL THEN
    RAISE EXCEPTION 'StudentProfile: a student of the branch does not become a private one (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'BRANCH') THEN
    RAISE EXCEPTION 'StudentProfile: only a branch has private students (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "User" u
    WHERE u."id" = NEW."userId" AND u."authId" IS NULL
      AND (u."email" IS NOT NULL OR u."phone" IS NOT NULL OR u."altPhone" IS NOT NULL
           OR u."contactPhone" IS NOT NULL OR u."pendingPhone" IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'StudentProfile: the person behind a private student holds a contact (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "StudentProfile_private_student"
  BEFORE INSERT OR UPDATE OF "privateAt", "userId", "centerId" ON "StudentProfile"
  FOR EACH ROW WHEN (NEW."privateAt" IS NOT NULL)
  EXECUTE FUNCTION public.kayedu_private_student();

CREATE OR REPLACE FUNCTION public.kayedu_private_student_person() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "StudentProfile" p WHERE p."userId" = NEW."id" AND p."privateAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'User: a contact cannot be written on the person behind a private student (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "User_private_student_person"
  BEFORE UPDATE OF "authId", "email", "phone", "altPhone", "contactPhone", "pendingPhone" ON "User"
  FOR EACH ROW WHEN (
    NEW."authId" IS NULL
    AND (NEW."email" IS NOT NULL OR NEW."phone" IS NOT NULL OR NEW."altPhone" IS NOT NULL
         OR NEW."contactPhone" IS NOT NULL OR NEW."pendingPhone" IS NOT NULL)
  )
  EXECUTE FUNCTION public.kayedu_private_student_person();

-- 3. Whose private student: only of a private record, at its own branch. A
--    teacher's own copy of a contact names a record of the branch it names.
CREATE OR REPLACE FUNCTION public.kayedu_private_student_teacher() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "StudentProfile" p
    WHERE p."id" = NEW."studentProfileId" AND p."centerId" = NEW."centerId" AND p."privateAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'PrivateStudentTeacher: not a private student of this branch (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "PrivateStudentTeacher_private_only"
  BEFORE INSERT OR UPDATE OF "centerId", "studentProfileId" ON "PrivateStudentTeacher"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_private_student_teacher();

CREATE OR REPLACE FUNCTION public.kayedu_teacher_student_contact() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "StudentProfile" p JOIN "Center" c ON c."id" = p."centerId"
    WHERE p."id" = NEW."studentProfileId" AND p."centerId" = NEW."centerId" AND c."kind" = 'BRANCH'
  ) THEN
    RAISE EXCEPTION 'TeacherStudentContact: not a student of this branch (D-ADD6-3)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- On INSERT only: the ids become NULL when the student or the branch goes, and the
-- teacher keeps the contact.
CREATE TRIGGER "TeacherStudentContact_branch_record"
  BEFORE INSERT ON "TeacherStudentContact"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_teacher_student_contact();

-- When each number was written, by the branch records' own function (GO2): the
-- three columns have the same names on both tables.
CREATE TRIGGER "TeacherStudentContact_phone_written"
  BEFORE INSERT OR UPDATE OF "phone", "parentPhone", "parentAltPhone", "phoneWrittenAt", "parentPhoneWrittenAt", "parentAltPhoneWrittenAt" ON "TeacherStudentContact"
  FOR EACH ROW EXECUTE FUNCTION public.kayedu_profile_phone_written();

-- 4. A registration link (AA10) lives in a PERSONAL workspace, as before — or
--    (D-ADD6-8) at a branch, for a class, made by that class's own teacher while the
--    branch lets them bring their own students. Never for a branch's session.
--    Whether it still works is asked again by the code each time it is opened.
CREATE OR REPLACE FUNCTION public.kayedu_workspace_join_link_personal_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Center" c WHERE c."id" = NEW."centerId" AND c."kind" = 'PERSONAL')
     AND NOT EXISTS (
       SELECT 1 FROM "ClassGroup" g
       JOIN "Membership" m ON m."userId" = g."teacherId" AND m."centerId" = g."centerId"
       WHERE g."id" = NEW."classGroupId" AND g."centerId" = NEW."centerId"
         AND g."teacherId" = NEW."createdByUserId" AND NEW."sessionId" IS NULL
         AND m."role" = 'TEACHER' AND m."active" AND m."bringsPrivateStudents"
     ) THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: only a PERSONAL workspace, or a class of a teacher who brings private students, has registration links (D-AA10, D-ADD6-8)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."classGroupId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "ClassGroup" g WHERE g."id" = NEW."classGroupId" AND g."centerId" = NEW."centerId") THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: the class is not this workspace''s (D-AA10)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sessionId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "Session" s WHERE s."id" = NEW."sessionId" AND s."centerId" = NEW."centerId") THEN
    RAISE EXCEPTION 'WorkspaceJoinLink: the session is not this workspace''s (D-AA10)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 5. Row-level security, as every table (the app reads as the owner; anon and
--    authenticated read nothing), and functions nobody else may run.
ALTER TABLE "PrivateStudentTeacher" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeacherStudentContact" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  fn text;
  api_role text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['kayedu_private_student', 'kayedu_private_student_person', 'kayedu_private_student_teacher',
                            'kayedu_teacher_student_contact', 'kayedu_workspace_join_link_personal_only'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC', fn);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM %I', fn, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 6. The payload CHECK, re-stated (ADD5's, plus the three kinds above). The kinds are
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
    -- A notice about a child always names its branch: the row's own centerId is
    -- half of what decides whether the parent may still see it.
    AND ("centerId" IS NOT NULL OR "kind"::text NOT LIKE 'CHILD\_%')
  );
