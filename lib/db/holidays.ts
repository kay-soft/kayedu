import { Prisma, type ConflictPolicy, type PrismaClient, type SessionStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:class-periods` exercises this
// module directly, outside the Next.js runtime. The client is injected.
import { CONFLICT_POLICY, dateKey, DEFAULT_TIMEZONE, type SlotConflictInfo } from "../scheduling.ts";
import { sessionDisplayName, sessionKind, type SessionKind } from "../session-label.ts";
import { writeAuditRow } from "./audit-row.ts";
import { branchTodayKey, livePauseWhere } from "./branch-pauses.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { cancelSession, deriveSessionDisplayStatus, type ConflictRefusal, type DatedConflict } from "./sessions.ts";
import {
  applyRestore,
  loadTaggedSessions,
  planRestore,
  restorableSessions,
  type RestorePlan,
  type TaggedSession,
} from "./session-restore.ts";
import { describeConflicts, OPEN_CLASS_SESSION, writeConfirmedConflictAudit } from "./slot-conflicts.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * The branch's holiday calendar (docs/00 §5.1 "Holidays", D-Y06; docs/02
 * §11). A holiday is a date no class meets on:
 *
 * - **The engine skips it** whenever it creates sessions (R4, unchanged —
 *   `lib/db/class-sessions.ts`'s `holidayKeys`).
 * - **Adding one cancels that day** (Y6 — reverses R4's delete). Every session
 *   of the branch on the date that has not started, is not closed and holds no
 *   attendance or active payment — class sessions, extra sessions and one-time
 *   sessions alike — is cancelled **through `cancelSession`** (its open
 *   bookings and `SESSION_CANCELLED` notices with it) and tagged
 *   `Session.holidayId`, stamped with the holiday's own `createdAt`. Sessions
 *   already started or closed, or with records, are left alone and listed for
 *   staff to cancel by hand.
 * - **Removing one** (decides OD-10): a holiday still in the future offers to
 *   restore exactly the sessions it cancelled — still tagged, still CANCELLED,
 *   untouched since — through the one restore path a branch pause also uses
 *   (`lib/db/session-restore.ts`), under the confirmation contract: a clash is
 *   listed; WARN restores it once confirmed (audited
 *   `schedule.conflict.confirm`), DENY leaves that session cancelled. Bookings
 *   are not restored. "Keep cancelled" deletes the holiday and leaves the
 *   sessions cancelled. A holiday in the past is only deleted. Deleting the row
 *   clears every remaining tag (`ON DELETE SET NULL`).
 *
 * Every read and write is `centerId`-scoped (rule 1). The audit rows carry
 * ids, the date and counts — never the holiday's typed name (D-20).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const CANCELLED: SessionStatus = "CANCELLED";

/**
 * A busy day cancels (or restores) dozens of sessions, each through
 * `cancelSession`'s own locks, bookings and notices — more than the default
 * budget over a pooled connection, as a pause found. This transaction's alone.
 */
const HOLIDAY_TRANSACTION_OPTIONS = { maxWait: WRITE_TRANSACTION_OPTIONS.maxWait, timeout: 60_000 } as const;

async function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if ("$transaction" in db) return (db as PrismaClient).$transaction(fn, HOLIDAY_TRANSACTION_OPTIONS);
  return fn(db);
}

async function branchScheduling(db: Db, centerId: string): Promise<{ timeZone: string; policy: ConflictPolicy }> {
  const settings = await db.centerSettings.findUnique({ where: { centerId }, select: { timezone: true } });
  // Z3 (D-Z03 item 4): the stored policy is never read — every branch warns.
  return { timeZone: settings?.timezone ?? DEFAULT_TIMEZONE, policy: CONFLICT_POLICY };
}

/** One session as the holiday dialog lists it. */
export type HolidaySessionLine = {
  id: string;
  label: string;
  kind: SessionKind;
  startTime: string;
  endTime: string;
};

/** Why a session on the date is left alone. */
export type HolidayKeptReason = "started" | "records";

const DAY_SESSION_SELECT = {
  id: true,
  classGroupId: true,
  isManual: true,
  status: true,
  date: true,
  startTime: true,
  endTime: true,
  closedAt: true,
  rescheduledToId: true,
  timezone: true,
  backdatedAt: true,
  title: true,
  subject: { select: { nameAr: true, nameEn: true } },
  grade: { select: { nameAr: true, nameEn: true } },
  educationSystem: { select: { nameAr: true, nameEn: true } },
  classGroup: {
    select: {
      subject: { select: { nameAr: true, nameEn: true } },
      grade: { select: { nameAr: true, nameEn: true } },
      educationSystem: { select: { nameAr: true, nameEn: true } },
    },
  },
  // Y16 — a revision is listed as one.
  kind: true,
  _count: {
    select: {
      attendees: true,
      payments: { where: { voided: false, refunded: false } },
      bookings: { where: { status: { in: ["PENDING", "CONFIRMED"] }, sessionAttendeeId: null } },
    },
  },
} satisfies Prisma.SessionSelect;

type DaySession = Prisma.SessionGetPayload<{ select: typeof DAY_SESSION_SELECT }>;

function lineOf(locale: string, row: DaySession | TaggedSession): HolidaySessionLine {
  return {
    id: row.id,
    label: sessionDisplayName(locale, row),
    kind: sessionKind(row as Parameters<typeof sessionKind>[0]),
    startTime: row.startTime,
    endTime: row.endTime,
  };
}

/**
 * The branch's sessions on `date`, split into what a holiday cancels and what
 * it leaves alone. A cancelled session, a rescheduled-away original and a
 * deactivated class's open sessions are not part of the day (they occupy
 * nothing, `OPEN_CLASS_SESSION`).
 */
async function holidayDay(db: Db, centerId: string, date: Date, now: Date) {
  const { timeZone } = await branchScheduling(db, centerId);
  const rows = await db.session.findMany({
    where: scopedWhere(centerId, { date, status: { not: CANCELLED }, rescheduledToId: null, ...OPEN_CLASS_SESSION }),
    select: DAY_SESSION_SELECT,
    orderBy: [{ startTime: "asc" }, { id: "asc" }],
  });
  const cancel: DaySession[] = [];
  const kept: { row: DaySession; reason: HolidayKeptReason }[] = [];
  for (const row of rows) {
    if (deriveSessionDisplayStatus(row, now, timeZone) !== "SCHEDULED") kept.push({ row, reason: "started" });
    else if (row._count.attendees > 0 || row._count.payments > 0) kept.push({ row, reason: "records" });
    else cancel.push(row);
  }
  return { cancel, kept };
}

// ── Add ─────────────────────────────────────────────────────────────────────

export type HolidayAddPreview = {
  /** A holiday already exists on this date. */
  duplicate: boolean;
  cancel: HolidaySessionLine[];
  kept: (HolidaySessionLine & { reason: HolidayKeptReason })[];
  /** Open single-session bookings the cancellations cancel with them. */
  bookings: number;
};

/** What adding a holiday on `date` would do — read only (the confirmation's list). */
export async function previewHolidayAdd(
  db: Db,
  centerId: string,
  date: Date,
  locale: string,
  now: Date = new Date(),
): Promise<HolidayAddPreview> {
  const [existing, day] = await Promise.all([
    db.holiday.count({ where: scopedWhere(centerId, { date }) }),
    holidayDay(db, centerId, date, now),
  ]);
  return {
    duplicate: existing > 0,
    cancel: day.cancel.map((row) => lineOf(locale, row)),
    kept: day.kept.map(({ row, reason }) => ({ ...lineOf(locale, row), reason })),
    bookings: day.cancel.reduce((sum, row) => sum + row._count.bookings, 0),
  };
}

export type HolidayAddResult =
  | { ok: true; holidayId: string; cancelled: number; kept: number; bookings: number }
  | { ok: false; error: "duplicateDate" };

/**
 * Adds the holiday and cancels its day, in one transaction: the row, then
 * each cancellable session through `cancelSession` (its own closure guard,
 * `hasPayments` refusal, F6 booking cancellation and W1 notices), tagged with
 * the holiday and stamped with its `createdAt`. A session refused there
 * (a payment landed meanwhile, it was closed) is kept and counted. Audited
 * `holiday.create` on the same transaction.
 */
export async function addHoliday(
  db: PrismaClient,
  input: { centerId: string; date: Date; name: string | null; actorUserId: string | null },
  now: Date = new Date(),
): Promise<HolidayAddResult> {
  try {
    return await inTransaction(db, async (tx): Promise<HolidayAddResult> => {
      if ((await tx.holiday.count({ where: scopedWhere(input.centerId, { date: input.date }) })) > 0) {
        return { ok: false, error: "duplicateDate" };
      }
      const holiday = await tx.holiday.create({
        data: { centerId: input.centerId, date: input.date, name: input.name, createdAt: now },
      });
      const day = await holidayDay(tx, input.centerId, input.date, now);
      let cancelled = 0;
      let bookings = 0;
      for (const row of day.cancel) {
        const result = await cancelSession(tx, input.centerId, row.id, {
          now,
          holiday: { id: holiday.id, stampedAt: holiday.createdAt },
        });
        if (result.ok) {
          cancelled += 1;
          bookings += result.bookingsCancelled;
        }
      }
      const kept = day.kept.length + (day.cancel.length - cancelled);
      await writeAuditRow(tx, {
        centerId: input.centerId,
        actorUserId: input.actorUserId,
        action: "holiday.create",
        entityType: "Holiday",
        entityId: holiday.id,
        after: { date: dateKey(input.date), cancelled, kept, bookings },
      });
      return { ok: true, holidayId: holiday.id, cancelled, kept, bookings };
    });
  } catch (error) {
    // Two adds of one date at once: the unique index is the backstop.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "duplicateDate" };
    }
    throw error;
  }
}

// ── Remove ──────────────────────────────────────────────────────────────────

type HolidayRow = { id: string; date: Date; createdAt: Date };

/** The restore plan removing `holiday` would run (read only — the preview and the write share it). */
async function holidayRestorePlan(
  db: Db,
  centerId: string,
  holiday: HolidayRow,
  locale: string,
  now: Date,
): Promise<{ past: boolean; policy: ConflictPolicy; plan: RestorePlan; tagged: number }> {
  const [{ timeZone, policy }, today] = await Promise.all([
    branchScheduling(db, centerId),
    branchTodayKey(db, centerId, now),
  ]);
  const past = dateKey(holiday.date) < today;
  if (past) return { past, policy, plan: { clear: [], conflicted: [] }, tagged: 0 };
  const tag = { holidayId: holiday.id };
  const [tagged, pauses] = await Promise.all([
    loadTaggedSessions(db, centerId, tag),
    db.branchPause.findMany({ where: livePauseWhere(centerId, today), select: { startDate: true, endDate: true } }),
  ]);
  const restorable = restorableSessions(tagged, {
    stampedAt: holiday.createdAt,
    now,
    timeZone,
    // U5: a session is never put back inside a current or upcoming pause.
    excludeDate: (key) => pauses.some((pause) => dateKey(pause.startDate) <= key && dateKey(pause.endDate) >= key),
  });
  // WARN: a clash comes back once confirmed, so later ones are checked against
  // it; DENY: a clash stays cancelled and occupies nothing.
  const plan = await planRestore(db, centerId, restorable, { locale, restoreConflicted: policy === "WARN" });
  return { past, policy, plan, tagged: tagged.length };
}

export type HolidayRemovalPreview =
  | { ok: false; error: "notFound" }
  | {
      ok: true;
      /** The holiday's date is before the branch's today — Remove only deletes it. */
      past: boolean;
      policy: ConflictPolicy;
      /** Sessions that come back with nothing in the way. */
      restore: HolidaySessionLine[];
      /** Sessions that would double-book (WARN: restored once confirmed; DENY: stay cancelled). */
      conflicted: HolidaySessionLine[];
      /** Every clash, print-ready, for the conflict notice. */
      conflicts: SlotConflictInfo[];
      /** Tagged sessions that cannot come back (started, changed since, class deactivated, inside a pause). */
      keptOther: number;
    };

/** What removing a holiday would offer — read only. */
export async function previewHolidayRemoval(
  db: Db,
  centerId: string,
  holidayId: string,
  locale: string,
  now: Date = new Date(),
): Promise<HolidayRemovalPreview> {
  const holiday = await db.holiday.findFirst({
    where: scopedWhere(centerId, { id: holidayId }),
    select: { id: true, date: true, createdAt: true },
  });
  if (!holiday) return { ok: false, error: "notFound" };
  const { past, policy, plan, tagged } = await holidayRestorePlan(db, centerId, holiday, locale, now);
  return {
    ok: true,
    past,
    policy,
    restore: plan.clear.map((row) => lineOf(locale, row)),
    conflicted: plan.conflicted.map(({ session }) => lineOf(locale, session)),
    conflicts: await describeConflicts(
      db,
      centerId,
      plan.conflicted.flatMap(({ conflicts }) => conflicts),
      locale,
    ),
    keptOther: past ? 0 : tagged - plan.clear.length - plan.conflicted.length,
  };
}

export type HolidayRemoveResult =
  | { ok: true; restored: number; keptConflicts: number; keptOther: number; conflicts: DatedConflict[] }
  | ConflictRefusal
  | { ok: false; error: "notFound" };

/**
 * Removes the holiday. `restore` false ("Keep cancelled") or a past holiday:
 * the row is deleted and its sessions stay cancelled (their tag cleared). With
 * `restore`: the plan above, under the confirmation contract — WARN with a
 * clash and no `confirmConflicts` refuses with the list and writes nothing;
 * confirmed, every clash is restored and recorded (`schedule.conflict.confirm`);
 * DENY restores only the clear ones. Audited `holiday.remove`.
 */
export async function removeHoliday(
  db: PrismaClient,
  input: {
    centerId: string;
    holidayId: string;
    restore: boolean;
    confirmConflicts: boolean;
    actorUserId: string | null;
    locale: string;
  },
  now: Date = new Date(),
): Promise<HolidayRemoveResult> {
  return inTransaction(db, async (tx): Promise<HolidayRemoveResult> => {
    // Serializes two removals of one holiday (the second finds nothing).
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Holiday" WHERE "id" = ${input.holidayId} AND "centerId" = ${input.centerId} FOR UPDATE`;
    if (locked.length === 0) return { ok: false, error: "notFound" };
    const holiday = await tx.holiday.findUniqueOrThrow({
      where: { id: input.holidayId },
      select: { id: true, date: true, createdAt: true },
    });

    let restored = 0;
    let keptConflicts = 0;
    let keptOther = 0;
    let confirmed: DatedConflict[] = [];
    const { past, policy, plan, tagged } = await holidayRestorePlan(tx, input.centerId, holiday, input.locale, now);
    if (input.restore && !past) {
      const clashes = plan.conflicted.flatMap(({ conflicts }) => conflicts);
      if (policy === "WARN" && clashes.length > 0 && !input.confirmConflicts) {
        return { ok: false, error: "conflictsNeedConfirmation", conflicts: clashes };
      }
      const tag = { holidayId: holiday.id };
      const back = policy === "WARN" ? [...plan.clear, ...plan.conflicted.map(({ session }) => session)] : plan.clear;
      const restoredIds = new Set(await applyRestore(tx, input.centerId, back, { tag, stampedAt: holiday.createdAt }));
      restored = restoredIds.size;
      if (policy === "WARN") {
        for (const { session, conflicts } of plan.conflicted) {
          if (!restoredIds.has(session.id)) continue;
          await writeConfirmedConflictAudit(tx, {
            centerId: input.centerId,
            actorUserId: input.actorUserId,
            entityType: "Session",
            entityId: session.id,
            context: "holiday.remove",
            conflicts,
          });
        }
        confirmed = clashes;
      } else {
        keptConflicts = plan.conflicted.length;
      }
      keptOther = tagged - restored - keptConflicts;
    } else {
      keptOther = tagged;
    }

    // Clears every tag still pointing at it (ON DELETE SET NULL).
    await tx.holiday.delete({ where: { id: holiday.id } });
    await writeAuditRow(tx, {
      centerId: input.centerId,
      actorUserId: input.actorUserId,
      action: "holiday.remove",
      entityType: "Holiday",
      entityId: holiday.id,
      before: { date: dateKey(holiday.date) },
      after: { restore: input.restore && !past, restored, keptConflicts, keptOther },
    });
    return { ok: true, restored, keptConflicts, keptOther, conflicts: confirmed };
  });
}
