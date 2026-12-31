import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { dedupeKeys } from "../notifications/kinds.ts";
import { localPersonName, type PersonNameValues } from "../person-name.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { linkedClassStudyTarget, seedFromAccount, type StudyTarget } from "./account-study.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify } from "./notifications.ts";
import { openPhoneQuestions } from "./phone-questions.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { settleOwnNumbers } from "./private-contact-edit.ts";
import { keepOwnContact, ownNumbersOf } from "./private-contacts.ts";
import { bringRight, type BringRefusal } from "./private-right.ts";
import { branchLeadIds } from "./request-offers.ts";
import { claimClassSeat, isBlockedFromClass, lockClassRow } from "./reservations.ts";
import { WRITE_TRANSACTION_OPTIONS, centerTimeZone } from "./session-lifecycle.ts";
import { writeStudentRecord } from "./student-writes.ts";
import type { TeacherActor } from "./teacher-students.ts";
import { scopedWhere } from "./tenant-scope.ts";
import type { JoinLinkDuration } from "../validation/workspace-join-links.ts";
import {
  CLASS_TARGET_SELECT,
  JOIN_LINK_MS,
  WORKSPACE_JOIN_AUDIT,
  classOpen,
  generateJoinToken,
  hashJoinToken,
  isJoinLinkUsable,
  joinerGate,
  latestExpiry,
  normalizeJoinToken,
  type ActiveJoinLink,
} from "./workspace-join-links.ts";

/**
 * ADD6 (D-ADD6-8) — **a registration link to a teacher's class at a branch**, for
 * the private students they bring. The same link as a workspace's (AA10): the same
 * token, 1 day or 7 days, never past the class's last day, the same limits and one
 * answer for every link that does not work. What is different:
 *
 * - It is for a **class**, never one session, and it works only while the teacher
 *   may bring private students here (`bringRight`, asked on every open and again
 *   inside Join): premium ended or the branch said stop, and every link of theirs
 *   there is dead; a renewal wakes the ones that have not expired.
 * - Whoever joins gives **the branch a name and a grade**. The account's phone and
 *   email go to the teacher's own copy, and nowhere else.
 * - A student who is **already** at the branch keeps the record she has, whatever
 *   it is: she joins the class, and the center's own student stays the center's.
 * - An account whose phone is on a record of this branch that nobody has signed in
 *   to is asked "Is this you?" first (GO3) — a phone never links by itself.
 * - The branch is told once for each link that somebody used, the teacher of each
 *   student.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** The teacher's links that still work on one class. */
const MAX_LISTED = 20;

const BRANCH_LINK_SELECT = {
  id: true,
  centerId: true,
  classGroupId: true,
  sessionId: true,
  createdByUserId: true,
  revokedAt: true,
  expiresAt: true,
  center: { select: { name: true, nameEn: true, logoPath: true, themeColor: true } },
} satisfies Prisma.WorkspaceJoinLinkSelect;

type BranchLink = Prisma.WorkspaceJoinLinkGetPayload<{ select: typeof BRANCH_LINK_SELECT }>;
type ClassTarget = Prisma.ClassGroupGetPayload<{ select: typeof CLASS_TARGET_SELECT }>;

// ── The teacher's side ──────────────────────────────────────────────────────

export type CreateClassLinkResult =
  | { ok: true; token: string; linkId: string; expiresAt: Date }
  | { ok: false; error: BringRefusal | "notFound" | "classInactive" | "rateLimited" };

/** A new link to one of the teacher's own classes here. The token is returned once and never stored. */
export async function createClassJoinLink(
  db: PrismaClient,
  actor: TeacherActor,
  classGroupId: string,
  options: { duration: JoinLinkDuration; now?: Date },
): Promise<CreateClassLinkResult> {
  const { centerId, teacherUserId } = actor;
  const now = options.now ?? new Date();
  if (!(await checkRateLimits([{ name: "workspaceShareCodePerUser", key: teacherUserId }]))) return { ok: false, error: "rateLimited" };
  return db.$transaction(async (tx): Promise<CreateClassLinkResult> => {
    const right = await bringRight(tx, { centerId, teacherUserId, now, lock: true });
    if (right.refusal) return { ok: false, error: right.refusal };
    const classGroup = await tx.classGroup.findFirst({ where: scopedWhere(centerId, { id: classGroupId, teacherId: teacherUserId }), select: CLASS_TARGET_SELECT });
    if (!classGroup) return { ok: false, error: "notFound" };
    const zone = await centerTimeZone(tx, centerId);
    if (!classOpen(classGroup, now, zone)) return { ok: false, error: "classInactive" };
    const latest = latestExpiry({ classGroup }, zone);
    const chosen = new Date(now.getTime() + JOIN_LINK_MS[options.duration]);
    const token = generateJoinToken();
    const link = await tx.workspaceJoinLink.create({
      data: { centerId, classGroupId, sessionId: null, createdByUserId: teacherUserId, codeHash: hashJoinToken(token), expiresAt: chosen < latest ? chosen : latest },
      select: { id: true, expiresAt: true },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: teacherUserId,
      action: WORKSPACE_JOIN_AUDIT.create,
      entityType: "WorkspaceJoinLink",
      entityId: link.id,
      after: { classGroupId, sessionId: null, expiresAt: link.expiresAt.toISOString() },
    });
    return { ok: true, token, linkId: link.id, expiresAt: link.expiresAt };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Switching a link off reduces access: their own link is enough, with no premium and no right (the AA10 precedent). */
export async function revokeClassJoinLink(
  db: PrismaClient,
  actor: TeacherActor,
  linkId: string,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: "notFound" }> {
  return db.$transaction(async (tx) => {
    const revoked = await tx.workspaceJoinLink.updateMany({
      where: scopedWhere(actor.centerId, { id: linkId, createdByUserId: actor.teacherUserId, revokedAt: null }),
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) return { ok: false as const, error: "notFound" as const };
    await writeAuditRow(tx, {
      centerId: actor.centerId,
      actorUserId: actor.teacherUserId,
      action: WORKSPACE_JOIN_AUDIT.revoke,
      entityType: "WorkspaceJoinLink",
      entityId: linkId,
    });
    return { ok: true as const };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The teacher's own links on this class that have not expired or been switched off. Never a token: none is stored. */
export function activeClassJoinLinks(db: Db, actor: TeacherActor, classGroupId: string, now: Date = new Date()): Promise<ActiveJoinLink[]> {
  return db.workspaceJoinLink.findMany({
    where: scopedWhere(actor.centerId, { classGroupId, createdByUserId: actor.teacherUserId, revokedAt: null, expiresAt: { gt: now } }),
    select: { id: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: "desc" },
    take: MAX_LISTED,
  });
}

// ── The student's side (/join/<token>) ──────────────────────────────────────

export type ClassLinkError =
  | "rateLimited"
  | "forbidden"
  | "unverified"
  | "invalidLink"
  | "ownClass"
  | "blocked"
  /** Her phone is on a record of this branch: "Is this you?" comes first. */
  | "answerFirst"
  | "alreadyEnrolled"
  | "classFull"
  | "sessionFull"
  | "busy";

/** What joining gives the center: a new private record, her private record here, or the center's own record of her. */
export type JoinStanding = "new" | "private" | "center";

export type ClassLinkPreview = {
  ok: true;
  centerId: string;
  branch: { name: string; nameEn: string | null; logoPath: string | null; themeColor: string };
  teacher: PersonNameValues | null;
  classGroup: ClassTarget;
  timeZone: string;
  standing: JoinStanding;
  alreadyEnrolled: boolean;
  /** Set: the question to answer before joining. */
  answerFirst: boolean;
};

type Opened = { link: BranchLink; classGroup: ClassTarget; zone: string };

/** Whether this token is a branch's link at all — the page asks which of the two kinds it opens. Says nothing about whether it works. */
export async function isBranchJoinToken(db: Db, token: unknown): Promise<boolean> {
  const normalized = normalizeJoinToken(token);
  if (!normalized) return false;
  const count = await db.workspaceJoinLink.count({ where: { codeHash: hashJoinToken(normalized), center: { kind: "BRANCH" } } });
  return count === 1;
}

/** The link, when it works now: not expired or switched off, the class open and still theirs, and the right on. Else null, whatever the reason. */
async function openLink(db: Db, token: unknown, now: Date, lock: boolean): Promise<Opened | null> {
  const normalized = normalizeJoinToken(token);
  if (!normalized) return null;
  const link = await db.workspaceJoinLink.findFirst({
    where: { codeHash: hashJoinToken(normalized), center: ACCESSIBLE_CENTER },
    select: BRANCH_LINK_SELECT,
  });
  if (!link?.classGroupId || link.sessionId || !isJoinLinkUsable(link, now)) return null;
  if (lock) {
    // A link switched off at this moment: the join waits for it, or it waits for the join.
    const held = await db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "WorkspaceJoinLink" WHERE "id" = ${link.id} AND "centerId" = ${link.centerId} AND "revokedAt" IS NULL FOR SHARE`;
    if (held.length !== 1) return null;
  }
  const right = await bringRight(db, { centerId: link.centerId, teacherUserId: link.createdByUserId, now, lock });
  if (right.refusal) return null;
  const classGroup = await db.classGroup.findFirst({
    where: scopedWhere(link.centerId, { id: link.classGroupId, teacherId: link.createdByUserId }),
    select: CLASS_TARGET_SELECT,
  });
  const zone = await centerTimeZone(db, link.centerId);
  return classGroup && classOpen(classGroup, now, zone) ? { link, classGroup, zone } : null;
}

type Standing = { standing: JoinStanding; profileId: string | null; enrolled: boolean };

/** Where the account stands at the branch, or why it may not join. */
async function standingOf(db: Db, { link, classGroup }: Opened, userId: string): Promise<Standing | "ownClass" | "blocked"> {
  const { centerId } = link;
  if (link.createdByUserId === userId) return "ownClass";
  if (await isBlockedFromClass(db, centerId, classGroup, userId)) return "blocked";
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { userId }),
    select: { id: true, active: true, privateAt: true, enrollments: { where: { classGroupId: classGroup.id }, select: { status: true } } },
  });
  if (!profile) return { standing: "new", profileId: null, enrolled: false };
  // SEC-16: whoever the branch deactivated, or blocked in the class, does not come back by a link.
  if (!profile.active || profile.enrollments.some((row) => row.status === "BLOCKED")) return "blocked";
  return {
    standing: profile.privateAt ? "private" : "center",
    profileId: profile.id,
    enrolled: profile.enrollments.some((row) => row.status === "ACTIVE"),
  };
}

/** "Is this you?" about a record of this branch, not answered yet (GO3). */
async function mustAnswerFirst(db: Db, userId: string, centerId: string, now: Date): Promise<boolean> {
  const questions = await openPhoneQuestions(db, userId, process.env, now);
  return questions.some((question) => question.kind === "student" && question.centerId === centerId);
}

/** Which class a link that works opens, for the question about another grade or system (BUG3). Null: the link does not work. */
export async function classLinkStudy(db: Db, token: unknown, now: Date = new Date()): Promise<{ centerId: string; classGroupId: string; target: StudyTarget } | null> {
  const opened = await openLink(db, token, now, false);
  if (!opened) return null;
  const { link, classGroup } = opened;
  const target = await linkedClassStudyTarget(db, link.centerId, classGroup.id);
  return target && { centerId: link.centerId, classGroupId: classGroup.id, target };
}

/** The page: whose class it is, where, and what joining gives to whom. Writes nothing; the open counts on the account's limit. */
export async function previewClassLink(
  db: PrismaClient,
  input: { userId: string; token: unknown; now?: Date },
): Promise<ClassLinkPreview | { ok: false; error: ClassLinkError }> {
  const now = input.now ?? new Date();
  const refused = await joinerGate(db, input.userId);
  if (refused) return { ok: false, error: refused };
  const opened = await openLink(db, input.token, now, false);
  if (!opened) return { ok: false, error: "invalidLink" };
  const at = await standingOf(db, opened, input.userId);
  if (typeof at === "string") return { ok: false, error: at };
  const { link, classGroup, zone } = opened;
  const [teacher, answerFirst] = await Promise.all([
    db.membership.findFirst({
      where: scopedWhere(link.centerId, { userId: link.createdByUserId, role: "TEACHER" as const }),
      select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
    }),
    at.profileId ? false : mustAnswerFirst(db, input.userId, link.centerId, now),
  ]);
  return {
    ok: true,
    centerId: link.centerId,
    branch: link.center,
    teacher: teacher ? localPersonName(teacher, teacher.user) : null,
    classGroup,
    timeZone: zone,
    standing: at.standing,
    alreadyEnrolled: at.enrolled,
    answerFirst,
  };
}

export type JoinClassResult = { ok: true; centerId: string; studentProfileId: string } | { ok: false; error: ClassLinkError };

// A plain field, not a constructor parameter property (Node's type stripping).
class JoinRefused extends Error {
  readonly code: ClassLinkError;
  constructor(code: ClassLinkError) {
    super(code);
    this.code = code;
  }
}

/**
 * **Join** — one transaction: the link, the right and every refusal asked again;
 * her record here found, or a private one made for the account itself; her contact
 * on the teacher's copy; the seat, by the class's own rules. Refused after the
 * record was made, everything goes with it.
 */
export async function joinClassByLink(db: PrismaClient, input: { userId: string; token: unknown; now?: Date }): Promise<JoinClassResult> {
  const now = input.now ?? new Date();
  const { userId } = input;
  const refused = await joinerGate(db, userId);
  if (refused) return { ok: false, error: refused };
  const found = await openLink(db, input.token, now, false);
  if (!found) return { ok: false, error: "invalidLink" };
  if (!(await checkRateLimits([{ name: "workspaceJoinLinkPerLink", key: found.link.id }]))) return { ok: false, error: "rateLimited" };

  try {
    return await db.$transaction(async (tx): Promise<JoinClassResult> => {
      const opened = await openLink(tx, input.token, now, true);
      if (!opened) return { ok: false, error: "invalidLink" };
      const { link, classGroup } = opened;
      const { centerId, createdByUserId: teacherUserId } = link;
      const at = await standingOf(tx, opened, userId);
      if (typeof at === "string") return { ok: false, error: at };
      if (at.enrolled) return { ok: false, error: "alreadyEnrolled" };
      if (!at.profileId && (await mustAnswerFirst(tx, userId, centerId, now))) return { ok: false, error: "answerFirst" };

      const account = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const studentProfileId = at.profileId ?? (await writeLinkedPrivateRecord(tx, centerId, account, classGroup, now));
      const own = { centerId, teacherUserId, studentProfileId };
      const numbersBefore = await ownNumbersOf(tx, own);
      await keepOwnContact(tx, {
        ...own,
        contact: {
          firstName: account.firstName,
          lastName: account.lastName,
          firstNameAr: account.firstNameAr,
          lastNameAr: account.lastNameAr,
          // The number she typed counts here even while it waits to be confirmed: it is how to call her.
          phone: account.phone ?? account.pendingPhone,
          altPhone: account.altPhone,
          email: account.email,
        },
      });
      if (at.standing !== "center") {
        await tx.privateStudentTeacher.upsert({
          where: { studentProfileId_teacherUserId: { studentProfileId, teacherUserId } },
          update: {},
          create: { centerId, studentProfileId, teacherUserId },
        });
      }

      await lockClassRow(tx, centerId, classGroup.id);
      const seat = await claimClassSeat(tx, centerId, classGroup.id, studentProfileId);
      if (!seat.ok) throw new JoinRefused(seat.error === "notFound" ? "invalidLink" : seat.error);
      await settleOwnNumbers(tx, own, numbersBefore, now);

      await writeAuditRow(tx, {
        centerId,
        actorUserId: userId,
        action: WORKSPACE_JOIN_AUDIT.join,
        entityType: "WorkspaceJoinLink",
        entityId: link.id,
        after: { studentProfileId, profileCreated: at.profileId === null, outcome: "enrolled", classGroupId: classGroup.id, sessionId: null },
      });
      const leads = await branchLeadIds(tx, centerId);
      await notify(tx, [
        {
          userId: teacherUserId,
          kind: "STUDENT_JOINED_BY_LINK" as const,
          centerId,
          payload: { studentProfileId, classGroupId: classGroup.id },
          dedupeKey: dedupeKeys.studentJoinedByLink(studentProfileId, classGroup.id, now),
        },
        // Once for each link: the key is the link's, and the second one is not written.
        ...leads
          .filter((lead) => lead !== teacherUserId)
          .map((lead) => ({
            userId: lead,
            kind: "TEACHER_LINK_USED" as const,
            centerId,
            payload: { teacherUserId, classGroupId: classGroup.id },
            dedupeKey: dedupeKeys.teacherLinkUsed(link.id),
          })),
      ]);
      return { ok: true, centerId, studentProfileId };
    }, WRITE_TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof JoinRefused) return { ok: false, error: error.code };
    // Two Joins at once: the (userId, centerId) key let one record in — try again.
    if (error instanceof Object && "code" in error && (error as { code?: string }).code === "P2002") return { ok: false, error: "busy" };
    throw error;
  }
}

type Account = Prisma.UserGetPayload<object>;

/** Her record at this branch: the account's names, and its grade and system where the branch offers them, else the class's. No contact. */
async function writeLinkedPrivateRecord(
  tx: Prisma.TransactionClient,
  centerId: string,
  account: Account,
  classGroup: ClassTarget,
  now: Date,
): Promise<string> {
  const study = await seedFromAccount(tx, centerId, account);
  const own = await tx.classGroup.findFirstOrThrow({
    where: scopedWhere(centerId, { id: classGroup.id }),
    select: { gradeId: true, educationSystemId: true },
  });
  const record = await writeStudentRecord(tx, {
    centerId,
    actorUserId: account.id,
    userId: account.id,
    // She is the account itself: nobody attached a record to somebody.
    linked: false,
    from: { via: "link" },
    data: {
      firstName: account.firstName,
      lastName: account.lastName,
      firstNameAr: account.firstNameAr,
      lastNameAr: account.lastNameAr,
      gradeId: study.gradeId ?? own.gradeId,
      educationSystemId: study.educationSystemId ?? own.educationSystemId,
      privateAt: now,
      profileCompletedAt: now,
    },
  });
  return record.id;
}
