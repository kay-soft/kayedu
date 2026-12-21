-- AA11 (T46, D-AA11) — essay questions with manual grading, points or percent
-- results, one essay word limit per assessment.
--
-- 1. Three enums: AssessmentQuestionKind (MULTIPLE_CHOICE | ESSAY),
--    AssessmentScoreMode (PERCENT | POINTS), AssessmentGradingStatus
--    (NOT_NEEDED | PENDING | GRADED).
-- 2. Assessment.scoreMode (default PERCENT) and Assessment.essayWordLimit
--    (default 200, CHECK 1–2000).
-- 3. AssessmentQuestion.kind (default MULTIPLE_CHOICE). "An essay has no
--    options" is the writer's rule (lib/assessments.ts `draftErrors`) — a
--    CHECK cannot read another table.
-- 4. AssessmentAnswer: text (the essay answer, CHECK ≤ 20,000 characters; the
--    word limit is counted on the server), gradedPoints (CHECK ≥ 0; ≤ the
--    question's points is the writer's rule), gradedBy, gradedAt, feedback
--    (CHECK ≤ 1,000 characters).
-- 5. AssessmentAttempt: gradingStatus (default NOT_NEEDED), autoScore,
--    gradedAt, gradedBy. CHECK: PENDING is a final attempt with no score yet;
--    GRADED is a final attempt with its score and its stamps.
-- 6. NotificationKind ASSESSMENT_GRADED, and the payload CHECK re-stated with
--    it: exactly {assessmentId}. The new value is compared as text, so nothing
--    here uses it in the transaction that added it.
-- 7. Backfill (data): every finalised attempt gets autoScore = score. Every
--    existing row keeps the defaults — kind MULTIPLE_CHOICE, scoreMode
--    PERCENT, essayWordLimit 200, gradingStatus NOT_NEEDED. Checked read-only
--    first: no finalised attempt has a null score (staging 8 of 8, dev 9 of 9
--    scored), so every CHECK holds on the existing rows.
--
-- Generated part: `prisma migrate diff --from-url <staging DIRECT_URL>
-- --to-schema-datamodel prisma/schema.prisma --script` (read-only, no shadow
-- database; it held no DROP INDEX to remove). Additive only: no table,
-- column, index or trigger is dropped.

-- CreateEnum
CREATE TYPE "AssessmentQuestionKind" AS ENUM ('MULTIPLE_CHOICE', 'ESSAY');

-- CreateEnum
CREATE TYPE "AssessmentScoreMode" AS ENUM ('PERCENT', 'POINTS');

-- CreateEnum
CREATE TYPE "AssessmentGradingStatus" AS ENUM ('NOT_NEEDED', 'PENDING', 'GRADED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'ASSESSMENT_GRADED';

-- AlterTable
ALTER TABLE "Assessment" ADD COLUMN     "essayWordLimit" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "scoreMode" "AssessmentScoreMode" NOT NULL DEFAULT 'PERCENT';

-- AlterTable
ALTER TABLE "AssessmentAnswer" ADD COLUMN     "feedback" TEXT,
ADD COLUMN     "gradedAt" TIMESTAMP(3),
ADD COLUMN     "gradedBy" TEXT,
ADD COLUMN     "gradedPoints" INTEGER,
ADD COLUMN     "text" TEXT;

-- AlterTable
ALTER TABLE "AssessmentAttempt" ADD COLUMN     "autoScore" INTEGER,
ADD COLUMN     "gradedAt" TIMESTAMP(3),
ADD COLUMN     "gradedBy" TEXT,
ADD COLUMN     "gradingStatus" "AssessmentGradingStatus" NOT NULL DEFAULT 'NOT_NEEDED';

-- AlterTable
ALTER TABLE "AssessmentQuestion" ADD COLUMN     "kind" "AssessmentQuestionKind" NOT NULL DEFAULT 'MULTIPLE_CHOICE';

-- 7. Backfill: the multiple-choice points of every finalised attempt are its
--    frozen score (no essay existed before AA11).
UPDATE "AssessmentAttempt" SET "autoScore" = "score" WHERE "submittedAt" IS NOT NULL;

-- 2. One word limit per assessment.
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_essay_word_limit_check"
  CHECK ("essayWordLimit" BETWEEN 1 AND 2000);

-- 4. An essay answer and its mark.
ALTER TABLE "AssessmentAnswer" ADD CONSTRAINT "AssessmentAnswer_text_length_check"
  CHECK ("text" IS NULL OR char_length("text") <= 20000);
ALTER TABLE "AssessmentAnswer" ADD CONSTRAINT "AssessmentAnswer_graded_points_check"
  CHECK ("gradedPoints" IS NULL OR "gradedPoints" >= 0);
ALTER TABLE "AssessmentAnswer" ADD CONSTRAINT "AssessmentAnswer_feedback_length_check"
  CHECK ("feedback" IS NULL OR char_length("feedback") <= 1000);

-- 5. PENDING waits for its mark with no score; GRADED carries its score and who
--    finished or last corrected it.
ALTER TABLE "AssessmentAttempt" ADD CONSTRAINT "AssessmentAttempt_grading_check"
  CHECK (
    ("gradingStatus" <> 'PENDING' OR ("submittedAt" IS NOT NULL AND "score" IS NULL))
    AND (
      "gradingStatus" <> 'GRADED'
      OR ("submittedAt" IS NOT NULL AND "score" IS NOT NULL AND "gradedAt" IS NOT NULL AND "gradedBy" IS NOT NULL)
    )
  );

-- 6. The payload CHECK, re-stated (AA10's, plus ASSESSMENT_GRADED). Every value
--    is still a uuid string (ids only, D-20). An ASSESSMENT_GRADED notice
--    carries exactly {assessmentId}. No row of the kind can exist yet (the
--    value is new).
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_payload_ids_only_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payload_ids_only_check"
  CHECK (
    jsonb_typeof("payload") = 'object'
    AND NOT jsonb_path_exists(
      "payload" - 'access' - 'yearKey' - 'day',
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
          'SUBSCRIPTION_DUE_SOON', 'SUBSCRIPTION_OVERDUE', 'PREMIUM_ENDING_SOON', 'PREMIUM_ENDED'
        )
        AND jsonb_typeof("payload" -> 'day') = 'string'
        AND ("payload" ->> 'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      )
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
  );
