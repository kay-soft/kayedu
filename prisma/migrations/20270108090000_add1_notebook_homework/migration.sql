-- ADD1 (D-ADD1) — notebook homework: given in a class session, checked in the
-- class's next one.
-- Additive: one enum, two tables, and one new permission row for the Owner and
-- the Manager of each existing branch. No existing row or column is changed.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only; the DROP INDEX lines of the
-- hand-written indexes are left out).

-- CreateEnum
CREATE TYPE "NotebookMark" AS ENUM ('DONE', 'PARTLY', 'NOT_DONE');

-- CreateTable
CREATE TABLE "NotebookHomework" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "givenBy" TEXT NOT NULL,
    "givenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotebookHomework_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotebookHomeworkMark" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "homeworkId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "status" "NotebookMark" NOT NULL,
    "markedBy" TEXT NOT NULL,
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotebookHomeworkMark_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NotebookHomework_sessionId_key" ON "NotebookHomework"("sessionId");

-- CreateIndex
CREATE INDEX "NotebookHomework_centerId_idx" ON "NotebookHomework"("centerId");

-- CreateIndex
CREATE INDEX "NotebookHomeworkMark_centerId_idx" ON "NotebookHomeworkMark"("centerId");

-- CreateIndex
CREATE INDEX "NotebookHomeworkMark_studentProfileId_idx" ON "NotebookHomeworkMark"("studentProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "NotebookHomeworkMark_homeworkId_studentProfileId_key" ON "NotebookHomeworkMark"("homeworkId", "studentProfileId");

-- AddForeignKey
ALTER TABLE "NotebookHomework" ADD CONSTRAINT "NotebookHomework_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotebookHomework" ADD CONSTRAINT "NotebookHomework_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotebookHomeworkMark" ADD CONSTRAINT "NotebookHomeworkMark_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotebookHomeworkMark" ADD CONSTRAINT "NotebookHomeworkMark_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "NotebookHomework"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotebookHomeworkMark" ADD CONSTRAINT "NotebookHomeworkMark_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written from here on.

-- 1. The text is 1 to 500 characters: no homework is no row.
ALTER TABLE "NotebookHomework" ADD CONSTRAINT "NotebookHomework_text_check"
  CHECK (char_length("text") <= 500 AND char_length(btrim("text")) > 0);

-- 2. Row-level security, as every table (the app reads as the owner; anon and
--    authenticated read nothing).
ALTER TABLE "NotebookHomework" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotebookHomeworkMark" ENABLE ROW LEVEL SECURITY;

-- 3. The new permission "Check homework", on for the Owner and the Manager at
--    every existing branch, as at a new one (lib/auth/permissions.ts
--    DEFAULT_ROLE_GRANTS; D-ADD1-4). A Receptionist has none until the Owner
--    switches it on. A private workspace has no matrix. ON CONFLICT keeps a
--    branch's own row.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", r."role"::"Role", 'homework.check', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES ('OWNER'), ('MANAGER')) AS r("role")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
