import type { Prisma, PrismaClient, Role } from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` exercises this
// module directly, outside the Next.js runtime (same as lib/db/discover.ts).
import { BRANCH_ONLY } from "./center-kind.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { displayName } from "../person-name.ts";

/**
 * A teacher's public profile (Y16, D-Y16) — the reads and the one writer.
 *
 * - **Who it is about:** one teacher's own account. The name is the account's
 *   own first and last name (`User`, the platform-wide default the teacher set
 *   themselves) — never a branch's local record of them, and never a phone or
 *   an email. The bio, the chosen photo and "shown / hidden" are the
 *   teacher's own (`TeacherPublicProfile`); only they write it.
 * - **Where it lists:** the branches the caller may show (Explore: `LISTED_BRANCH`;
 *   Discover, since BUG4: `discoverableBy`) — always `BRANCH_ONLY`, never a
 *   PERSONAL workspace — where the teacher holds an active TEACHER membership. A centre listing
 *   filtered by the teacher's relation, then **one scoped read per branch**
 *   (rule 1); the classes and revisions there are the callers' own reads.
 * - **The photo** is one of the teacher's branch photos (U9, a key per branch):
 *   the one they picked when that branch is shown, else the most recently set
 *   among the shown branches (the key's version stamp). Served by the
 *   per-branch signing route, which re-checks the branch.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const TEACHER: Role = "TEACHER";

export const MAX_BIO_LENGTH = 300;

/** The profile's own settings. No row = shown, no bio, the default photo. */
export type TeacherProfileSettings = {
  visible: boolean;
  bio: string | null;
  photoMembershipId: string | null;
};

/** BUG4 (note 23): why only its own teacher can open a profile — they hid it, or no branch of theirs is listed on Explore. */
export type ProfilePreviewReason = "hidden" | "notListed";

export async function teacherProfileSettings(db: Db, teacherUserId: string): Promise<TeacherProfileSettings> {
  const row = await db.teacherPublicProfile.findUnique({
    where: { userId: teacherUserId },
    select: { visible: true, bio: true, photoMembershipId: true },
  });
  return { visible: row?.visible ?? true, bio: row?.bio ?? null, photoMembershipId: row?.photoMembershipId ?? null };
}

/** Which of these teachers have hidden their profile (links fall back to the per-branch page). */
export async function hiddenTeacherProfiles(db: Db, teacherUserIds: string[]): Promise<Set<string>> {
  if (teacherUserIds.length === 0) return new Set();
  const rows = await db.teacherPublicProfile.findMany({
    where: { userId: { in: teacherUserIds }, visible: false },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

/** The account's own name — the platform-wide default the teacher set (never a branch's local record). */
export async function teacherAccountName(db: Db, teacherUserId: string, locale: string): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { id: teacherUserId },
    select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
  });
  return user ? displayName(user, locale) : null;
}

/**
 * The branches (`centerWhere`: the caller's visibility rule) where this
 * teacher holds an active TEACHER membership — a centre listing, `BRANCH_ONLY`
 * always spread. Ids only; everything else is read per branch.
 */
export async function teacherBranchIds(
  db: Db,
  teacherUserId: string,
  centerWhere: Prisma.CenterWhereInput,
): Promise<string[]> {
  const rows = await db.center.findMany({
    where: {
      ...centerWhere,
      ...BRANCH_ONLY,
      memberships: { some: { userId: teacherUserId, role: TEACHER, active: true } },
    },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  return rows.map((row) => row.id);
}

/** The teacher's membership at one branch: its id and photo key — one scoped read. */
export function teacherMembershipAt(db: Db, centerId: string, teacherUserId: string) {
  return db.membership.findFirst({
    where: scopedWhere(centerId, { userId: teacherUserId, role: TEACHER, active: true }),
    select: { id: true, photoKey: true },
  });
}

/** The version stamp U9 puts in every photo key (base 36 time), for "most recently set". */
function photoVersion(key: string): number {
  const name = key.split("/").pop() ?? "";
  const parts = name.split(".");
  const version = parts.length >= 4 ? parts[parts.length - 2] : "";
  const parsed = parseInt(version, 36);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type ProfilePhotoCandidate = { centerId: string; membershipId: string; photoKey: string | null };

/**
 * The profile's photo among the shown branches: the picked membership when it
 * is one of them and has a photo, else the most recently set photo, else none.
 */
export function pickProfilePhoto(
  candidates: ProfilePhotoCandidate[],
  photoMembershipId: string | null,
): { centerId: string; photoKey: string } | null {
  const withPhoto = candidates.filter((row): row is ProfilePhotoCandidate & { photoKey: string } => Boolean(row.photoKey));
  const picked = photoMembershipId ? withPhoto.find((row) => row.membershipId === photoMembershipId) : undefined;
  const chosen =
    picked ?? [...withPhoto].sort((a, b) => photoVersion(b.photoKey) - photoVersion(a.photoKey))[0];
  return chosen ? { centerId: chosen.centerId, photoKey: chosen.photoKey } : null;
}

// ── The teacher's own Profile page ─────────────────────────────────────────

export type OwnPhotoOption = { membershipId: string; centerId: string; centerName: string; photoKey: string };

/**
 * The teacher's own branch photos they may pick from: every active TEACHER
 * membership at a branch (never a PERSONAL workspace) that has a photo. Read
 * per branch (the caller passes the branches it resolved for this teacher).
 */
export async function ownPhotoOptions(
  db: Db,
  teacherUserId: string,
  branches: { id: string; name: string }[],
): Promise<OwnPhotoOption[]> {
  const rows = await Promise.all(
    branches.map(async (branch) => {
      const membership = await teacherMembershipAt(db, branch.id, teacherUserId);
      return membership?.photoKey
        ? { membershipId: membership.id, centerId: branch.id, centerName: branch.name, photoKey: membership.photoKey }
        : null;
    }),
  );
  return rows.filter((row): row is OwnPhotoOption => row !== null);
}

export type SaveProfileError = "bioTooLong" | "photoNotFound";

/**
 * The one writer of `TeacherPublicProfile`: the teacher's own row, by their own
 * user id (owning it is the authority — the U9 precedent). The picked photo
 * is "my photo at this branch": one of their own active TEACHER memberships at
 * a branch (never a PERSONAL workspace); null = the default. While that branch
 * has no photo (or the branch is not shown), the default applies
 * (`pickProfilePhoto`) — the pick is never a key. A blank bio stores null.
 */
export async function saveTeacherPublicProfile(
  db: Db,
  teacherUserId: string,
  input: { visible: boolean; bio: string | null; photoMembershipId: string | null },
): Promise<{ ok: true } | { ok: false; error: SaveProfileError }> {
  const bio = input.bio?.trim() ? input.bio.trim() : null;
  if (bio && bio.length > MAX_BIO_LENGTH) return { ok: false, error: "bioTooLong" };
  if (input.photoMembershipId) {
    const membership = await db.membership.findFirst({
      where: {
        id: input.photoMembershipId,
        userId: teacherUserId,
        role: TEACHER,
        active: true,
        center: BRANCH_ONLY,
      },
      select: { id: true },
    });
    if (!membership) return { ok: false, error: "photoNotFound" };
  }
  const data = { visible: input.visible, bio, photoMembershipId: input.photoMembershipId };
  await db.teacherPublicProfile.upsert({
    where: { userId: teacherUserId },
    create: { userId: teacherUserId, ...data },
    update: data,
  });
  return { ok: true };
}
