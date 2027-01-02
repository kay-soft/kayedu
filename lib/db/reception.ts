import type { AssessmentType, AttendanceStatus, Prisma, PrismaClient, SessionKind as SessionKindColumn, SessionStatus } from "@prisma/client";

// Relative imports on purpose — `npm run check:reception` exercises this module
// directly, outside the Next.js runtime (same reasoning as lib/db/sessions.ts).
// The Prisma client is injected for the same reason.
import { centerIdsMatch, parseScannedStudentInput } from "../id-card.ts";
import { expectedAt } from "../expected-at.ts";
import { dateKey, sessionOpenDay, todayInTimezone, zonedClock } from "../scheduling.ts";
import { effectiveCapacity, effectiveRoomIds } from "../rooms.ts";
import { isOptionalSession } from "../session-kinds.ts";
import { sessionDisplayName, sessionKind, type SessionKind } from "../session-label.ts";
import { findAttendee, isStudentBlockedFromSession } from "./attendance.ts";
import {
  deriveSessionDisplayStatus,
  sessionListSelect,
  type SessionDisplayStatus,
} from "./sessions.ts";
import { sessionTimeZone } from "./session-lifecycle.ts";
import { branchPauseRefusal } from "./branch-pauses.ts";
import {
  SESSION_DISCOUNT_SELECT,
  sessionDiscountStamp,
  sessionDiscountView,
  type SessionDiscountView,
} from "./discounts.ts";
import { examLines, openExamsOf } from "./session-exams.ts";
import { sessionHoursView } from "./session-hours.ts";
import type { SessionHoursView } from "../session-hours.ts";
import { OPEN_CLASS_SESSION } from "./slot-conflicts.ts";
import { inIdOrder, studentMatches } from "./people-search.ts";
import { privateLabels } from "./private-label.ts";
import { notLetInAt } from "./required-entry.ts";
import { localDisplayName, localPersonName, otherLanguageName } from "../person-name.ts";
import { studentFacts, studentFactsInclude, type StudentFacts } from "../student-facts.ts";

/**
 * The reception desk's reads (R7) — **the one query behind both the page's
 * "Today's sessions" cards and the student session picker**, so the two can
 * never disagree about what is open, who teaches it or what it is called. No
 * money logic and no write lives here: check-in is `checkInAction`, closing is
 * `endSessionAction`, the split is `lib/money.ts`. Everything is filtered by
 * `centerId` (CLAUDE.md rule 1).
 */

type Db = PrismaClient | Prisma.TransactionClient;

const CANCELLED = "CANCELLED" as const;
const PRESENT_OR_LATE: AttendanceStatus[] = ["PRESENT", "LATE"];

// ── Today's sessions ────────────────────────────────────────────────────────

/** What the signed-in role may do on a card — resolved by the caller from the permission matrix. */
export type ReceptionPermissions = {
  checkIn: boolean;
  end: boolean;
  /** AA6, AA14 — `session.hours.change`: Overtime on a live card; `cut` and `voidPayments` are what its dialog may do. */
  hours?: { cut: boolean; voidPayments: boolean } | null;
};

/** Whether a card offers "End session": hidden, shown-but-disabled (not started yet) or live. */
export type EndControl = "hidden" | "disabled" | "enabled";

export type ReceptionSessionCard = {
  id: string;
  /** `lib/session-label.ts` — a one-time session shows its own title. */
  label: string;
  kind: SessionKind;
  /** Y16 (D-Y16) — a revision or (BUG7) an exam: badged, and never offers "Enrol in the class". */
  optional: boolean;
  /** The centre-local teacher name (the TEACHER membership's own record); null if none is on file. */
  teacherName: string | null;
  startTime: string;
  endTime: string;
  /** Primary room first, then the combined extras. */
  rooms: string[];
  displayStatus: SessionDisplayStatus;
  closed: boolean;
  /** Closed by the end-of-day sweep rather than by staff. */
  autoClosed: boolean;
  /** PRESENT + LATE on the roster — one grouped query for the whole list. */
  checkedIn: number;
  /**
   * Y6 — what this session's rooms hold (`effectiveCapacity`, 0 = no limit
   * set). The desk never refuses past it (attendance is uncapped); the card
   * shows "22 of 20 seats — over the room's capacity" in amber.
   */
  roomSeats: number;
  /** Piastres, straight from `Session.priceSnapshot` — what a payment would freeze. */
  price: number;
  /** Y11 — the session-wide discount (null = none) and its stamp, for the confirm panel and the card's badge. */
  discount: SessionDiscountView | null;
  discountStamp: string;
  /** Not closed, cancelled or rescheduled: a student can still be checked in. */
  acceptsCheckIn: boolean;
  canAttend: boolean;
  end: EndControl;
  /** AA6 (T21) — what Overtime opens on: a live session, for whoever may change its hours; else null. */
  overtime: { session: SessionHoursView; slot: { teacherId: string; roomIds: string[]; classGroupId: string | null } } | null;
  canViewReceipt: boolean;
};

/** Live first, then upcoming by start time, then ended last. */
const STATUS_ORDER: Record<SessionDisplayStatus, number> = {
  LIVE: 0,
  SCHEDULED: 1,
  COMPLETED: 2,
  CANCELLED: 3,
  RESCHEDULED: 3,
};

export async function loadReceptionSessions(
  db: Db,
  params: {
    centerId: string;
    locale: string;
    timeZone: string;
    now: Date;
    permissions: ReceptionPermissions;
  },
): Promise<ReceptionSessionCard[]> {
  const { centerId, locale, timeZone, now, permissions } = params;

  const listed = sessionListSelect(centerId);
  const rows = await db.session.findMany({
    where: {
      centerId,
      date: todayInTimezone(timeZone, now),
      // A cancelled or rescheduled session never happened at this desk, and a
      // deactivated class's sessions are gone unless they are closed records.
      status: { not: CANCELLED },
      rescheduledToId: null,
      ...OPEN_CLASS_SESSION,
    },
    orderBy: [{ startTime: "asc" }],
    select: {
      ...listed,
      closeMode: true,
      ...SESSION_DISCOUNT_SELECT,
      // AA6 — Overtime's facts, on the same statement: the cut a payment would
      // freeze now and how many payments stand on the session.
      centerShareType: true,
      centerShareValue: true,
      scheduledStartTime: true,
      originalStartTime: true,
      classGroup: { select: { ...listed.classGroup.select, centerShareType: true, centerShareValue: true } },
      _count: { select: { ...listed._count.select, payments: { where: { voided: false, refunded: false } } } },
      // FIX1 — when its online exam is open: Overtime does not move it. The times alone (D-W11).
      assessments: openExamsOf(now, { drafts: false }),
    },
  });
  if (rows.length === 0) return [];

  const sessionIds = rows.map((row) => row.id);
  const teacherIds = [...new Set(rows.map((row) => row.teacherId))];
  const [counts, memberships] = await Promise.all([
    // One grouped query for every card's count (no N+1).
    db.sessionAttendee.groupBy({
      by: ["sessionId"],
      where: { centerId, sessionId: { in: sessionIds }, attendanceStatus: { in: PRESENT_OR_LATE } },
      _count: { _all: true },
    }),
    db.membership.findMany({
      where: { centerId, role: "TEACHER", userId: { in: teacherIds } },
      include: { user: true },
    }),
  ]);
  const checkedInBySession = new Map(counts.map((row) => [row.sessionId, row._count._all]));
  const teacherNameByUserId = new Map(
    memberships.map((membership) => [membership.userId, localDisplayName(membership, membership.user, locale)]),
  );

  const cards = rows.map((row): ReceptionSessionCard => {
    const displayStatus = deriveSessionDisplayStatus(row, now, timeZone);
    const closed = displayStatus === "COMPLETED";
    const acceptsCheckIn = !closed;
    return {
      id: row.id,
      label: sessionDisplayName(locale, row),
      kind: sessionKind(row),
      optional: isOptionalSession(row),
      teacherName: teacherNameByUserId.get(row.teacherId) ?? null,
      startTime: row.startTime,
      endTime: row.endTime,
      rooms: [row.room, ...row.extraRooms.map((extra) => extra.room)]
        .filter((room): room is NonNullable<typeof room> => room !== null)
        .map((room) => room.name),
      displayStatus,
      closed,
      autoClosed: closed && row.closeMode === "AUTO",
      checkedIn: checkedInBySession.get(row.id) ?? 0,
      roomSeats: effectiveCapacity(
        [row.room, ...row.extraRooms.map((extra) => extra.room)].filter(
          (room): room is NonNullable<typeof room> => room !== null,
        ),
      ),
      price: row.priceSnapshot,
      discount: sessionDiscountView(row),
      discountStamp: sessionDiscountStamp(row),
      acceptsCheckIn,
      canAttend: acceptsCheckIn && permissions.checkIn,
      end: !permissions.end || closed ? "hidden" : displayStatus === "LIVE" ? "enabled" : "disabled",
      overtime:
        permissions.hours && displayStatus === "LIVE"
          ? {
              session: sessionHoursView(row, {
                live: true,
                activePayments: row._count.payments,
                canVoid: permissions.hours.voidPayments,
                // Nothing to cut on a free session.
                canChangeCut: permissions.hours.cut && row.priceSnapshot > 0,
                exams: examLines(row.assessments, row, row.timezone ?? timeZone, locale),
              }),
              slot: {
                teacherId: row.teacherId,
                roomIds: effectiveRoomIds(row.room?.id ?? null, row.extraRooms.map((extra) => extra.room.id)),
                classGroupId: row.classGroupId,
              },
            }
          : null,
      canViewReceipt: closed,
    };
  });

  return cards.sort(
    (a, b) =>
      STATUS_ORDER[a.displayStatus] - STATUS_ORDER[b.displayStatus] ||
      a.startTime.localeCompare(b.startTime) ||
      a.id.localeCompare(b.id),
  );
}

/** "Session name · Teacher · 4:00 PM" — the one label every picker uses; time formatting stays at the call site. */
export function sessionPickerParts(card: Pick<ReceptionSessionCard, "label" | "teacherName">): string[] {
  return [card.label, card.teacherName].filter((part): part is string => Boolean(part));
}

// ── Session mode: is this id one the desk may attend? ───────────────────────

export type ReceptionSessionRefusal =
  | "notFound"
  | "notToday"
  | "cancelled"
  | "rescheduled"
  | "closed"
  | "inactive"
  | "branchPaused";

export type ReceptionSessionCheck =
  | {
      ok: true;
      session: {
        id: string;
        date: Date;
        startTime: string;
        endTime: string;
        teacherId: string;
        classGroupId: string | null;
        /** Y16 — REVISION, and EXAM (BUG7): nobody enrols through it. */
        kind: SessionKindColumn;
        priceSnapshot: number;
        /** Y8 — the grade the grade check compares with: the class's, or a one-time session's own. */
        gradeId: string | null;
        /** BUG3: with the grade, what a student being added is checked against. */
        educationSystemId: string | null;
        /** ADD5: with the rest above, what "required to enter" asks about this session. */
        status: SessionStatus;
        rescheduledToId: string | null;
        timezone: string | null;
      };
    }
  | { ok: false; reason: ReceptionSessionRefusal };

/**
 * Session mode lives in the URL (`?session=<id>`), so the id is **untrusted
 * input on every request** and is re-validated here every time: it must be a
 * session of this centre, dated today in the centre's timezone (or added
 * today after its own date — AA5), and not cancelled, rescheduled or closed. A session id from another centre is
 * indistinguishable from one that does not exist (`notFound`).
 */
export async function validateReceptionSession(
  db: Db,
  params: { centerId: string; sessionId: string; timeZone: string; now: Date },
): Promise<ReceptionSessionCheck> {
  const { centerId, sessionId, timeZone, now } = params;
  const row = await db.session.findFirst({
    where: { id: sessionId, centerId },
    select: {
      id: true,
      date: true,
      startTime: true,
      endTime: true,
      status: true,
      rescheduledToId: true,
      closedAt: true,
      teacherId: true,
      classGroupId: true,
      // Y16 — a revision offers no "Enrol in the class".
      kind: true,
      priceSnapshot: true,
      timezone: true,
      backdatedAt: true,
      gradeId: true,
      educationSystemId: true,
      classGroup: { select: { active: true, gradeId: true, educationSystemId: true } },
    },
  });
  if (!row) return { ok: false, reason: "notFound" };
  if (row.status === CANCELLED) return { ok: false, reason: "cancelled" };
  if (row.rescheduledToId) return { ok: false, reason: "rescheduled" };
  if (row.closedAt || deriveSessionDisplayStatus(row, now, timeZone) === "COMPLETED") {
    return { ok: false, reason: "closed" };
  }
  // "Today" for this session is its own frozen timezone's day (D-14); a
  // backdated one is today's on the day it was added (AA5), so its students
  // and payments are recorded from the session's page.
  const zone = sessionTimeZone(row, timeZone);
  if (dateKey(sessionOpenDay(row, zone)) !== zonedClock(now, zone).dayKey) {
    return { ok: false, reason: "notToday" };
  }
  if (row.classGroup && !row.classGroup.active) return { ok: false, reason: "inactive" };
  // U5: the desk attends nothing while a branch pause covers today.
  if (await branchPauseRefusal(db, centerId, { whilePausedToday: true, now })) {
    return { ok: false, reason: "branchPaused" };
  }
  return {
    ok: true,
    session: {
      id: row.id,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      teacherId: row.teacherId,
      classGroupId: row.classGroupId,
      kind: row.kind,
      status: row.status,
      rescheduledToId: row.rescheduledToId,
      timezone: zone,
      priceSnapshot: row.priceSnapshot,
      gradeId: row.classGroup ? row.classGroup.gradeId : row.gradeId,
      educationSystemId: row.classGroup ? row.classGroup.educationSystemId : row.educationSystemId,
    },
  };
}

// ── Resolving what was scanned or typed ─────────────────────────────────────

export type ReceptionStudent = {
  id: string;
  userId: string;
  name: string;
  code: string;
  /** AA9 (T1): grade, system, this branch's phone, Linked / Not linked — in the desk's language. */
  facts: StudentFacts;
  active: boolean;
};

export type ResolveStudentResult =
  | { kind: "empty" }
  | { kind: "student"; student: ReceptionStudent }
  /** Several students match a typed name/phone fragment — pick one. */
  | { kind: "candidates"; students: ReceptionStudent[] }
  | { kind: "notFound" }
  /** A real student, but deactivated at this centre. */
  | { kind: "inactive"; student: ReceptionStudent }
  /** A card for another centre. Says nothing about whether the student exists there. */
  | { kind: "otherBranch" }
  /** Card-shaped but not readable (typically a non-English keyboard layout). */
  | { kind: "unreadable" };

const MAX_CANDIDATES = 8;

type StudentRow = Prisma.StudentProfileGetPayload<{ include: ReturnType<typeof studentFactsInclude> }>;

/** What the desk shows of the students it found. ADD6: of a teacher's private student, whose they are and who contacts them. */
export async function toReceptionStudents(db: Db, centerId: string, rows: readonly StudentRow[], locale: string): Promise<ReceptionStudent[]> {
  const labels = await privateLabels(db, centerId, rows, locale);
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    name: localDisplayName(row, row.user, locale),
    code: row.studentCode,
    facts: studentFacts(locale, row, { privateOf: labels.get(row.id) }),
    active: row.active,
  }));
}

/**
 * A scan or a typed value → the student it names, **inside this centre only**.
 * A full card payload for another centre is refused on its centre id alone,
 * before any lookup — the answer never depends on, or reveals, anything stored
 * elsewhere. A bare numeric code is tried as a student code first and then as
 * a phone/name fragment; other text is the same bounded search the type-ahead
 * runs.
 */
export async function resolveStudentInput(
  db: Db,
  /** Z12: `locale` is the desk's page language — names are shown in it. */
  params: { centerId: string; raw: string; locale: string },
): Promise<ResolveStudentResult> {
  const { centerId, raw } = params;
  const parsed = parseScannedStudentInput(raw);

  const byCode = (studentCode: string) =>
    db.studentProfile.findFirst({ where: { centerId, studentCode }, include: studentFactsInclude(centerId) });

  const one = async (row: StudentRow): Promise<ResolveStudentResult> => {
    const [student] = await toReceptionStudents(db, centerId, [row], params.locale);
    return student.active ? { kind: "student", student } : { kind: "inactive", student };
  };

  const search = async (text: string): Promise<ResolveStudentResult> => {
    // AA14 (U1): real matches only, exact code first (lib/search.ts).
    const matches = await studentMatches(db, centerId, { query: text, where: { active: true }, locale: params.locale });
    const ids = matches.slice(0, MAX_CANDIDATES).map((row) => row.id);
    const rows = inIdOrder(
      ids,
      await db.studentProfile.findMany({ where: { centerId, id: { in: ids } }, include: studentFactsInclude(centerId) }),
    );
    if (rows.length === 0) return { kind: "notFound" };
    if (rows.length === 1) return one(rows[0]);
    return { kind: "candidates", students: await toReceptionStudents(db, centerId, rows, params.locale) };
  };

  switch (parsed.kind) {
    case "empty":
      return { kind: "empty" };
    case "unreadable":
      return { kind: "unreadable" };
    case "payload": {
      if (!centerIdsMatch(parsed.centerId, centerId)) return { kind: "otherBranch" };
      const row = await byCode(parsed.studentCode);
      return row ? one(row) : { kind: "notFound" };
    }
    case "code": {
      const row = await byCode(parsed.studentCode);
      return row ? one(row) : search(parsed.studentCode);
    }
    case "text":
      return search(parsed.text);
  }
}

// ── Can this student be checked in to this session? ─────────────────────────

export type StudentSessionState =
  /** `booked` (F6): a CONFIRMED single-session booking — still a drop-in at the same price. */
  | { outcome: "ready"; enrolled: boolean; booked: boolean }
  | { outcome: "already"; status: "PRESENT" | "LATE"; recordedAt: Date }
  | { outcome: "blocked" };

/**
 * The pre-confirm look at one student against one (already validated)
 * session. It only reads: "already" when a PRESENT/LATE roster row exists —
 * an ABSENT one is "Not arrived" and checks in again (T5) — (no duplicate is
 * ever written — `checkInAction` re-checks under the unique key regardless),
 * "blocked" for either `StudentBlock` scope, otherwise "ready" with whether
 * they are actively enrolled in the session's class (a student who is not is
 * checked in as a drop-in, exactly as before) and — F6 — whether they booked
 * this one session online (shown "Booked" instead of Drop-in; price, payment
 * and the drop-in row itself are unchanged).
 */
export async function studentSessionState(
  db: Db,
  params: {
    centerId: string;
    session: { id: string; teacherId: string; classGroupId: string | null };
    student: Pick<ReceptionStudent, "id" | "userId">;
  },
): Promise<StudentSessionState> {
  const { centerId, session, student } = params;
  const existing = await findAttendee(db, centerId, session.id, student.id);
  // T5: an ABSENT row on this (validated live) session is "Not arrived" — reset
  // by a void or refund, corrected to Absent, or a drop-in who never came —
  // and can be checked in again. Only PRESENT/LATE is "already".
  if (existing && existing.attendanceStatus !== "ABSENT") {
    return { outcome: "already", status: existing.attendanceStatus, recordedAt: existing.recordedAt };
  }
  if (await isStudentBlockedFromSession(db, centerId, session, student.userId)) {
    return { outcome: "blocked" };
  }
  const enrollment = session.classGroupId
    ? await db.enrollment.findFirst({
        where: {
          centerId,
          classGroupId: session.classGroupId,
          studentProfileId: student.id,
          status: "ACTIVE",
        },
        select: { id: true },
      })
    : null;
  const booking = enrollment
    ? null
    : await db.sessionBooking.findFirst({
        where: { centerId, sessionId: session.id, studentId: student.userId, status: "CONFIRMED" },
        select: { id: true },
      });
  return { outcome: "ready", enrolled: enrollment !== null, booked: booking !== null };
}

// ── The open sessions a student could be checked in to ──────────────────────

/**
 * For the non-session flow: which of today's cards this student may be
 * checked in to — only sessions that still accept check-in, and with those
 * the one to preselect when exactly one of them is on the student's active
 * enrolments (it still needs the confirm). Reads the cards `loadReceptionSessions`
 * already produced plus one query for the student's enrolled classes.
 */
export async function openSessionsForStudent(
  db: Db,
  params: { centerId: string; studentProfileId: string; cards: ReceptionSessionCard[] },
): Promise<{ options: ReceptionSessionCard[]; preselectId: string | null; enrolledIds: string[] }> {
  const { centerId, studentProfileId, cards } = params;
  const options = cards.filter((card) => card.canAttend);
  if (options.length === 0) return { options, preselectId: null, enrolledIds: [] };

  const enrolled = await db.session.findMany({
    where: {
      centerId,
      id: { in: options.map((card) => card.id) },
      classGroup: { enrollments: { some: { centerId, studentProfileId, status: "ACTIVE" } } },
    },
    select: { id: true },
  });
  return {
    options,
    preselectId: enrolled.length === 1 ? enrolled[0].id : null,
    // Y8 — the sessions whose class the student is in: no "Enrol in the class" choice there.
    enrolledIds: enrolled.map((row) => row.id),
  };
}

// ── The people of the selected session ──────────────────────────────────────

export type DeskPerson = {
  studentProfileId: string;
  name: string;
  /** The name in the other language: found by, never shown. */
  altName: string;
  code: string;
  /** How they belong here: enrolled in the class, booked this session, or neither. */
  as: "enrolled" | "booked" | "dropIn";
  /** PRESENT or LATE once they are in; null while they have not arrived. */
  arrived: "PRESENT" | "LATE" | null;
  /** ADD6: whose private student. The branch has no number for them. */
  privateOf: string[] | null;
  /** ADD5: came, and was not let in. */
  notLetIn: AssessmentType | null;
};

export type DeskPeople = {
  /** Not arrived first, then whoever is in; each by name. */
  people: DeskPerson[];
  arrived: number;
  /** ADD8: who is in by a name alone. They are nobody's row in this list. */
  fastNames: number;
};

/**
 * UP2 (D-UP2-1): who the session being attended is for, as its own page lists
 * them: expected by enrolment (`expectedAt`), booked, or already on its list.
 * It reads only; a press on a row opens the confirm panel a scan opens. The
 * number of questions is fixed, whatever the size of the class. A deactivated
 * student who did not come is left out: nobody can check them in.
 */
export async function loadDeskPeople(
  db: Db,
  params: {
    centerId: string;
    session: { id: string; classGroupId: string | null; date: Date; startTime: string; timezone: string | null };
    timeZone: string;
    locale: string;
  },
): Promise<DeskPeople> {
  const { centerId, session, locale } = params;
  const [enrolments, attendees, bookings, notLetIn] = await Promise.all([
    session.classGroupId
      ? db.enrollment.findMany({
          where: { centerId, classGroupId: session.classGroupId, status: "ACTIVE" },
          select: { studentProfileId: true, status: true, activeSince: true },
        })
      : [],
    db.sessionAttendee.findMany({
      where: { centerId, sessionId: session.id },
      select: { studentProfileId: true, attendanceStatus: true },
    }),
    db.sessionBooking.findMany({
      where: { centerId, sessionId: session.id, status: "CONFIRMED" },
      select: { studentId: true },
    }),
    notLetInAt(db, centerId, session.id),
  ]);

  const zone = session.timezone ?? params.timeZone;
  const enrolled = new Set(enrolments.map((row) => row.studentProfileId));
  const expected = enrolments.filter((row) => expectedAt(row, session, zone)).map((row) => row.studentProfileId);
  const statusOf = new Map(attendees.flatMap((row) => (row.studentProfileId ? [[row.studentProfileId, row.attendanceStatus] as const] : [])));
  const bookedUsers = new Set(bookings.map((row) => row.studentId));
  const fastNames = attendees.filter((row) => !row.studentProfileId && PRESENT_OR_LATE.includes(row.attendanceStatus)).length;

  const ids = [...new Set([...expected, ...statusOf.keys()])];
  if (ids.length === 0 && bookedUsers.size === 0) return { people: [], arrived: 0, fastNames };
  const rows = await db.studentProfile.findMany({
    where: { centerId, OR: [{ id: { in: ids } }, { userId: { in: [...bookedUsers] } }] },
    select: {
      id: true,
      userId: true,
      studentCode: true,
      active: true,
      privateAt: true,
      firstName: true,
      lastName: true,
      firstNameAr: true,
      lastNameAr: true,
      user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  const labels = await privateLabels(db, centerId, rows, locale);

  const people = rows.flatMap((row): DeskPerson[] => {
    const status = statusOf.get(row.id);
    const arrived = status === "PRESENT" || status === "LATE" ? status : null;
    if (!arrived && !row.active) return [];
    return [
      {
        studentProfileId: row.id,
        name: localDisplayName(row, row.user, locale),
        altName: otherLanguageName(localPersonName(row, row.user), locale),
        code: row.studentCode,
        as: enrolled.has(row.id) ? "enrolled" : bookedUsers.has(row.userId) ? "booked" : "dropIn",
        arrived,
        privateOf: labels.get(row.id)?.teachers ?? null,
        notLetIn: arrived ? null : (notLetIn.get(row.id) ?? null),
      },
    ];
  });
  const byName = new Intl.Collator(locale);
  people.sort(
    (a, b) =>
      Number(a.arrived !== null) - Number(b.arrived !== null) ||
      byName.compare(a.name, b.name) ||
      a.code.localeCompare(b.code),
  );
  return { people, arrived: people.filter((person) => person.arrived !== null).length, fastNames };
}

// ── Recent check-ins on the selected session ────────────────────────────────

export type RecentCheckIn = {
  id: string;
  studentName: string;
  studentCode: string;
  status: AttendanceStatus;
  recordedAt: Date;
  /** Y11 — piastres off the active payment's price (0 = no discount, or unpaid). */
  discount: number;
};

export const RECENT_CHECK_INS = 8;

export async function recentCheckIns(
  db: Db,
  /** Z12: `locale` is the desk's page language. */
  params: { centerId: string; sessionId: string; locale: string },
): Promise<RecentCheckIn[]> {
  const rows = await db.sessionAttendee.findMany({
    where: {
      centerId: params.centerId,
      sessionId: params.sessionId,
      attendanceStatus: { in: PRESENT_OR_LATE },
      studentProfileId: { not: null },
    },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
    take: RECENT_CHECK_INS,
    include: {
      studentProfile: { include: { user: true } },
      payments: { where: { voided: false, refunded: false }, select: { discountSnapshot: true }, take: 1 },
    },
  });
  return rows.flatMap((row) =>
    row.studentProfile
      ? [
          {
            id: row.id,
            studentName: localDisplayName(row.studentProfile, row.studentProfile.user, params.locale),
            studentCode: row.studentProfile.studentCode,
            status: row.attendanceStatus,
            recordedAt: row.recordedAt,
            discount: row.payments[0]?.discountSnapshot ?? 0,
          },
        ]
      : [],
  );
}
