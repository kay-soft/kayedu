import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";

import { writeAuditRow } from "../../lib/db/audit-row.ts";
import { setClassCoverKey, setTeacherPhotoKey } from "../../lib/db/media.ts";
import { setCenterLogoPath } from "../../lib/db/platform.ts";
import { readRasterImage, storeTeacherPhoto, uploadCenterLogo, uploadClassCover, uploadStudentPhoto } from "../../lib/db/storage.ts";
import { mediaUploadsEnabled } from "../../lib/media.ts";
import { storageConfigured, storageDescription } from "../../lib/storage/index.ts";
import { MAX_PHOTO_BYTES } from "../../lib/storage-paths.ts";
import { DEV_Z_MEDIA } from "./plan.ts";

/**
 * Z2 (D-Z02) — the seed's placeholder images (`DEV_Z_MEDIA`): two branch
 * logos, four teacher photos, two class covers, two student photos.
 *
 * The bytes go through the app's own upload path — `lib/db/storage.ts` (typed
 * by their bytes, size-capped, keyed under the branch, then `storage()`:
 * Cloudinary or Supabase). The key and its audit row then commit together,
 * with the same action names and id-and-flag payloads the screens write
 * (`center.logo.update`, `teacher.photo.update`, `classGroup.cover.update`,
 * `student.photo.update`), as the branch's acting staff member. The logo's
 * and the student photo's own writers are Server Actions the seed cannot call,
 * so their two writes are repeated here (as Y24 did for Y9's requests).
 *
 * Skipped with one line when storage is not configured, uploads are off
 * (`MEDIA_UPLOADS_ENABLED`) or the database is local (a local seed must not
 * write to the dev media folder). Resumable: a row that already has a key is
 * left alone, so a re-run uploads nothing.
 */

export type MediaBranch = {
  key: string;
  centerId: string;
  actorId: string;
  teacherIds: Record<string, string>;
  classes: { key: string; id: string }[];
  students: { key: string; profileId: string }[];
};

const MEDIA_DIR = new URL("./media/", import.meta.url);

function placeholder(name: string): File {
  const path = join(MEDIA_DIR.pathname.replace(/^\/([A-Za-z]:)/, "$1"), name);
  return new File([readFileSync(path)], name, { type: "image/png" });
}

export async function seedMedia(options: {
  prisma: PrismaClient;
  line: (text: string) => void;
  local: boolean;
  branches: MediaBranch[];
}): Promise<void> {
  const { prisma, line, branches } = options;
  line("\n■ Placeholder images (Z2)");
  if (options.local) return line("  skipped: local database (it would write to the dev media folder)");
  if (!storageConfigured()) return line("  skipped: no file storage configured (Cloudinary or Supabase)");
  if (!mediaUploadsEnabled()) return line("  skipped: MEDIA_UPLOADS_ENABLED is not true");
  line(`  storage: ${storageDescription()}`);

  const branch = (key: string) => {
    const found = branches.find((candidate) => candidate.key === key);
    if (!found) throw new Error(`Placeholder images: branch ${key} is not seeded`);
    return found;
  };
  let uploaded = 0;
  let kept = 0;

  for (const item of DEV_Z_MEDIA.logos) {
    const { centerId, actorId } = branch(item.branch);
    const center = await prisma.center.findUniqueOrThrow({ where: { id: centerId }, select: { logoPath: true } });
    if (center.logoPath) {
      kept++;
      continue;
    }
    const stored = await uploadCenterLogo(centerId, placeholder(item.file));
    if (!stored.ok) throw new Error(`Logo ${item.branch}: ${stored.error}`);
    await prisma.$transaction(async (tx) => {
      await setCenterLogoPath(tx, centerId, stored.path);
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actorId,
        action: "center.logo.update",
        entityType: "Center",
        entityId: centerId,
        before: { hadLogo: false },
        after: { hasLogo: true },
      });
    });
    uploaded++;
  }

  for (const item of DEV_Z_MEDIA.teacherPhotos) {
    const { centerId, actorId, teacherIds } = branch(item.branch);
    const userId =
      "key" in item.teacher
        ? teacherIds[item.teacher.key]
        : (await prisma.user.findUnique({ where: { email: item.teacher.email }, select: { id: true } }))?.id;
    const membership = userId
      ? await prisma.membership.findFirst({ where: { centerId, userId, role: "TEACHER" }, select: { id: true, photoKey: true } })
      : null;
    if (!membership) {
      line(`  ${item.file} at ${item.branch}: no teacher membership there — skipped`);
      continue;
    }
    if (membership.photoKey) {
      kept++;
      continue;
    }
    const image = await readRasterImage(placeholder(item.file), MAX_PHOTO_BYTES);
    if (!image.ok) throw new Error(`Teacher photo ${item.file}: ${image.error}`);
    const stored = await storeTeacherPhoto(centerId, membership.id, image);
    if (!stored.ok) throw new Error(`Teacher photo ${item.file}: ${stored.error}`);
    await prisma.$transaction(async (tx) => {
      await setTeacherPhotoKey(tx, centerId, membership.id, stored.path);
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actorId,
        action: "teacher.photo.update",
        entityType: "Membership",
        entityId: membership.id,
        before: { hadPhoto: false },
        after: { hasPhoto: true, by: "branch" },
      });
    });
    uploaded++;
  }

  for (const item of DEV_Z_MEDIA.covers) {
    const { centerId, actorId, classes } = branch(item.branch);
    const classGroupId = classes.find((row) => row.key === item.classKey)?.id;
    if (!classGroupId) throw new Error(`Class cover: class ${item.classKey} is not seeded`);
    const row = await prisma.classGroup.findFirstOrThrow({ where: { id: classGroupId, centerId }, select: { coverKey: true } });
    if (row.coverKey) {
      kept++;
      continue;
    }
    const stored = await uploadClassCover(centerId, classGroupId, placeholder(item.file));
    if (!stored.ok) throw new Error(`Class cover ${item.classKey}: ${stored.error}`);
    await prisma.$transaction(async (tx) => {
      await setClassCoverKey(tx, centerId, classGroupId, stored.path);
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actorId,
        action: "classGroup.cover.update",
        entityType: "ClassGroup",
        entityId: classGroupId,
        before: { hadCover: false },
        after: { hasCover: true, by: "branch" },
      });
    });
    uploaded++;
  }

  for (const item of DEV_Z_MEDIA.studentPhotos) {
    const { centerId, actorId, students } = branch(item.branch);
    const profileId = students.find((row) => row.key === item.studentKey)?.profileId;
    if (!profileId) throw new Error(`Student photo: student ${item.studentKey} is not seeded`);
    const profile = await prisma.studentProfile.findFirstOrThrow({ where: { id: profileId, centerId }, select: { photoUrl: true } });
    if (profile.photoUrl) {
      kept++;
      continue;
    }
    const stored = await uploadStudentPhoto(centerId, profileId, placeholder(item.file));
    if (!stored.ok) throw new Error(`Student photo ${item.studentKey}: ${stored.error}`);
    await prisma.$transaction(async (tx) => {
      await tx.studentProfile.updateMany({ where: { id: profileId, centerId }, data: { photoUrl: stored.path } });
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actorId,
        action: "student.photo.update",
        entityType: "StudentProfile",
        entityId: profileId,
        before: { hadPhoto: false },
        after: { hasPhoto: true },
      });
    });
    uploaded++;
  }

  line(`  ${uploaded} uploaded, ${kept} already set`);
}
