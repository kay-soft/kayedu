import type { Enrollment, Payment, Prisma, PrismaClient, SessionAttendee } from "@prisma/client";

// Relative imports on purpose — `check:enrollment` and `check:reception`
// exercise this module directly, outside the Next.js runtime.
import { catalogLabel } from "../catalog.ts";
import { isHigherGrade, studyMismatch, type AddClashes, type GradeWarning, type StudyDiffers, type StudyPair } from "../grade-warning.ts";
import { sessionDisplayName } from "../session-label.ts";
import { addClashes, type AddPlace, type AddReader } from "./add-clashes.ts";
import { createAttendance, findAttendee, recheckInAttendee } from "./attendance.ts";
import { writeAuditRow } from "./audit-row.ts";
import { centerEducationSystemById, centerGradeById } from "./catalog.ts";
import { recordPayment, writePaymentRecordAudit, type PaymentDiscountChoice } from "./payments.ts";
import { claimClassSeat, isBlockedFromClass, lockClassRow } from "./reservations.ts";
import { runInTransaction, SessionClosedError, type SessionClosedReason } from "./session-lifecycle.ts";
import { sellSessionWorkbooksOrThrow, SessionWorkbookRefusal, type SessionSalesOutcome } from "./session-workbooks.ts";
import type { WorkbookPurchase } from "../validation/workbooks.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { displayFirstName, localPersonName, type PersonNameInput } from "../person-name.ts";

/**
 * Y8 (D-Y08) — staff adding a student who is not enrolled. Three writers and
 * the grade check they share, each `centerId`-scoped (rule 1):
 *
 * - `enrolStudent` — the ONE staff enrolment (the class page's Enrol, the
 *   student page's "Enrol in a class", the session page, the desk's "Enrol in
 *   the class", and "Copy to next term" moving a class's students — AA5): active class, both `StudentBlock` scopes, not
 *   already enrolled or blocked, the seat through `claimClassSeat` (Y6's limit,
 *   F6's future sessions; a REMOVED row reactivated with `leftByStudentAt`
 *   cleared), and an `enrollment.create` audit row naming where it came from
 *   (`source`), all on the caller's transaction.
 * - `enrolAndCheckIn` — the desk's "Enrol in the class" on today's session:
 *   `enrolStudent`, then the check-in as an **enrolled** attendee (not a
 *   drop-in) and the payment as `checkInAction` takes it, in **one
 *   transaction** — any refusal rolls all of it back.
 * - `changeStudentGradeHere` — "Change their grade here and continue": this
 *   branch's `StudentProfile.gradeId` only (never `User.gradeId`, the
 *   student's own), audited `student.promote` exactly as the student page
 *   writes it, and refused while the student holds ACTIVE enrolments in
 *   active classes of their current grade here.
 *
 * The check itself is `studentStudyCheck` — the grade and, since BUG3, the
 * education system — over the pure `studyMismatch` (`lib/grade-warning.ts`).
 */

type Db = PrismaClient | Prisma.TransactionClient;

// ── The grade and education system check ───────────────────────────────────

export type StudentStudyLayers = {
  differs: StudyDiffers;
  branchGradeId: string | null;
  accountGradeId: string | null;
  branchSystemId: string | null;
  accountSystemId: string | null;
  /** Z12: the student's first name as shown in the reader's language (`displayFirstName`). */
  firstName: string;
};

/**
 * The student's two layers — what this branch has on file and what their
 * account says — when the grade or (BUG3) the education system of either
 * differs from the target's; null when they match, when the target has
 * neither, or when the student is not this centre's.
 */
export async function studentStudyCheck(
  db: Db,
  centerId: string,
  studentProfileId: string,
  target: StudyPair,
  /** Z12: the reader's page language — the first name in the prompt is shown in it. */
  locale: string = "en",
): Promise<StudentStudyLayers | null> {
  if (!target.gradeId && !target.educationSystemId) return null;
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: {
      gradeId: true,
      educationSystemId: true,
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      user: { select: { gradeId: true, educationSystemId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  if (!profile) return null;
  const differs = studyMismatch(target, profile, profile.user);
  if (!differs) return null;
  return {
    differs,
    branchGradeId: profile.gradeId,
    accountGradeId: profile.user.gradeId,
    branchSystemId: profile.educationSystemId,
    accountSystemId: profile.user.educationSystemId,
    firstName: displayFirstName(localPersonName(profile, profile.user), locale),
  };
}

/** A grade's name for this branch's viewer: its own rename when it picks the grade, else the catalog's. */
export async function gradeLabel(db: Db, centerId: string, locale: string, gradeId: string): Promise<string> {
  const picked = await centerGradeById(db, centerId, gradeId);
  if (picked) return catalogLabel(locale, picked, picked);
  const grade = await db.catalogGrade.findUnique({ where: { id: gradeId }, select: { nameAr: true, nameEn: true } });
  return grade ? catalogLabel(locale, grade) : "—";
}

/** An education system's name for this branch's viewer, by the same rule as `gradeLabel` (BUG3). */
export async function systemLabel(db: Db, centerId: string, locale: string, systemId: string): Promise<string> {
  const picked = await centerEducationSystemById(db, centerId, systemId);
  if (picked) return catalogLabel(locale, picked, picked);
  const system = await db.catalogEducationSystem.findUnique({ where: { id: systemId }, select: { nameAr: true, nameEn: true } });
  return system ? catalogLabel(locale, system) : "—";
}

/** The class names ("Math · Grade 4") of the given classes of this centre, in the order given. */
export async function classLabels(db: Db, centerId: string, locale: string, classGroupIds: string[]): Promise<string[]> {
  if (classGroupIds.length === 0) return [];
  const catalog = {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
    },
  } as const;
  const rows = await db.classGroup.findMany({
    where: scopedWhere(centerId, { id: { in: classGroupIds } }),
    select: { id: true, subject: catalog, grade: catalog, educationSystem: catalog },
  });
  const byId = new Map(rows.map((row) => [row.id, sessionDisplayName(locale, { classGroup: row })]));
  return classGroupIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/** The same names paired with their ids, in the order given (Z4: the move's confirmation posts the ids back). */
async function classLabelPairs(
  db: Db,
  centerId: string,
  locale: string,
  classGroupIds: string[],
): Promise<{ id: string; label: string }[]> {
  const labels = await Promise.all(classGroupIds.map((id) => classLabels(db, centerId, locale, [id])));
  return classGroupIds.flatMap((id, index) => (labels[index][0] ? [{ id, label: labels[index][0] }] : []));
}

/**
 * The warning step's content for a mismatch `studentStudyCheck` found. Z4:
 * plus the classes of the grade here the student holds (Change is refused
 * while there are any) and, for a class of a higher grade, the move. BUG3: the
 * education systems when they differ — named only, there is nothing to change
 * from here.
 */
export async function describeGradeWarning(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    studentProfileId: string;
    target: StudyPair;
    targetKind: GradeWarning["targetKind"];
    layers: StudentStudyLayers;
    canChange: boolean;
    /** Z4 — `class.manage` and `student.promote`: the move is offered enabled. */
    canMove: boolean;
    blockingClassIds?: string[];
  },
): Promise<GradeWarning> {
  const { centerId, locale, layers, target } = params;
  const { differs } = layers;
  // The grade's answers (Change, the move) are only for a grade that differs.
  const targetGradeId = differs.grade ? target.gradeId : null;
  const branchDiffers = targetGradeId !== null && layers.branchGradeId !== null && layers.branchGradeId !== targetGradeId;
  const system = (id: string | null) => (differs.system && id ? systemLabel(db, centerId, locale, id) : null);
  const [branchGrade, accountGrade, targetGrade, blockingClasses, currentIds, plan, branchSystem, accountSystem, targetSystem] = await Promise.all([
    layers.branchGradeId ? gradeLabel(db, centerId, locale, layers.branchGradeId) : null,
    layers.accountGradeId ? gradeLabel(db, centerId, locale, layers.accountGradeId) : null,
    target.gradeId ? gradeLabel(db, centerId, locale, target.gradeId) : "",
    params.blockingClassIds ? classLabels(db, centerId, locale, params.blockingClassIds) : undefined,
    branchDiffers ? currentGradeClassIds(db, centerId, params.studentProfileId, layers.branchGradeId!) : [],
    params.targetKind === "class" && targetGradeId
      ? planGradeMove(db, centerId, params.studentProfileId, layers.branchGradeId, targetGradeId)
      : null,
    system(layers.branchSystemId),
    system(layers.accountSystemId),
    system(target.educationSystemId),
  ]);
  const currentClasses = await classLabelPairs(db, centerId, locale, currentIds);
  return {
    studentProfileId: params.studentProfileId,
    name: layers.firstName,
    differs,
    branchGrade,
    accountGrade,
    targetGrade,
    system: targetSystem ? { branch: branchSystem, account: accountSystem, target: targetSystem } : null,
    targetKind: params.targetKind,
    canChange: params.canChange,
    ...(blockingClasses ? { blockingClasses } : {}),
    ...(currentClasses.length > 0 ? { currentClasses } : {}),
    ...(plan && branchGrade ? { move: { fromGrade: branchGrade, allowed: params.canMove } } : {}),
  };
}

/**
 * FIX1 (D-FIX1-7) — the step with nothing to say about their study: the student
 * only has something else at that time. Null: not a student of this branch.
 */
export async function describeClashWarning(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    studentProfileId: string;
    targetKind: GradeWarning["targetKind"];
    clashes: AddClashes;
  },
): Promise<GradeWarning | null> {
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(params.centerId, { id: params.studentProfileId }),
    select: {
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  if (!profile) return null;
  return {
    studentProfileId: params.studentProfileId,
    name: displayFirstName(localPersonName(profile, profile.user), params.locale),
    differs: { grade: false, system: false },
    branchGrade: null,
    accountGrade: null,
    targetGrade: "",
    system: null,
    targetKind: params.targetKind,
    canChange: false,
    clashes: params.clashes,
  };
}

/**
 * BUG3 (D-BUG3-2) — the same question before a **new** student is registered
 * for a class or a session: the grade and system about to be put on file, and
 * the account's own when the person is linked to one. `linkUserId` is given
 * only for a person this branch may be shown (docs/02 §14, D-08): one described
 * without a name is not compared, so nothing about them is said before they
 * are linked. Null: nothing differs. FIX1: nothing at the same time to ask
 * about — with no record here they have no class and no booking here.
 */
export async function newStudentStudyWarning(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    name: PersonNameInput;
    record: StudyPair;
    linkUserId: string | null;
    target: StudyPair;
    targetKind: GradeWarning["targetKind"];
  },
): Promise<GradeWarning | null> {
  const { centerId, locale, record, target, targetKind } = params;
  const account = params.linkUserId
    ? await db.user.findUnique({ where: { id: params.linkUserId }, select: { gradeId: true, educationSystemId: true } })
    : null;
  const differs = studyMismatch(target, record, account ?? { gradeId: null, educationSystemId: null });
  if (!differs) return null;
  return describeGradeWarning(db, {
    centerId,
    locale,
    studentProfileId: "",
    target,
    targetKind,
    layers: {
      differs,
      branchGradeId: record.gradeId,
      accountGradeId: account?.gradeId ?? null,
      branchSystemId: record.educationSystemId,
      accountSystemId: account?.educationSystemId ?? null,
      firstName: displayFirstName(params.name, locale),
    },
    canChange: false,
    canMove: false,
  });
}

/**
 * BUG3 — the question alone, Cancel or Continue, for a student who is already
 * here but was reached through a new-student form (their phone or email
 * matched), and for a student a teacher adds (BUG5). Changing or moving the
 * grade stays in the desk's confirm panel. FIX1: with what they already have
 * here at that time, as `reader` may be told it.
 */
export async function studyQuestion(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    studentProfileId: string;
    target: StudyPair;
    targetKind: GradeWarning["targetKind"];
    place: AddPlace;
    reader: AddReader;
    timeZone: string;
  },
): Promise<GradeWarning | null> {
  const [layers, clashes] = await Promise.all([
    studentStudyCheck(db, params.centerId, params.studentProfileId, params.target, params.locale),
    addClashes(db, params),
  ]);
  if (!layers) return clashes && describeClashWarning(db, { ...params, clashes });
  const warning = await describeGradeWarning(db, { ...params, layers, canChange: false, canMove: false });
  delete warning.currentClasses;
  delete warning.move;
  return { ...warning, ...(clashes ? { clashes } : {}) };
}

// ── "Change their grade here" ───────────────────────────────────────────────

export type GradeChangeResult =
  | { ok: true; changed: boolean; accountGradeId: string | null }
  | { ok: false; error: "notFound" | "gradeNotOffered" }
  /** ACTIVE enrolments in active classes of the current grade: remove those first. */
  | { ok: false; error: "gradeHasClasses"; classGroupIds: string[] };

/**
 * This branch's grade on file → `toGradeId`, before an add (Y8 decision 4).
 * Only a grade this branch offers (picked, switched on, not deactivated by the
 * platform). Refused while the student is actively enrolled in an active class
 * of their current grade here. Row-locked, so two desks cannot interleave.
 * Audited `student.promote` with the student page's own payload
 * (`{ gradeId }` before and after). Never touches `User.gradeId`.
 */
export async function changeStudentGradeHere(
  db: Db,
  params: { centerId: string; studentProfileId: string; toGradeId: string; actorUserId: string },
): Promise<GradeChangeResult> {
  const { centerId, studentProfileId, toGradeId, actorUserId } = params;
  return runInTransaction(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false, error: "notFound" };
    const profile = await tx.studentProfile.findUniqueOrThrow({
      where: { id: studentProfileId },
      select: { gradeId: true, user: { select: { gradeId: true } } },
    });
    const accountGradeId = profile.user.gradeId;
    if (profile.gradeId === toGradeId) return { ok: true, changed: false, accountGradeId };

    const offered = await centerGradeById(tx, centerId, toGradeId);
    if (!offered || !offered.active || !offered.catalogActive) return { ok: false, error: "gradeNotOffered" };

    if (profile.gradeId) {
      const holding = await currentGradeClassIds(tx, centerId, studentProfileId, profile.gradeId);
      if (holding.length > 0) return { ok: false, error: "gradeHasClasses", classGroupIds: holding };
    }

    await tx.studentProfile.update({ where: { id: studentProfileId }, data: { gradeId: toGradeId } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "student.promote",
      entityType: "StudentProfile",
      entityId: studentProfileId,
      before: { gradeId: profile.gradeId },
      after: { gradeId: toGradeId },
    });
    return { ok: true, changed: true, accountGradeId };
  });
}

/**
 * The classes of `gradeId` this student is ACTIVE in here — active classes
 * only, oldest enrolment first. What "Change their grade here" is refused
 * over (Y8), and what "Move them up" leaves (Z4).
 */
export async function currentGradeClassIds(
  db: Db,
  centerId: string,
  studentProfileId: string,
  gradeId: string,
): Promise<string[]> {
  const rows = await db.enrollment.findMany({
    where: scopedWhere(centerId, {
      studentProfileId,
      status: "ACTIVE" as const,
      classGroup: { gradeId, active: true },
    }),
    select: { classGroupId: true },
    orderBy: [{ enrolledAt: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => row.classGroupId);
}

// ── "Move them up" (Z4, D-Z04) ──────────────────────────────────────────────

/** What "Move them to <grade>" will do: leave these classes of `fromGradeId`, then `toGradeId`. */
export type GradeMovePlan = { fromGradeId: string; toGradeId: string; classGroupIds: string[] };

/**
 * The move the warning may offer, or null: the student has a grade here, the
 * target is a **higher** grade of the same system (`isHigherGrade`), and they
 * hold classes of the grade here (with none, "Change their grade here" does
 * the same thing and is not refused).
 */
export async function planGradeMove(
  db: Db,
  centerId: string,
  studentProfileId: string,
  branchGradeId: string | null,
  targetGradeId: string,
): Promise<GradeMovePlan | null> {
  if (!branchGradeId || branchGradeId === targetGradeId) return null;
  const grades = await db.catalogGrade.findMany({
    where: { id: { in: [branchGradeId, targetGradeId] } },
    select: { id: true, sortOrder: true, createdAt: true },
  });
  const from = grades.find((grade) => grade.id === branchGradeId);
  const to = grades.find((grade) => grade.id === targetGradeId);
  if (!from || !to || !isHigherGrade(to, from)) return null;
  const classGroupIds = await currentGradeClassIds(db, centerId, studentProfileId, branchGradeId);
  if (classGroupIds.length === 0) return null;
  return { fromGradeId: branchGradeId, toGradeId: targetGradeId, classGroupIds };
}

export type GradeMoveError = "notFound" | "gradeNotOffered" | "gradeMoveChanged";

export type GradeMoveResult =
  | { ok: true; accountGradeId: string | null; left: number }
  | { ok: false; error: GradeMoveError };

/**
 * The move itself, on the caller's transaction (before the add, which shares
 * it): the profile row locked; the grade here still `fromGradeId` and the
 * classes of it exactly the ones the confirmation named (else
 * `gradeMoveChanged` — the step is shown again); `toGradeId` offered here.
 * Each listed enrolment is ended the way staff **Remove** ends one (REMOVED,
 * `leftByStudentAt` left null — Z4: no later session expects them, rows
 * already written untouched), audited `enrollment.remove` (ids, source
 * `gradeMove`); then `StudentProfile.gradeId` → `toGradeId`, audited
 * `student.promote` with the student page's payload. Never `User.gradeId`.
 */
export async function applyGradeMove(
  tx: Prisma.TransactionClient,
  params: { centerId: string; studentProfileId: string; actorUserId: string; plan: GradeMovePlan },
): Promise<GradeMoveResult> {
  const { centerId, studentProfileId, actorUserId, plan } = params;
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
  if (locked.length === 0) return { ok: false, error: "notFound" };
  const profile = await tx.studentProfile.findUniqueOrThrow({
    where: { id: studentProfileId },
    select: { gradeId: true, user: { select: { gradeId: true } } },
  });
  if (profile.gradeId !== plan.fromGradeId) return { ok: false, error: "gradeMoveChanged" };

  const offered = await centerGradeById(tx, centerId, plan.toGradeId);
  if (!offered || !offered.active || !offered.catalogActive) return { ok: false, error: "gradeNotOffered" };

  const holding = await currentGradeClassIds(tx, centerId, studentProfileId, plan.fromGradeId);
  const named = new Set(plan.classGroupIds);
  if (holding.length !== named.size || holding.some((id) => !named.has(id))) {
    return { ok: false, error: "gradeMoveChanged" };
  }

  const removed = "REMOVED" as const;
  for (const classGroupId of holding) {
    const row = await tx.enrollment.findFirstOrThrow({
      where: scopedWhere(centerId, { classGroupId, studentProfileId }),
      select: { id: true },
    });
    const ended = await tx.enrollment.updateMany({
      where: scopedWhere(centerId, { id: row.id, status: "ACTIVE" as const }),
      data: { status: removed },
    });
    if (ended.count !== 1) return { ok: false, error: "gradeMoveChanged" };
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "enrollment.remove",
      entityType: "Enrollment",
      entityId: row.id,
      before: { status: "ACTIVE" },
      after: { status: removed, classGroupId, studentProfileId, source: "gradeMove" },
    });
  }

  await tx.studentProfile.update({ where: { id: studentProfileId }, data: { gradeId: plan.toGradeId } });
  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "student.promote",
    entityType: "StudentProfile",
    entityId: studentProfileId,
    before: { gradeId: plan.fromGradeId },
    after: { gradeId: plan.toGradeId },
  });
  return { ok: true, accountGradeId: profile.user.gradeId, left: holding.length };
}

// A plain field, not a constructor parameter property (Node's type stripping).
class MoveRollBack<R> extends Error {
  readonly result: R;
  constructor(result: R) {
    super("staff-add: grade move rolled back");
    this.result = result;
  }
}

/**
 * Z4 — "Move them up" and then the add, as ONE transaction: `applyGradeMove`,
 * then `add` on the same transaction. A refused move, or an add that answers
 * `ok: false`, rolls the whole thing back — nothing moved, nothing added —
 * and that refusal is returned as it is.
 */
export async function moveThenAdd<R extends { ok: boolean }>(
  db: PrismaClient,
  params: { centerId: string; studentProfileId: string; actorUserId: string; plan: GradeMovePlan },
  add: (tx: Prisma.TransactionClient) => Promise<R>,
): Promise<
  | { ok: true; result: Extract<R, { ok: true }>; move: Extract<GradeMoveResult, { ok: true }> }
  | { ok: false; refused: "move"; error: GradeMoveError }
  | { ok: false; refused: "add"; result: Extract<R, { ok: false }> }
> {
  type Refusal = { ok: false; refused: "move"; error: GradeMoveError } | { ok: false; refused: "add"; result: Extract<R, { ok: false }> };
  try {
    return await db.$transaction(
      async (tx) => {
        const move = await applyGradeMove(tx, params);
        if (!move.ok) throw new MoveRollBack<Refusal>({ ok: false, refused: "move", error: move.error });
        const result = await add(tx);
        if (!result.ok) throw new MoveRollBack<Refusal>({ ok: false, refused: "add", result: result as Extract<R, { ok: false }> });
        return { ok: true as const, result: result as Extract<R, { ok: true }>, move };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof MoveRollBack) return error.result as Refusal;
    throw error;
  }
}

// ── Enrolment ───────────────────────────────────────────────────────────────

/** Where an enrolment was made — recorded on its audit row. BUG5: "teacher" = by the class's own teacher (`lib/db/teacher-students.ts`). */
export type EnrolSource = "class" | "student" | "session" | "desk" | "termCopy" | "teacher";

export type EnrolError =
  | { error: "notFound" | "classInactive" | "studentBlocked" | "alreadyEnrolled" | "classFull" | "studentInactive" }
  | { error: "sessionFull"; date: Date };

export type EnrolResult = ({ ok: true; enrollment: Enrollment; reactivated: boolean }) | ({ ok: false } & EnrolError);

/**
 * The one staff enrolment (M4's rules, Y8's audit). Staff are not limited by
 * "accepts new students" (only the self-service paths are) — an active class
 * is enough. Runs on the caller's transaction.
 */
export async function enrolStudent(
  tx: Prisma.TransactionClient,
  params: {
    centerId: string;
    classGroupId: string;
    studentProfileId: string;
    actorUserId: string;
    source: EnrolSource;
    /** The session the add was made from (desk, session page) — for the audit row. */
    sessionId?: string;
  },
): Promise<EnrolResult> {
  const { centerId, classGroupId, studentProfileId, actorUserId, source } = params;
  const [classGroup, profile] = await Promise.all([
    tx.classGroup.findFirst({
      where: scopedWhere(centerId, { id: classGroupId }),
      select: { id: true, teacherId: true, active: true },
    }),
    tx.studentProfile.findFirst({
      where: scopedWhere(centerId, { id: studentProfileId }),
      select: { id: true, userId: true },
    }),
  ]);
  if (!classGroup || !profile) return { ok: false, error: "notFound" };
  // R4: a deactivated class takes no new students — reactivate it first.
  if (!classGroup.active) return { ok: false, error: "classInactive" };
  // Both StudentBlock scopes (M15) — no staff override.
  if (await isBlockedFromClass(tx, centerId, classGroup, profile.userId)) return { ok: false, error: "studentBlocked" };

  // Read under the class's lock: of two sends at the same moment the second one
  // sees the first one's enrolment, and writes no second audit row.
  await lockClassRow(tx, centerId, classGroupId);
  // UP2: nobody the branch has deactivated takes a place. Under their record's lock, so a
  // deactivation at the same moment either ends this place too or comes first.
  const [record] = await tx.$queryRaw<{ active: boolean }[]>`
    SELECT "active" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR SHARE`;
  if (!record?.active) return { ok: false, error: "studentInactive" };
  const existing = await tx.enrollment.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentProfileId }),
    select: { status: true },
  });
  if (existing?.status === "ACTIVE") return { ok: false, error: "alreadyEnrolled" };
  if (existing?.status === "BLOCKED") return { ok: false, error: "studentBlocked" };

  const seat = await claimClassSeat(tx, centerId, classGroupId, studentProfileId);
  if (!seat.ok) return seat;

  await writeAuditRow(tx, {
    centerId,
    actorUserId,
    action: "enrollment.create",
    entityType: "Enrollment",
    entityId: seat.enrollment.id,
    before: existing ? { status: existing.status } : null,
    after: {
      status: "ACTIVE",
      classGroupId,
      studentProfileId,
      source,
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    },
  });
  return { ok: true, enrollment: seat.enrollment, reactivated: existing !== null };
}

// ── Enrol and check in (the desk, today's session) ──────────────────────────

export type EnrolAndCheckInResult =
  | {
      ok: true;
      attendee: SessionAttendee;
      payment: Payment | null;
      workbooks: SessionSalesOutcome | null;
      /** Z4 — set when a grade move ran first: how many classes they left. */
      moved: { left: number; accountGradeId: string | null } | null;
    }
  | { ok: false; error: "gradeNotOffered" | "gradeMoveChanged" }
  | ({ ok: false } & EnrolError)
  | { ok: false; error: SessionClosedReason | "branchPaused" | "alreadyCheckedIn" | "noClass" }
  | { ok: false; error: "payment"; paymentError: string }
  // Y14 (D-Y14) — the workbook part was refused (not for stock): nothing was written.
  | { ok: false; error: "workbook"; workbookError: string };

// A plain field, not a constructor parameter property: the gates load this
// module through Node's type stripping, which refuses parameter properties.
class RollBack extends Error {
  readonly result: Exclude<EnrolAndCheckInResult, { ok: true }>;
  constructor(result: Exclude<EnrolAndCheckInResult, { ok: true }>) {
    super("staff-add: rolled back");
    this.result = result;
  }
}

/**
 * "Enrol in the class" at the desk or on today's session page (Y8 decision
 * 2): one transaction — the enrolment (`enrolStudent`, source `desk`), the
 * check-in as an enrolled attendee (`createAttendance`, or — for a "Not
 * arrived" row — that same row made enrolled and checked in again,
 * `recheckInAttendee`), then the payment exactly as `checkInAction` records
 * it (`recordPayment`, frozen snapshots, `payment.record` audited). A refusal
 * at any step rolls the whole thing back. The caller has validated the
 * session (today, open — `validateReceptionSession`) and the permissions.
 */
export async function enrolAndCheckIn(
  db: PrismaClient,
  params: {
    centerId: string;
    session: { id: string; classGroupId: string | null };
    studentProfileId: string;
    actorUserId: string;
    /** Null = check in without recording a payment (a role without `payment.record`, or none chosen). */
    paymentMethodId: string | null;
    /** Y11 (D-Y11) — the payment's discount choice; the session's own by default. */
    discount?: PaymentDiscountChoice;
    /** Y14 (D-Y14) — workbooks bought with the check-in, sold on this same transaction. */
    purchases?: readonly WorkbookPurchase[];
    /** The number of the form the purchases come from (one form, one sale — D-OF-FIX1). */
    mutationId?: string | null;
    /** Z4 — "Move them up": leave the grade here's classes and change it, first, in the same transaction. */
    move?: GradeMovePlan;
    /** AA5 — "Arrived late", on a backdated session only (`createAttendance`). */
    arrivedLate?: boolean;
  },
): Promise<EnrolAndCheckInResult> {
  const { centerId, session, studentProfileId, actorUserId, paymentMethodId, discount, purchases = [] } = params;
  if (!session.classGroupId) return { ok: false, error: "noClass" };
  const classGroupId = session.classGroupId;
  try {
    return await db.$transaction(
      async (tx): Promise<EnrolAndCheckInResult> => {
        // Z4 (D-Z04) — "Move them up" first, on this same transaction: a refused
        // move, or any refusal after it, rolls everything back.
        let moved: { left: number; accountGradeId: string | null } | null = null;
        if (params.move) {
          const move = await applyGradeMove(tx, { centerId, studentProfileId, actorUserId, plan: params.move });
          if (!move.ok) throw new RollBack({ ok: false, error: move.error });
          moved = { left: move.left, accountGradeId: move.accountGradeId };
        }
        const enrolled = await enrolStudent(tx, {
          centerId,
          classGroupId,
          studentProfileId,
          actorUserId,
          source: "desk",
          sessionId: session.id,
        });
        if (!enrolled.ok) throw new RollBack(enrolled);

        let attendee: SessionAttendee;
        const existing = await findAttendee(tx, centerId, session.id, studentProfileId);
        if (existing && existing.attendanceStatus !== "ABSENT") {
          throw new RollBack({ ok: false, error: "alreadyCheckedIn" });
        }
        if (existing) {
          // T5's "Not arrived" row: the same row, now the enrolled student's.
          await tx.sessionAttendee.updateMany({
            where: scopedWhere(centerId, { id: existing.id, attendanceStatus: "ABSENT" as const }),
            data: { enrollmentId: enrolled.enrollment.id, isDropIn: false },
          });
          const rechecked = await recheckInAttendee(
            tx,
            { centerId, attendeeId: existing.id, recordedBy: actorUserId },
            { arrivedLate: params.arrivedLate },
          );
          if (!rechecked.ok) {
            throw new RollBack({ ok: false, error: rechecked.error === "notFound" ? "notFound" : rechecked.error });
          }
          attendee = rechecked.attendee;
        } else {
          try {
            attendee = await createAttendance(
              tx,
              {
                centerId,
                sessionId: session.id,
                studentProfileId,
                enrollmentId: enrolled.enrollment.id,
                isDropIn: false,
                recordedBy: actorUserId,
              },
              { arrivedLate: params.arrivedLate },
            );
          } catch (error) {
            if (error instanceof SessionClosedError) throw new RollBack({ ok: false, error: error.reason });
            throw error;
          }
        }

        let payment: Payment | null = null;
        const payable = attendee.attendanceStatus === "PRESENT" || attendee.attendanceStatus === "LATE";
        if (paymentMethodId && payable) {
          const recorded = await recordPayment(tx, centerId, attendee.id, paymentMethodId, actorUserId, { discount });
          if (!recorded.ok) {
            if (recorded.error !== "alreadyPaid") {
              throw new RollBack({ ok: false, error: "payment", paymentError: recorded.error });
            }
          } else {
            await writePaymentRecordAudit(tx, centerId, actorUserId, recorded.payment);
            payment = recorded.payment;
          }
        }
        // Y14 (D-Y14) — the workbooks ticked, sold on this same transaction with
        // the same method: a refusal other than stock rolls everything back.
        let workbooks: SessionSalesOutcome | null = null;
        if (paymentMethodId && payable && purchases.length > 0) {
          try {
            workbooks = await sellSessionWorkbooksOrThrow(tx, {
              centerId,
              sessionId: session.id,
              purchases,
              paymentMethodId,
              buyer: { kind: "student", studentProfileId },
              sessionAttendeeId: attendee.id,
              actorUserId,
              mutationId: params.mutationId,
            });
          } catch (error) {
            if (error instanceof SessionWorkbookRefusal) {
              throw new RollBack({ ok: false, error: "workbook", workbookError: error.error });
            }
            throw error;
          }
        }
        return { ok: true, attendee, payment, workbooks, moved };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    // Two desks at once: the roster's unique (session, student) key let the
    // other one in, and this transaction rolled back whole (the raw insert
    // reports it as a failed raw query, so the roster is re-read instead).
    if (await findAttendee(db, centerId, session.id, studentProfileId)) {
      return { ok: false, error: "alreadyCheckedIn" };
    }
    throw error;
  }
}
