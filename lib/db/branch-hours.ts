import { Prisma, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — the class engine, the request writers and the
// gates use this module outside the Next.js runtime. The client is injected.
import {
  HOURS_NOTE_MAX,
  MAX_HOURS_DATES,
  dayHoursError,
  hoursOn,
  isDayKey,
  outsideDay,
  outsideHoursConflicts,
  sameDayHours,
  shiftDay,
  type BranchHoursBook,
  type BranchHoursView,
  type DayHours,
  type WeeklyHoursRow,
} from "../branch-hours.ts";
import { sessionDisplayName } from "../session-label.ts";
import { localDisplayName } from "../person-name.ts";
import { dateKey, dayMarker, generateOccurrenceDates, zonedClock, type ScheduleConflict } from "../scheduling.ts";
import { writeAuditRow } from "./audit-row.ts";
import { centerTimeZone, WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { OPEN_CLASS_SESSION } from "./slot-conflicts.ts";
import { scopedData, scopedWhere } from "./tenant-scope.ts";

/**
 * AA14 (U2, D-AA14-6…9) — **a branch's opening hours**: the one place they are
 * read and written. The rule itself (an exception wins over the weekly row; no
 * hours set = no restriction) is `lib/branch-hours.ts`.
 *
 * - **Teachers are refused**: `requestHoursRefusal`, asked by every writer that
 *   files a request.
 * - **Branch staff are warned**: `hoursConflicts` gives the class engine and
 *   every session writer "hours" lines beside the double-bookings, under the
 *   same "I understand" confirmation (R3), audited `outsideHours: true`.
 * - **Editing the hours** never moves or cancels anything: the sessions the new
 *   hours leave outside are listed first (`HoursNeedConfirmation`), then "Save
 *   anyway". Holidays (Y6) are what cancel a day.
 *
 * Every read and write is `centerId`-scoped (rule 1). The audit rows carry
 * days and times only — never a special day's note (D-20).
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const HOURS_SELECT = { opensAt: true, closesAt: true, closed: true } as const;

/** The branch's weekly rows, and its special days from `from` to `to` ("YYYY-MM-DD", inclusive). */
export async function loadBranchHours(db: Db, centerId: string, range: { from: string; to: string }): Promise<BranchHoursBook> {
  const [weekly, exceptions] = await Promise.all([
    db.branchWeeklyHours.findMany({ where: scopedWhere(centerId), select: { dayOfWeek: true, ...HOURS_SELECT }, orderBy: { dayOfWeek: "asc" } }),
    db.branchHoursException.findMany({
      where: scopedWhere(centerId, { date: { gte: dayMarker(range.from), lte: dayMarker(range.to) } }),
      select: { date: true, ...HOURS_SELECT },
    }),
  ]);
  return { weekly, exceptions: exceptions.map((row) => ({ ...row, date: dateKey(row.date) })) };
}

/** The hours that hold at a branch on one day; null = none set (no restriction). */
export async function branchHoursFor(db: Db, centerId: string, date: Date): Promise<DayHours | null> {
  const day = dateKey(date);
  return hoursOn(await loadBranchHours(db, centerId, { from: day, to: day }), day);
}

/** That day's hours when the time is not wholly inside them; null when it is (or none are set). */
export async function outsideHours(db: Db, centerId: string, date: Date, start: string, end: string): Promise<DayHours | null> {
  return outsideDay(await branchHoursFor(db, centerId, date), start, end);
}

/**
 * The "hours" lines for the sessions a staff write is about to put on the
 * schedule. PERSONAL workspaces have no hours rows, so nothing is ever listed
 * for one.
 */
export async function hoursConflicts(
  db: Db,
  centerId: string,
  slots: readonly { date: Date; startTime: string; endTime: string }[],
): Promise<(ScheduleConflict & { date: string })[]> {
  if (slots.length === 0) return [];
  const days = slots.map((slot) => dateKey(slot.date)).sort();
  const book = await loadBranchHours(db, centerId, { from: days[0], to: days[days.length - 1] });
  return outsideHoursConflicts(book, slots.map((slot) => ({ day: dateKey(slot.date), startTime: slot.startTime, endTime: slot.endTime })));
}

// ── Teachers' requests ──────────────────────────────────────────────────────

export type HoursRefusal = {
  error: "outsideBranchHours";
  /** The first day it falls outside, and that day's hours — what the message names. */
  day: string;
  hours: DayHours;
};

/**
 * Why a teacher's request is refused by the opening hours, or null: a session
 * (new or moved) on its day; a class on **every** date its weekly rows give in
 * the period, from today and leaving out the branch's holidays (no session is
 * made there). A request with no period is checked against the weekly hours.
 */
export async function requestHoursRefusal(
  db: Db,
  centerId: string,
  request:
    | { date: string; startTime: string; endTime: string }
    | { slots: readonly { dayOfWeek: number; startTime: string; endTime: string }[]; startDate: string | null; endDate: string | null },
  now: Date = new Date(),
): Promise<HoursRefusal | null> {
  if ("date" in request) {
    if (!isDayKey(request.date)) return null;
    const hours = await outsideHours(db, centerId, dayMarker(request.date), request.startTime, request.endTime);
    return hours ? { error: "outsideBranchHours", day: request.date, hours } : null;
  }
  const today = zonedClock(now, await centerTimeZone(db, centerId)).dayKey;
  const from = request.startDate && request.startDate > today ? request.startDate : today;
  // No period named (a request filed before Y9's fields): one week shows every weekday.
  const to = request.endDate ?? shiftDay(from, 6);
  if (from > to) return null;
  const [book, holidays] = await Promise.all([
    loadBranchHours(db, centerId, { from, to }),
    db.holiday.findMany({ where: scopedWhere(centerId, { date: { gte: dayMarker(from), lte: dayMarker(to) } }), select: { date: true } }),
  ]);
  if (book.weekly.length === 0 && book.exceptions.length === 0) return null;
  const closedDates = new Set(holidays.map((row) => dateKey(row.date)));
  let first: HoursRefusal | null = null;
  for (const slot of request.slots) {
    for (const date of generateOccurrenceDates(slot, dayMarker(from), dayMarker(to), closedDates)) {
      const day = dateKey(date);
      if (first && day >= first.day) break;
      const hours = outsideDay(hoursOn(book, day), slot.startTime, slot.endTime);
      if (!hours) continue;
      first = { error: "outsideBranchHours", day, hours };
      break;
    }
  }
  return first;
}

// ── Settings → Opening hours ────────────────────────────────────────────────

export type SpecialDay = DayHours & { id: string; date: string; note: string | null };

/** What the settings page shows: the week, and the special days from today and before it (newest first, bounded). */
export async function branchHoursSettings(
  db: Db,
  centerId: string,
  now: Date = new Date(),
): Promise<{ today: string; weekly: WeeklyHoursRow[]; upcoming: SpecialDay[]; past: SpecialDay[] }> {
  const today = zonedClock(now, await centerTimeZone(db, centerId)).dayKey;
  const select = { id: true, date: true, note: true, ...HOURS_SELECT } as const;
  const [weekly, upcoming, past] = await Promise.all([
    db.branchWeeklyHours.findMany({ where: scopedWhere(centerId), select: { dayOfWeek: true, ...HOURS_SELECT }, orderBy: { dayOfWeek: "asc" } }),
    db.branchHoursException.findMany({ where: scopedWhere(centerId, { date: { gte: dayMarker(today) } }), select, orderBy: { date: "asc" }, take: 400 }),
    db.branchHoursException.findMany({ where: scopedWhere(centerId, { date: { lt: dayMarker(today) } }), select, orderBy: { date: "desc" }, take: 60 }),
  ]);
  const line = (row: (typeof upcoming)[number]): SpecialDay => ({ ...row, date: dateKey(row.date) });
  return { today, weekly, upcoming: upcoming.map(line), past: past.map(line) };
}

/** Null when the branch has set no hours. `upcoming`: the special days of the next two weeks — never their notes. */
export async function branchHoursView(db: Db, centerId: string, now: Date = new Date()): Promise<BranchHoursView | null> {
  const day = zonedClock(now, await centerTimeZone(db, centerId)).dayKey;
  const book = await loadBranchHours(db, centerId, { from: day, to: shiftDay(day, 14) });
  if (book.weekly.length === 0 && book.exceptions.length === 0) return null;
  return {
    day,
    today: hoursOn(book, day),
    weekly: [...book.weekly],
    upcoming: [...book.exceptions].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export const MAX_LISTED_OUTSIDE = 20;

export type OutsideSession = { id: string; label: string; teacher: string; date: string; startTime: string; endTime: string; hours: DayHours };

export type HoursNeedConfirmation = { ok: false; error: "sessionsOutsideHours"; sessions: OutsideSession[]; total: number };

export type HoursError = "invalidHours" | "invalidDates" | "noteTooLong" | "notFound" | "duplicateDate";

export type SaveHoursResult = { ok: true; saved: number } | HoursNeedConfirmation | { ok: false; error: HoursError };

const NAME_PAIR = { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } as const;
const LABEL = { select: { nameAr: true, nameEn: true } } as const;

/**
 * The coming sessions — not cancelled, not moved, not closed — that `next`
 * leaves outside the hours, on the days whose hours it changes: a session
 * already outside on another day was accepted before and is not listed again.
 */
async function sessionsLeftOutside(
  tx: Tx,
  centerId: string,
  book: { before: BranchHoursBook; next: BranchHoursBook },
  days: { from: string; only?: readonly string[] },
  locale: string,
): Promise<{ sessions: OutsideSession[]; total: number }> {
  const rows = await tx.session.findMany({
    where: scopedWhere(centerId, {
      date: days.only ? { in: days.only.filter((day) => day >= days.from).map(dayMarker) } : { gte: dayMarker(days.from) },
      status: { not: "CANCELLED" as const },
      rescheduledToId: null,
      closedAt: null,
      ...OPEN_CLASS_SESSION,
    }),
    select: { id: true, date: true, startTime: true, endTime: true },
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
  });
  const outside = rows.flatMap((row) => {
    const day = dateKey(row.date);
    const next = hoursOn(book.next, day);
    if (sameDayHours(hoursOn(book.before, day), next)) return [];
    const hours = outsideDay(next, row.startTime, row.endTime);
    return hours ? [{ id: row.id, date: day, startTime: row.startTime, endTime: row.endTime, hours }] : [];
  });
  const listed = outside.slice(0, MAX_LISTED_OUTSIDE);
  if (listed.length === 0) return { sessions: [], total: 0 };

  const details = await tx.session.findMany({
    where: scopedWhere(centerId, { id: { in: listed.map((row) => row.id) } }),
    select: {
      id: true,
      teacherId: true,
      title: true,
      subject: LABEL,
      grade: LABEL,
      educationSystem: LABEL,
      classGroup: { select: { subject: LABEL, grade: LABEL, educationSystem: LABEL } },
    },
  });
  const teachers = await tx.membership.findMany({
    where: scopedWhere(centerId, { role: "TEACHER" as const, userId: { in: [...new Set(details.map((row) => row.teacherId))] } }),
    select: { userId: true, ...NAME_PAIR, user: { select: NAME_PAIR } },
  });
  const teacherName = new Map(teachers.map((row) => [row.userId, localDisplayName(row, row.user, locale)]));
  const byId = new Map(details.map((row) => [row.id, row]));
  return {
    total: outside.length,
    sessions: listed.map((row) => {
      const detail = byId.get(row.id);
      return {
        ...row,
        label: detail ? sessionDisplayName(locale, detail) : "",
        teacher: detail ? (teacherName.get(detail.teacherId) ?? "") : "",
      };
    }),
  };
}

export type HoursActor = { actorUserId: string; confirmed: boolean; locale: string; now?: Date };

/** Two saves of one branch's hours at once: the second waits, then sees the first's. */
async function lockHours(tx: Tx, centerId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`branch-hours:${centerId}`}, 0))`;
}

const auditHours = (hours: DayHours) => ({ opensAt: hours.opensAt, closesAt: hours.closesAt, closed: hours.closed });

const cleanHours = (hours: DayHours): DayHours => (hours.closed ? { closed: true, opensAt: null, closesAt: null } : { closed: false, opensAt: hours.opensAt, closesAt: hours.closesAt });

/**
 * Saves the whole week — seven rows, one per day — or, with `null`, removes it
 * (the branch has no weekly hours again; its special days stay). Audited
 * `branch.hours.update` with the days as they were and as they are.
 */
export async function saveWeeklyHours(
  db: PrismaClient,
  centerId: string,
  week: readonly WeeklyHoursRow[] | null,
  actor: HoursActor,
): Promise<SaveHoursResult> {
  const rows = week?.map((row) => ({ dayOfWeek: row.dayOfWeek, ...cleanHours(row) })) ?? [];
  if (week) {
    const days = new Set(rows.map((row) => row.dayOfWeek));
    if (rows.length !== 7 || days.size !== 7 || ![0, 1, 2, 3, 4, 5, 6].every((day) => days.has(day))) return { ok: false, error: "invalidHours" };
    if (rows.some((row) => dayHoursError(row) !== null)) return { ok: false, error: "invalidHours" };
  }
  return db.$transaction(async (tx): Promise<SaveHoursResult> => {
    await lockHours(tx, centerId);
    const today = zonedClock(actor.now ?? new Date(), await centerTimeZone(tx, centerId)).dayKey;
    const before = await loadBranchHours(tx, centerId, { from: today, to: "9999-12-31" });
    const left = await sessionsLeftOutside(tx, centerId, { before, next: { weekly: rows, exceptions: before.exceptions } }, { from: today }, actor.locale);
    if (left.total > 0 && !actor.confirmed) return { ok: false, error: "sessionsOutsideHours", ...left };

    await tx.branchWeeklyHours.deleteMany({ where: scopedWhere(centerId) });
    if (rows.length > 0) await tx.branchWeeklyHours.createMany({ data: rows.map((row) => scopedData(centerId, row)) });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      action: "branch.hours.update",
      entityType: "Center",
      entityId: centerId,
      before: { days: before.weekly.map((row) => ({ dayOfWeek: row.dayOfWeek, ...auditHours(row) })) },
      after: { days: rows, ...(left.total > 0 ? { sessionsOutside: left.total } : {}) },
    });
    return { ok: true, saved: rows.length };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type SpecialDaysInput = DayHours & { dates: readonly string[]; note: string | null; repeatNextWeek?: boolean };

/**
 * Special hours on one or several dates, today or later. A date that already
 * has special hours takes the new ones (one row a day). "Repeat for next week"
 * adds the same days a week on. Audited per date.
 */
export async function saveSpecialDays(db: PrismaClient, centerId: string, input: SpecialDaysInput, actor: HoursActor): Promise<SaveHoursResult> {
  const hours = cleanHours(input);
  const note = input.note?.trim() || null;
  const dates = [...new Set(input.dates.flatMap((day) => (input.repeatNextWeek ? [day, shiftDay(day, 7)] : [day])))].sort();
  if (dates.length === 0 || dates.length > MAX_HOURS_DATES * 2 || !dates.every(isDayKey)) return { ok: false, error: "invalidDates" };
  if (dayHoursError(hours) !== null) return { ok: false, error: "invalidHours" };
  if (note !== null && note.length > HOURS_NOTE_MAX) return { ok: false, error: "noteTooLong" };

  return db.$transaction(async (tx): Promise<SaveHoursResult> => {
    await lockHours(tx, centerId);
    const today = zonedClock(actor.now ?? new Date(), await centerTimeZone(tx, centerId)).dayKey;
    if (dates[0] < today) return { ok: false, error: "invalidDates" };
    const before = await loadBranchHours(tx, centerId, { from: dates[0], to: dates[dates.length - 1] });
    const next = {
      weekly: before.weekly,
      exceptions: [...before.exceptions.filter((row) => !dates.includes(row.date)), ...dates.map((date) => ({ date, ...hours }))],
    };
    const left = await sessionsLeftOutside(tx, centerId, { before, next }, { from: today, only: dates }, actor.locale);
    if (left.total > 0 && !actor.confirmed) return { ok: false, error: "sessionsOutsideHours", ...left };

    const held = await tx.branchHoursException.findMany({
      where: scopedWhere(centerId, { date: { in: dates.map(dayMarker) } }),
      select: { id: true, date: true, ...HOURS_SELECT },
    });
    const byDay = new Map(held.map((row) => [dateKey(row.date), row]));
    for (const day of dates) {
      const current = byDay.get(day);
      const row = current
        ? await tx.branchHoursException.update({ where: { id: current.id, centerId }, data: { ...hours, note }, select: { id: true } })
        : await tx.branchHoursException.create({ data: scopedData(centerId, { date: dayMarker(day), ...hours, note }), select: { id: true } });
      await writeAuditRow(tx, {
        centerId,
        actorUserId: actor.actorUserId,
        action: current ? "branch.hours.exception.update" : "branch.hours.exception.create",
        entityType: "BranchHoursException",
        entityId: row.id,
        ...(current ? { before: { date: day, ...auditHours(current) } } : {}),
        after: { date: day, ...auditHours(hours) },
      });
    }
    return { ok: true, saved: dates.length };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Edits one coming special day — its date, hours or note. */
export async function updateSpecialDay(
  db: PrismaClient,
  centerId: string,
  id: string,
  input: DayHours & { date: string; note: string | null },
  actor: HoursActor,
): Promise<SaveHoursResult> {
  const hours = cleanHours(input);
  const note = input.note?.trim() || null;
  if (!isDayKey(input.date)) return { ok: false, error: "invalidDates" };
  if (dayHoursError(hours) !== null) return { ok: false, error: "invalidHours" };
  if (note !== null && note.length > HOURS_NOTE_MAX) return { ok: false, error: "noteTooLong" };

  return db.$transaction(async (tx): Promise<SaveHoursResult> => {
    await lockHours(tx, centerId);
    const today = zonedClock(actor.now ?? new Date(), await centerTimeZone(tx, centerId)).dayKey;
    const current = await tx.branchHoursException.findFirst({
      where: scopedWhere(centerId, { id }),
      select: { id: true, date: true, ...HOURS_SELECT },
    });
    // A day that has passed is kept as it was.
    if (!current || dateKey(current.date) < today) return { ok: false, error: "notFound" };
    if (input.date < today) return { ok: false, error: "invalidDates" };
    const from = dateKey(current.date);
    if (from !== input.date && (await tx.branchHoursException.count({ where: scopedWhere(centerId, { date: dayMarker(input.date) }) })) > 0) {
      return { ok: false, error: "duplicateDate" };
    }
    const days = [from, input.date].sort();
    const before = await loadBranchHours(tx, centerId, { from: days[0], to: days[1] });
    const next = {
      weekly: before.weekly,
      exceptions: [...before.exceptions.filter((row) => row.date !== from), { date: input.date, ...hours }],
    };
    const left = await sessionsLeftOutside(tx, centerId, { before, next }, { from: today, only: [...new Set(days)] }, actor.locale);
    if (left.total > 0 && !actor.confirmed) return { ok: false, error: "sessionsOutsideHours", ...left };
    await tx.branchHoursException.update({ where: { id, centerId }, data: { date: dayMarker(input.date), ...hours, note } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      action: "branch.hours.exception.update",
      entityType: "BranchHoursException",
      entityId: id,
      before: { date: from, ...auditHours(current) },
      after: { date: input.date, ...auditHours(hours) },
    });
    return { ok: true, saved: 1 };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** Deletes one special day; that date follows the weekly hours again. */
export async function deleteSpecialDay(db: PrismaClient, centerId: string, id: string, actor: HoursActor): Promise<SaveHoursResult> {
  return db.$transaction(async (tx): Promise<SaveHoursResult> => {
    await lockHours(tx, centerId);
    const current = await tx.branchHoursException.findFirst({
      where: scopedWhere(centerId, { id }),
      select: { id: true, date: true, ...HOURS_SELECT },
    });
    if (!current) return { ok: false, error: "notFound" };
    const today = zonedClock(actor.now ?? new Date(), await centerTimeZone(tx, centerId)).dayKey;
    const day = dateKey(current.date);
    const before = await loadBranchHours(tx, centerId, { from: day, to: day });
    const left = await sessionsLeftOutside(tx, centerId, { before, next: { weekly: before.weekly, exceptions: [] } }, { from: today, only: [day] }, actor.locale);
    if (left.total > 0 && !actor.confirmed) return { ok: false, error: "sessionsOutsideHours", ...left };
    await tx.branchHoursException.deleteMany({ where: scopedWhere(centerId, { id }) });
    await writeAuditRow(tx, {
      centerId,
      actorUserId: actor.actorUserId,
      action: "branch.hours.exception.delete",
      entityType: "BranchHoursException",
      entityId: id,
      before: { date: day, ...auditHours(current) },
    });
    return { ok: true, saved: 1 };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** "Repeat for next week": the same hours and note seven days later. */
export async function repeatSpecialDay(db: PrismaClient, centerId: string, id: string, actor: HoursActor): Promise<SaveHoursResult> {
  const row = await db.branchHoursException.findFirst({ where: scopedWhere(centerId, { id }), select: { date: true, note: true, ...HOURS_SELECT } });
  if (!row) return { ok: false, error: "notFound" };
  return saveSpecialDays(db, centerId, { dates: [shiftDay(dateKey(row.date), 7)], closed: row.closed, opensAt: row.opensAt, closesAt: row.closesAt, note: row.note }, actor);
}
