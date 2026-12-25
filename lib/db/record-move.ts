import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the gates run this module outside the Next.js
// runtime (the lib/db/workspace-students.ts reasoning).
import { countAdminNotesOnUser } from "./admin-notes.ts";
import { writeAuditRow } from "./audit-row.ts";
import { linkParentsOfProfile, parentPhonesOf } from "./family-auto-link.ts";
import { deletePersonIfOrphaned } from "./identity.ts";
import { FAMILY_LIMITS, familySlotsInUse, lockParent, lockStudent } from "./parents.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Moving one centre's record from one `User` to another** — the shared half
 * of W8b's workspace move (accepting an invitation, redeeming a share code) and
 * GO3's (D-GO3): "That's me" moves a branch's record from the person the branch
 * typed to the account that proved the number, and "Wrong person" moves it off
 * an account to a new person with no login.
 *
 * A record is a `StudentProfile` row. Its classes, attendance, payments, exam
 * attempts and purchases hang on the **profile's** id, so they go with it and
 * not one of their rows is written. What hangs on the `User` id instead, at
 * that one centre, is moved here: class requests, single-session bookings,
 * blocks and ratings — and the parents whose link stands on that record.
 *
 * Nothing here decides **whether** a record may move. The callers do, on rows
 * they have locked.
 */

type Tx = Prisma.TransactionClient;

export type RecordMove = { centerId: string; studentProfileId: string; fromUserId: string; toUserId: string };

/** Locks these people's rows until the transaction ends, always in the same order. */
export async function lockUsers(tx: Tx, userIds: readonly string[]): Promise<void> {
  const ids = [...new Set(userIds)].sort();
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
}

/**
 * Whether a person with no login holds anything at all — a stricter reading of
 * "holds no other relation" than `deletePersonIfOrphaned`'s own (which counts
 * memberships and profiles), so a deletion never cascades a family link, a
 * request, a note or a payout away. GO3 adds what a branch's person, unlike a
 * workspace's placeholder, can carry: classes, sessions, payouts, KayEdu's
 * notes, a released number, and audit rows from when they had a login.
 */
export async function personHoldsNothing(tx: Tx, userId: string): Promise<boolean> {
  const row = await tx.user.findUnique({
    where: { id: userId },
    select: {
      authId: true,
      isPlatformAdmin: true,
      personalOrganization: { select: { id: true } },
      teacherPublicProfile: { select: { userId: true } },
      _count: {
        select: {
          memberships: true,
          studentProfiles: true,
          reservations: true,
          sessionBookings: true,
          familyLinksAsParent: true,
          familyLinksAsStudent: true,
          familyInvitations: true,
          accountClaims: true,
          sessionRatings: true,
          assistantsAsTeacher: true,
          assistantLinks: true,
          workspaceInvitations: true,
          taughtClasses: true,
          taughtSessions: true,
          settlements: true,
          platformPayments: true,
          phoneReleases: true,
          auditLogs: true,
        },
      },
    },
  });
  if (!row || row.authId || row.isPlatformAdmin || row.personalOrganization || row.teacherPublicProfile) return false;
  if (Object.values(row._count).some((count) => count > 0)) return false;
  return (await countAdminNotesOnUser(tx, userId)) === 0;
}

/** Removes the emptied person — only when they hold nothing. */
export async function removeEmptiedPerson(tx: Tx, userId: string): Promise<boolean> {
  return (await personHoldsNothing(tx, userId)) && (await deletePersonIfOrphaned(userId, tx));
}

/**
 * The parents (ACTIVE links) and waiting parent codes that follow a record
 * (AA9, T49, D-AA9-9). `all`: every one of them — the person has no other
 * record. Otherwise (GO3, a person two centres share) only what stands on this
 * record: a code this centre printed, or a parent phone this record alone
 * holds. Never onto a pair the new person already has, never a link of a
 * person to themself, and never past F3's slots (3 per student): whatever
 * cannot move stays where it is, and nothing is deleted or revoked. Each moved
 * link is audited `family.link.move`, ids only, at the record's centre.
 */
export async function moveFamily(tx: Tx, move: RecordMove, options: { all: boolean; actorUserId: string }): Promise<void> {
  const { centerId, fromUserId, toUserId } = move;
  const [activeLinks, pendingCodes] = await Promise.all([
    tx.familyLink.findMany({
      where: { studentUserId: fromUserId, status: "ACTIVE" },
      select: { id: true, parentUserId: true, source: true, invitation: { select: { issuingCenterId: true } }, parentUser: { select: { phone: true } } },
    }),
    tx.familyInvitation.findMany({ where: { studentUserId: fromUserId, status: "PENDING" }, select: { id: true, issuingCenterId: true } }),
  ]);
  if (activeLinks.length === 0 && pendingCodes.length === 0) return;

  const here = options.all ? null : await parentPhonesOnlyHere(tx, move);
  const links = activeLinks.filter((link) => {
    if (!here) return true;
    if (link.source === "CENTER_CODE") return link.invitation?.issuingCenterId === centerId;
    return link.source === "PARENT_PHONE" && link.parentUser.phone !== null && here.has(link.parentUser.phone);
  });
  const codes = pendingCodes.filter((code) => !here || code.issuingCenterId === centerId);
  if (links.length === 0 && codes.length === 0) return;

  for (const id of [fromUserId, toUserId].sort()) await lockStudent(tx, id);
  for (const id of [...new Set(links.map((link) => link.parentUserId))].sort()) await lockParent(tx, id);

  let slots = await familySlotsInUse(tx, toUserId);
  for (const link of links) {
    if (slots >= FAMILY_LIMITS.slotsPerStudent) break;
    if (link.parentUserId === toUserId) continue;
    const pairExists = await tx.familyLink.findUnique({
      where: { parentUserId_studentUserId: { parentUserId: link.parentUserId, studentUserId: toUserId } },
      select: { id: true },
    });
    if (pairExists) continue;
    await tx.familyLink.update({ where: { id: link.id }, data: { studentUserId: toUserId } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: options.actorUserId,
      action: "family.link.move",
      entityType: "FamilyLink",
      entityId: link.id,
      before: { studentUserId: fromUserId },
      after: { studentUserId: toUserId },
    });
    slots += 1;
  }
  for (const code of codes) {
    if (slots >= FAMILY_LIMITS.slotsPerStudent) break;
    await tx.familyInvitation.update({ where: { id: code.id }, data: { studentUserId: toUserId } });
    slots += 1;
  }
}

/** The parent phones this record holds and no other record of the person it leaves does. */
async function parentPhonesOnlyHere(tx: Tx, move: RecordMove): Promise<Set<string>> {
  const phones = { parentPhone: true, parentAltPhone: true } as const;
  const [record, others] = await Promise.all([
    tx.studentProfile.findFirst({ where: scopedWhere(move.centerId, { id: move.studentProfileId }), select: phones }),
    tx.studentProfile.findMany({ where: { userId: move.fromUserId, id: { not: move.studentProfileId } }, select: phones }),
  ]);
  const elsewhere = new Set(others.flatMap(parentPhonesOf));
  return new Set((record ? parentPhonesOf(record) : []).filter((phone) => !elsewhere.has(phone)));
}

/**
 * What hangs on the student's `User` id at this centre. A row the new person
 * already has (they asked for the same class online) stays where it is: the
 * two would collide, and both say the same thing.
 */
async function moveRowsOfUser(tx: Tx, { centerId, fromUserId, toUserId }: RecordMove): Promise<void> {
  await tx.$executeRaw`
    UPDATE "Reservation" r SET "studentId" = ${toUserId}
    WHERE r."centerId" = ${centerId} AND r."studentId" = ${fromUserId}
      AND NOT EXISTS (SELECT 1 FROM "Reservation" x WHERE x."classGroupId" = r."classGroupId" AND x."studentId" = ${toUserId})`;
  await tx.$executeRaw`
    UPDATE "SessionBooking" b SET "studentId" = ${toUserId}
    WHERE b."centerId" = ${centerId} AND b."studentId" = ${fromUserId}
      AND NOT EXISTS (SELECT 1 FROM "SessionBooking" x WHERE x."sessionId" = b."sessionId" AND x."studentId" = ${toUserId})`;
  await tx.$executeRaw`
    UPDATE "StudentBlock" b SET "blockedUserId" = ${toUserId}
    WHERE b."centerId" = ${centerId} AND b."blockedUserId" = ${fromUserId}
      AND NOT EXISTS (
        SELECT 1 FROM "StudentBlock" x
        WHERE x."centerId" = b."centerId" AND x."scope" = b."scope" AND x."refId" = b."refId" AND x."blockedUserId" = ${toUserId}
      )`;
  await tx.$executeRaw`
    UPDATE "SessionRating" r SET "studentUserId" = ${toUserId}
    FROM "Session" s
    WHERE s."id" = r."sessionId" AND s."centerId" = ${centerId} AND r."studentUserId" = ${fromUserId}
      AND NOT EXISTS (SELECT 1 FROM "SessionRating" x WHERE x."sessionId" = r."sessionId" AND x."studentUserId" = ${toUserId})`;
  await tx.$executeRaw`
    UPDATE "SessionRatingSkip" r SET "studentUserId" = ${toUserId}
    FROM "Session" s
    WHERE s."id" = r."sessionId" AND s."centerId" = ${centerId} AND r."studentUserId" = ${fromUserId}
      AND NOT EXISTS (SELECT 1 FROM "SessionRatingSkip" x WHERE x."sessionId" = r."sessionId" AND x."studentUserId" = ${toUserId})`;
}

/**
 * Moves one branch's student record to another person, on the caller's
 * transaction, **only if it still sits on `fromUserId`** (a concurrent move
 * finds nothing: false, and the caller stops). Its own columns are untouched —
 * name, phone, code, grade, everything the branch typed.
 */
export async function moveStudentRecord(tx: Tx, move: RecordMove, options: { actorUserId: string }): Promise<boolean> {
  const moved = await tx.studentProfile.updateMany({
    where: scopedWhere(move.centerId, { id: move.studentProfileId, userId: move.fromUserId }),
    data: { userId: move.toUserId },
  });
  if (moved.count !== 1) return false;
  await moveRowsOfUser(tx, move);
  const left = await tx.user.findUniqueOrThrow({
    where: { id: move.fromUserId },
    select: { authId: true, _count: { select: { studentProfiles: true } } },
  });
  // A login keeps what is its own: the student's invitation follows them, not the record.
  await moveFamily(tx, move, { all: left.authId === null && left._count.studentProfiles === 0, actorUserId: options.actorUserId });
  await linkParentsOfProfile(tx, {
    centerId: move.centerId,
    studentProfileId: move.studentProfileId,
    actorUserId: options.actorUserId,
    via: "recordMove",
  });
  return true;
}

/**
 * Whether a teacher's record is only a membership so far: this centre has no
 * class, session, payment, payout, workbook or advance under this person. Only
 * then may the membership itself change hands (D-GO3-6) — every money row names
 * its teacher by `User` id, so a teacher with a history keeps theirs.
 */
export async function teacherHasNoHistory(tx: Tx | PrismaClient, centerId: string, userId: string): Promise<boolean> {
  const mine = scopedWhere(centerId, { teacherId: userId });
  const counts = await Promise.all([
    tx.classGroup.count({ where: mine }),
    tx.session.count({ where: mine }),
    tx.payment.count({ where: mine }),
    tx.refund.count({ where: mine }),
    tx.settlement.count({ where: mine }),
    tx.workbook.count({ where: mine }),
    tx.workbookSale.count({ where: mine }),
    tx.workbookTeacherPayment.count({ where: mine }),
    tx.changeRequest.count({ where: scopedWhere(centerId, { requestedBy: userId }) }),
  ]);
  return counts.every((count) => count === 0);
}

/** Moves a TEACHER membership with no history (`teacherHasNoHistory`) to another person — only while it still sits on `fromUserId`. */
export async function moveTeacherRecord(
  tx: Tx,
  move: { centerId: string; membershipId: string; fromUserId: string; toUserId: string },
): Promise<boolean> {
  const moved = await tx.membership.updateMany({
    where: scopedWhere(move.centerId, { id: move.membershipId, userId: move.fromUserId, role: "TEACHER" as const }),
    data: { userId: move.toUserId },
  });
  if (moved.count !== 1) return false;
  // "Never with this teacher" names the teacher by User id.
  await tx.studentBlock.updateMany({
    where: scopedWhere(move.centerId, { scope: "TEACHER" as const, refId: move.fromUserId }),
    data: { refId: move.toUserId },
  });
  return true;
}
