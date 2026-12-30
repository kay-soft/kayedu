-- ADD3 (D-ADD3) — follow up: when staff said they contacted a student or their
-- parent, and what came of it.
-- Additive: one enum, one table, and one new permission row for the Owner, the
-- Manager and the Receptionist of each existing branch. No existing row or
-- column is changed.
--
-- Generated part: `prisma migrate diff --from-url <staging> --to-schema-datamodel
-- prisma/schema.prisma --script` (read-only).

-- CreateEnum
CREATE TYPE "ContactResult" AS ENUM ('WILL_COME', 'NO_ANSWER', 'STOPPED', 'OTHER');

-- CreateTable
CREATE TABLE "StudentContact" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "result" "ContactResult" NOT NULL,
    "note" TEXT,
    "contactedBy" TEXT NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentContact_centerId_idx" ON "StudentContact"("centerId");

-- CreateIndex
CREATE INDEX "StudentContact_studentProfileId_contactedAt_idx" ON "StudentContact"("studentProfileId", "contactedAt");

-- AddForeignKey
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written from here on.

-- 1. A note is 1 to 300 characters: no note is no text.
ALTER TABLE "StudentContact" ADD CONSTRAINT "StudentContact_note_check"
  CHECK ("note" IS NULL OR (char_length("note") <= 300 AND char_length(btrim("note")) > 0));

-- 2. Row-level security, as every table (the app reads as the owner; anon and
--    authenticated read nothing).
ALTER TABLE "StudentContact" ENABLE ROW LEVEL SECURITY;

-- 3. The new permission "Follow up with students", on for the Owner, the Manager
--    and the Receptionist at every existing branch, as at a new one
--    (lib/auth/permissions.ts DEFAULT_ROLE_GRANTS; D-ADD3-2). A private
--    workspace has no matrix. ON CONFLICT keeps a branch's own row.
INSERT INTO "PermissionGrant" ("id", "centerId", "role", "action", "allowed", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."id", r."role"::"Role", 'student.followUp', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Center" c
CROSS JOIN (VALUES ('OWNER'), ('MANAGER'), ('RECEPTIONIST')) AS r("role")
WHERE c."kind" = 'BRANCH'
ON CONFLICT ("centerId", "role", "action") DO NOTHING;
