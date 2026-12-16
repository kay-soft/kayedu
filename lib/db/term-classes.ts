import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:class-periods` runs this module
// directly, outside the Next.js runtime (docs/02 §5). The client is injected.
import { classSeatLimit } from "../rooms.ts";
import { centreTimeZone, classPeriodError, todayInTimezone, weeklySlotsError } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isOffered } from "./catalog.ts";
import {
  createClassWithSessions,
  deactivateClass,
  previewNewClassSessions,
  type CreateClassResult,
  type DatedConflict,
  type SessionSyncReport,
  type SessionWithPayments,
} from "./class-sessions.ts";
import { classRoomSetFrom, ROOM_SET_SELECT } from "./room-sets.ts";
import { enrolStudent, type EnrolError } from "./staff-add.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * A term's classes, together (AA5, D-AA5-3, docs/00 §5.1 "Class periods and
 * centre terms"). Two things a branch does when one term gives way to the
 * next, each through the writers that already exist:
 *
 * - **Copy to next term** (`previewClassCopy`, `copyClassToTerm`) — a class is
 *   made again at another period: same teacher, education system, grade,
 *   subject, weekly slots, rooms, price, cut, late threshold and joining
 *   options. One class = one transaction (`createClassWithSessions`), so one
 *   that fails leaves the others alone. With "Move the students", every ACTIVE
 *   enrolment is enrolled in the new class by the one staff writer
 *   (`enrolStudent`, source `termCopy`): its seat limit and blocks are checked
 *   again, and a student who does not fit is skipped and named, never forced.
 *   **The old class is never written** — it runs to its own end date, its
 *   enrolments included.
 * - **End this term's classes now** (`endTermClasses`) — every active class
 *   linked to the term is deactivated by the unchanged `deactivateClass` (R4).
 *
 * A class belongs to a term through `ClassGroup.termId`, which is for grouping
 * only. Every read and write is scoped by `centerId` (CLAUDE.md rule 1).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** The most classes one copy takes — the picker's own limit, re-checked by the actions. */
export const MAX_CLASSES_PER_COPY = 60;

/**
 * A class and its whole roster are one transaction: an enrolment is about a
 * dozen statements, so a full hall needs longer than a plain class write.
 */
const COPY_LIMITS = { maxWait: 10_000, timeout: 120_000 } as const;

// ── Where to ────────────────────────────────────────────────────────────────

export type CopyTarget = { termId: string } | { startDate: Date; endDate: Date };

/** The period new classes take — and the term they join, when one was chosen. */
export type CopyPeriod = { termId: string | null; startDate: Date; endDate: Date };

export type CopyTargetError = "termNotFound" | "targetOver" | "endBeforeStart" | "periodTooLong";

/**
 * The target's dates: the term's own (an active term of this centre) or the
 * typed ones, the start never before the branch's today — a class made in the
 * middle of a term starts now, as in the New class dialog (AA1).
 */
export async function resolveCopyPeriod(
  db: Db,
  centerId: string,
  target: CopyTarget,
  now: Date = new Date(),
): Promise<{ ok: true; period: CopyPeriod } | { ok: false; error: CopyTargetError }> {
  let chosen: CopyPeriod;
  if ("termId" in target) {
    const term = await db.centerTerm.findFirst({
      where: scopedWhere(centerId, { id: target.termId, active: true }),
      select: { id: true, startDate: true, endDate: true },
    });
    if (!term) return { ok: false, error: "termNotFound" };
    chosen = { termId: term.id, startDate: term.startDate, endDate: term.endDate };
  } else {
    const error = classPeriodError(target.startDate, target.endDate);
    if (error) return { ok: false, error };
    chosen = { termId: null, startDate: target.startDate, endDate: target.endDate };
  }
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  const today = todayInTimezone(centreTimeZone(settings), now);
  if (chosen.endDate < today) return { ok: false, error: "targetOver" };
  return { ok: true, period: { ...chosen, startDate: chosen.startDate < today ? today : chosen.startDate } };
}

// ── One class ───────────────────────────────────────────────────────────────

/** Why a class cannot be copied as it is. Any other engine refusal comes back as its own key. */
export type CopyClassRefusal =
  | "notFound"
  | "alreadyInTerm"
  | "systemRequired"
  | "notOffered"
  | "teacherInactive"
  | "slotsRequired"
  | "noPrimary"
  | Exclude<Extract<CreateClassResult, { ok: false }>["error"], "conflict" | "conflictsNeedConfirmation">;

function copySource(db: Db, centerId: string, classGroupId: string) {
  return db.classGroup.findFirst({
    where: scopedWhere(centerId, { id: classGroupId }),
    select: {
      id: true,
      teacherId: true,
      subjectId: true,
      gradeId: true,
      educationSystemId: true,
      termId: true,
      price: true,
      centerShareType: true,
      centerShareValue: true,
      lateThresholdMinutes: true,
      acceptsNewStudents: true,
      requiresConfirmation: true,
      sessionBookingMode: true,
      maxBookingSeats: true,
      ...ROOM_SET_SELECT,
      schedules: {
        select: { dayOfWeek: true, startTime: true, endTime: true },
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      },
    },
  });
}

type CopySource = NonNullable<Awaited<ReturnType<typeof copySource>>>;

/** A copy is a new class: it must be one the New class dialog could make today. */
async function copyRefusal(
  db: Db,
  centerId: string,
  source: CopySource,
  period: CopyPeriod,
): Promise<CopyClassRefusal | null> {
  if (period.termId !== null && source.termId === period.termId) return "alreadyInTerm";
  if (!source.educationSystemId) return "systemRequired";
  if (!source.roomId) return "noPrimary";
  const slots = weeklySlotsError(source.schedules, { required: true });
  if (slots) return slots.error;
  const [teacher, offered] = await Promise.all([
    db.membership.findFirst({
      where: scopedWhere(centerId, { userId: source.teacherId, role: "TEACHER" as const, active: true }),
      select: { id: true },
    }),
    isOffered(db, centerId, source.educationSystemId, source.gradeId, source.subjectId),
  ]);
  if (!teacher) return "teacherInactive";
  return offered ? null : "notOffered";
}

/** The class's ACTIVE enrolments, in the order they joined — who gets a seat first when there are too few. */
function activeRoster(db: Db, centerId: string, classGroupId: string) {
  return db.enrollment.findMany({
    where: scopedWhere(centerId, { classGroupId, status: "ACTIVE" as const }),
    select: { studentProfileId: true, studentProfile: { select: { active: true } } },
    orderBy: [{ enrolledAt: "asc" }, { id: "asc" }],
  });
}

export type ClassCopyPreview = {
  classGroupId: string;
  refusal: CopyClassRefusal | null;
  /** Sessions the new class would have. */
  sessions: number;
  /** Every room or teacher clash over the whole new period — the list the save checks. */
  conflicts: DatedConflict[];
  /** Students who would be asked to move (ACTIVE enrolments). */
  students: number;
  /** The new class's seats; 0 = no limit. */
  seats: number;
};

/** What copying one class would do. Writes nothing; the copy re-checks all of it. */
export async function previewClassCopy(
  db: Db,
  centerId: string,
  classGroupId: string,
  period: CopyPeriod,
  options: { now?: Date; locale?: string } = {},
): Promise<ClassCopyPreview> {
  const none = { classGroupId, sessions: 0, conflicts: [], students: 0, seats: 0 };
  const source = await copySource(db, centerId, classGroupId);
  if (!source) return { ...none, refusal: "notFound" };
  const roomSet = classRoomSetFrom(source);
  const [refusal, students] = await Promise.all([
    copyRefusal(db, centerId, source, period),
    db.enrollment.count({ where: scopedWhere(centerId, { classGroupId, status: "ACTIVE" as const }) }),
  ]);
  const seats = classSeatLimit(roomSet.capacity, source);
  if (refusal) return { ...none, refusal, students, seats };
  const preview = await previewNewClassSessions(
    db,
    centerId,
    {
      teacherId: source.teacherId,
      roomId: source.roomId,
      extraRoomIds: roomSet.extraRoomIds,
      startDate: period.startDate,
      endDate: period.endDate,
      slots: source.schedules,
    },
    options,
  );
  return { classGroupId, refusal: null, sessions: preview.created, conflicts: preview.conflicts, students, seats };
}

/** A student who stayed behind, and why. */
export type SkippedStudent = { studentProfileId: string; reason: EnrolError["error"] | "studentInactive" };

export type CopyClassResult =
  | { ok: true; classGroupId: string; report: SessionSyncReport; enrolled: number; skipped: SkippedStudent[] }
  | { ok: false; error: CopyTargetError | CopyClassRefusal }
  | { ok: false; error: "conflict" | "conflictsNeedConfirmation"; conflicts: DatedConflict[] };

/**
 * Copies one class into the target period, in one transaction: the new class
 * with its slots and every session (`createClassWithSessions`, with the same
 * one conflict decision as any new class), then — `moveStudents` — its roster,
 * one `enrolStudent` each. Audited `classGroup.copyToTerm` on the new class
 * (ids and counts only), beside the engine's `classGroup.create` and each
 * `enrollment.create`.
 */
export async function copyClassToTerm(
  db: PrismaClient,
  centerId: string,
  input: { classGroupId: string; target: CopyTarget; moveStudents: boolean },
  options: { confirmConflicts: boolean; actorUserId: string; now?: Date; locale?: string },
): Promise<CopyClassResult> {
  const resolved = await resolveCopyPeriod(db, centerId, input.target, options.now);
  if (!resolved.ok) return resolved;
  const { period } = resolved;
  const source = await copySource(db, centerId, input.classGroupId);
  if (!source) return { ok: false, error: "notFound" };
  const refusal = await copyRefusal(db, centerId, source, period);
  if (refusal) return { ok: false, error: refusal };

  let enrolled = 0;
  const skipped: SkippedStudent[] = [];
  const created = await createClassWithSessions(
    db,
    centerId,
    {
      teacherId: source.teacherId,
      subjectId: source.subjectId,
      gradeId: source.gradeId,
      educationSystemId: source.educationSystemId,
      roomId: source.roomId!,
      extraRoomIds: classRoomSetFrom(source).extraRoomIds,
      price: source.price,
      centerShareType: source.centerShareType,
      centerShareValue: source.centerShareValue,
      lateThresholdMinutes: source.lateThresholdMinutes,
      acceptsNewStudents: source.acceptsNewStudents,
      requiresConfirmation: source.requiresConfirmation,
      sessionBookingMode: source.sessionBookingMode,
      maxBookingSeats: source.maxBookingSeats,
      overCapacityEnabled: source.overCapacityEnabled,
      maxStudents: source.maxStudents,
      startDate: period.startDate,
      endDate: period.endDate,
      termId: period.termId,
      slots: source.schedules,
    },
    {
      confirmConflicts: options.confirmConflicts,
      actorUserId: options.actorUserId,
      now: options.now,
      locale: options.locale,
    },
    {
      after: async (tx, classGroupId) => {
        for (const row of input.moveStudents ? await activeRoster(tx, centerId, source.id) : []) {
          // A student the branch switched off is not brought along (staff re-activate them first).
          if (!row.studentProfile.active) {
            skipped.push({ studentProfileId: row.studentProfileId, reason: "studentInactive" });
            continue;
          }
          const result = await enrolStudent(tx, {
            centerId,
            classGroupId,
            studentProfileId: row.studentProfileId,
            actorUserId: options.actorUserId,
            source: "termCopy",
          });
          if (result.ok) enrolled += 1;
          else skipped.push({ studentProfileId: row.studentProfileId, reason: result.error });
        }
        await writeAuditRow(tx, {
          centerId,
          actorUserId: options.actorUserId,
          action: "classGroup.copyToTerm",
          entityType: "ClassGroup",
          entityId: classGroupId,
          after: {
            fromClassGroupId: source.id,
            classGroupId,
            termId: period.termId,
            moveStudents: input.moveStudents,
            enrolled,
            skipped: skipped.length,
          },
        });
      },
    },
    COPY_LIMITS,
  );
  if (!created.ok) return created;
  return { ok: true, classGroupId: created.classGroupId, report: created.report, enrolled, skipped };
}

// ── End a term's classes ────────────────────────────────────────────────────

/** How many active classes each of the centre's terms has — what "End this term's classes now" would end. */
export async function activeClassCountsByTerm(db: Db, centerId: string): Promise<Map<string, number>> {
  const rows = await db.classGroup.groupBy({
    by: ["termId"],
    where: scopedWhere(centerId, { active: true, termId: { not: null } }),
    _count: { _all: true },
  });
  return new Map(rows.flatMap((row) => (row.termId ? [[row.termId, row._count._all] as const] : [])));
}

export type EndTermClassesResult =
  | {
      ok: true;
      classes: number;
      sessionsDeleted: number;
      sessionsCancelled: number;
      /** Sessions left as they are because they hold payments: void or refund, then cancel. */
      withPayments: (SessionWithPayments & { classGroupId: string })[];
    }
  | { ok: false; error: "notFound" };

/**
 * Deactivates every active class linked to the term, each in its own
 * transaction through `deactivateClass` (R4) with its own audit row, then one
 * `term.endClasses` row with the counts. Enrolments stay ACTIVE, so a class can
 * be reactivated as it was. Run again, it ends only what is still active.
 */
export async function endTermClasses(
  db: PrismaClient,
  centerId: string,
  termId: string,
  options: { actorUserId: string; now?: Date },
): Promise<EndTermClassesResult> {
  const term = await db.centerTerm.findFirst({ where: scopedWhere(centerId, { id: termId }), select: { id: true } });
  if (!term) return { ok: false, error: "notFound" };
  const classes = await db.classGroup.findMany({
    where: scopedWhere(centerId, { termId, active: true }),
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const outcome = {
    ok: true as const,
    classes: 0,
    sessionsDeleted: 0,
    sessionsCancelled: 0,
    withPayments: [] as (SessionWithPayments & { classGroupId: string })[],
  };
  for (const { id } of classes) {
    const result = await deactivateClass(db, centerId, id, { actorUserId: options.actorUserId, now: options.now });
    // Someone else ended it in the meantime: nothing left to do for this one.
    if (!result.ok) continue;
    outcome.classes += 1;
    outcome.sessionsDeleted += result.deleted;
    outcome.sessionsCancelled += result.cancelled;
    outcome.withPayments.push(...result.withPayments.map((session) => ({ ...session, classGroupId: id })));
  }
  await writeAuditRow(db, {
    centerId,
    actorUserId: options.actorUserId,
    action: "term.endClasses",
    entityType: "CenterTerm",
    entityId: termId,
    after: {
      classes: outcome.classes,
      sessionsDeleted: outcome.sessionsDeleted,
      sessionsCancelled: outcome.sessionsCancelled,
      sessionsWithPayments: outcome.withPayments.length,
    },
  });
  return outcome;
}
