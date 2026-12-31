import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — the gates run this module outside the Next.js
// runtime (the lib/db/workspace-students.ts reasoning).
import { countAdminNotesOnUser } from "./admin-notes.ts";
import { writeAuditRow } from "./audit-row.ts";
import {
  ACCESS_COLUMNS,
  FAMILY_LIMITS,
  bindInvitesToRecords,
  familyRecord,
  opensRecord,
  parentsBeside,
  recordSlotsInUse,
  rowOf,
  rowOpens,
} from "./family-access.ts";
import { linkParentsOfProfile } from "./family-auto-link.ts";
import { deletePersonIfOrphaned } from "./identity.ts";
import { lockParent, lockStudent } from "./parents.ts";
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
 * blocks and ratings — and the parents that record is open to.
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
 * The parents this record is open to go with it, and still open only this
 * branch (GO3B, D-GO3B-1) — so do its waiting parent codes (AA9, T49). What
 * opens a record is on the record (`FamilyAccess`); a parent also needs an
 * ACTIVE link to whoever holds it now, and that is what is settled here, for
 * each parent of the person it leaves:
 *
 * - linked to the new person already: that link opens it;
 * - a link that opened nothing else moves along (`family.link.move`);
 * - one still needed where it is — the student's own invitation belongs to
 *   their login, or another branch's record stays with them — stays, and the
 *   new person gets a link of its own (`family.link.create`);
 * - the parent **is** the new person ("That's me" on her child's record), had
 *   ended the link to them with KayEdu or a branch, or the record would hold more
 *   than the 3 a move keeps (`FAMILY_LIMITS.keptOnMove`): it closes (`family.link.revoke`).
 *
 * `all`: the person it leaves keeps no record and has no login, so no link stays
 * behind on them — a parent would see a child who is nobody. Call it once the
 * record has moved. Audited ids only, at the record's centre.
 */
export async function moveFamily(tx: Tx, move: RecordMove, options: { all: boolean; actorUserId: string }): Promise<void> {
  const { centerId, studentProfileId, fromUserId, toUserId } = move;
  const now = new Date();
  const from = await tx.user.findUniqueOrThrow({ where: { id: fromUserId }, select: { authId: true } });
  const read = async () => {
    const record = await familyRecord(tx, centerId, studentProfileId);
    if (!record) throw new Error("the moved record is not at its centre");
    return record;
  };
  if (!from.authId) await bindInvitesToRecords(tx, fromUserId, now, await read());

  const [seen, codes] = await Promise.all([
    tx.familyLink.findMany({ where: { studentUserId: fromUserId, status: "ACTIVE" }, select: { id: true, parentUserId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    tx.familyInvitation.findMany({
      where: { studentUserId: fromUserId, status: "PENDING", ...(options.all ? {} : { issuingCenterId: centerId }) },
      select: { id: true },
    }),
  ]);
  if (seen.length === 0 && codes.length === 0) return;
  for (const id of [fromUserId, toUserId].sort()) await lockStudent(tx, id);
  for (const id of [...new Set(seen.map((link) => link.parentUserId))].sort()) await lockParent(tx, id);

  for (const { id, parentUserId } of seen) {
    const link = await tx.familyLink.findFirst({ where: { id, studentUserId: fromUserId, status: "ACTIVE" }, select: { id: true, status: true, source: true } });
    if (!link) continue;
    await settleParent(tx, { move, options, now, parentUserId, link, record: await read() });
  }

  for (const code of codes) {
    if ((await recordSlotsInUse(tx, await read())) >= FAMILY_LIMITS.keptOnMove) break;
    await tx.familyInvitation.update({ where: { id: code.id }, data: { studentUserId: toUserId } });
  }
}

/** One parent of the person a record leaves (`moveFamily`). */
async function settleParent(
  tx: Tx,
  { move, options, now, parentUserId, link, record }: {
    move: RecordMove;
    options: { all: boolean; actorUserId: string };
    now: Date;
    parentUserId: string;
    link: { id: string; status: "ACTIVE" | "REVOKED"; source: Prisma.FamilyLinkGetPayload<object>["source"] };
    record: NonNullable<Awaited<ReturnType<typeof familyRecord>>>;
  },
): Promise<void> {
  const { centerId, fromUserId, toUserId } = move;
  const row = rowOf(record, parentUserId);
  const open = rowOpens(row, record);
  if (!open && !options.all) return;

  const audit = (action: "create" | "move" | "revoke", linkId: string, before: object | undefined, after: object) =>
    writeAuditRow(tx, {
      centerId, actorUserId: options.actorUserId, action: `family.link.${action}`, entityType: "FamilyLink", entityId: linkId,
      ...(before ? { before } : {}), after: { ...after, via: "recordMove" },
    });
  const others = await tx.studentProfile.findMany({
    where: { userId: fromUserId },
    select: { parentPhone: true, parentAltPhone: true, familyAccess: { where: { parentUserId }, select: ACCESS_COLUMNS } },
  });
  // Still needed by the person it leaves.
  const stays = !options.all && (link.source === "STUDENT_INVITE" || others.some((other) => opensRecord(link, other, rowOf(other, parentUserId))));

  const pair = await tx.familyLink.findUnique({
    where: { parentUserId_studentUserId: { parentUserId, studentUserId: toUserId } },
    select: { id: true, status: true, revokedBy: true },
  });
  const isThem = parentUserId === toUserId;
  // Unlinked by the parent themself: this record was opened to them since, so the pair may stand again. Ended by anyone else: only a new code.
  const ended = pair?.status === "REVOKED" && pair.revokedBy !== parentUserId;
  const full = open && parentsBeside(record, parentUserId) >= FAMILY_LIMITS.keptOnMove;
  const crowded =
    open && !pair && stays && (await tx.familyLink.count({ where: { parentUserId, status: "ACTIVE" } })) >= FAMILY_LIMITS.childrenPerParent;

  if (isThem || ended || full || crowded) {
    if (row && !row.removedAt) await tx.familyAccess.deleteMany({ where: scopedWhere(centerId, { studentProfileId: record.id, parentUserId }) });
    if (!stays) await tx.familyLink.delete({ where: { id: link.id } });
    if (open || !stays) await audit("revoke", link.id, { status: "ACTIVE" }, { status: "REVOKED", by: "recordMove", studentProfileId: record.id });
    return;
  }
  if (!pair && !stays) {
    await tx.familyLink.update({ where: { id: link.id }, data: { studentUserId: toUserId } });
    await audit("move", link.id, { studentUserId: fromUserId }, { studentUserId: toUserId });
    return;
  }
  if (open && pair?.status !== "ACTIVE") {
    const source = row?.codeAt ? ("CENTER_CODE" as const) : ("PARENT_PHONE" as const);
    const { id } = pair
      ? await tx.familyLink.update({
          where: { id: pair.id },
          data: { status: "ACTIVE", source, invitationId: null, createdAt: now, revokedAt: null, revokedBy: null, revokedReason: null, accessSetAt: now },
          select: { id: true },
        })
      : await tx.familyLink.create({
          data: { parentUserId, studentUserId: toUserId, status: "ACTIVE", source, createdAt: now, accessSetAt: now },
          select: { id: true },
        });
    await audit("create", id, undefined, { status: "ACTIVE", source, studentProfileId: record.id });
  }
  if (!stays) {
    // The two were one child all along.
    await tx.familyLink.delete({ where: { id: link.id } });
    await audit("move", link.id, { studentUserId: fromUserId }, { studentUserId: toUserId, merged: true });
  }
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
 * BUG8 (D-BUG8-4): what a workspace once handed out for this record — an
 * invitation still waiting, a share code not used — was meant for whoever held
 * the record then. It ends when the record changes hands, so "Wrong person"
 * cannot be answered with an old code. The new holder has a record here now, so
 * an invitation to them ends too (the W8b move's own rule). A branch has neither.
 */
async function withdrawWorkspaceOffers(tx: Tx, { centerId, studentProfileId, toUserId }: RecordMove): Promise<void> {
  const now = new Date();
  await tx.workspaceInvitation.updateMany({
    where: scopedWhere(centerId, { status: "PENDING" as const, OR: [{ studentProfileId }, { targetUserId: toUserId }] }),
    data: { status: "CANCELLED", respondedAt: now },
  });
  await tx.workspaceShareCode.updateMany({
    where: scopedWhere(centerId, { studentProfileId, usedAt: null, revokedAt: null }),
    data: { revokedAt: now },
  });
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
    // ADD7 (D-ADD7-15): what was hidden of the login it leaves is not of the one it goes to.
    data: { userId: move.toUserId, accountHidden: false },
  });
  if (moved.count !== 1) return false;
  await withdrawWorkspaceOffers(tx, move);
  await moveRowsOfUser(tx, move);
  const left = await tx.user.findUniqueOrThrow({
    where: { id: move.fromUserId },
    select: { authId: true, _count: { select: { studentProfiles: true } } },
  });
  // Its parents go with the record, and open only it; a login keeps the invitations that are its own.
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
