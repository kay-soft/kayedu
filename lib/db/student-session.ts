import type { AssessmentType, AttendanceStatus, Prisma, PrismaClient, SessionBookingStatus, SessionKind } from "@prisma/client";
// Relative imports on purpose — `npm run check:student-portal` and
// `check:parent` exercise this module directly, outside the Next.js runtime.
import { EXCLUDE_DROP_IN_NO_SHOWS } from "../attendance-rules.ts";
import { expectedAt } from "../expected-at.ts";
import { DEFAULT_TIMEZONE, todayInTimezone } from "../scheduling.ts";
import { sessionLabelSelect, type SessionLabelSource } from "../session-label.ts";
import { CHECKED_IN_STATUSES } from "./assessment-audience.ts";
import type { RequiredItem } from "../required-entry.ts";
import { ACCESSIBLE_CENTER, LIVE_WORKSPACE } from "./platform.ts";
import { sessionPart, type RecordPart } from "./record-part.ts";
import { requiredOfStudent } from "./required-entry.ts";
import { isBookableNow } from "./session-seats.ts";
import { scheduleStatus, sessionPhase, type ScheduleStatus, type SessionPhase } from "./student-portal.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **One session, as the student in it sees it** (BUG5, note 29) — the page the
 * student opens from the schedule, the calendar or a class, and the parent's
 * mirror of it for a child's record that GO3B opens to them.
 *
 * It answers only for a session that is **theirs**: they were checked in (or
 * marked) there, their class expects them there (`expectedAt`), or they booked
 * or asked for it — the same three ways a session reaches the schedule. Any
 * other session, class or branch is `null`, and the page says "not found".
 *
 * The select is the rule: nothing about anybody else in the session, never the
 * branch's internal note (`description`), never a price, a discount or a cut.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const OPEN_BOOKINGS: SessionBookingStatus[] = ["PENDING", "CONFIRMED"];
/** A `where` that finds nobody — a branch where this account has a booking and no record yet. */
const NOBODY = { id: { in: [] as string[] } };

/** Whose session: their record at this branch, and — for the student's own page — the account that booked. */
export type SessionReader = {
  studentProfileId: string | null;
  studentUserId?: string;
  /** ADD7: a parent who may see only these teachers' sessions of the record. */
  onlyTeachers?: RecordPart;
};

/** When the student checked in. `recordedAt` moves with every correction, so a corrected row asks its changes. */
export function checkInTime(
  row: { attendanceStatus: AttendanceStatus; recordedAt: Date; createdAt: Date },
  changes: readonly { fromStatus: AttendanceStatus; toStatus: AttendanceStatus; changedAt: Date }[],
): Date | null {
  if (row.attendanceStatus === "ABSENT") return null;
  if (changes.length === 0) return row.recordedAt;
  // The last time they went from "not here" to here; a Present ↔ Late correction is not an arrival.
  const arrivals = changes.filter((change) => change.fromStatus === "ABSENT").map((change) => change.changedAt.getTime());
  return arrivals.length > 0 ? new Date(Math.max(...arrivals)) : row.createdAt;
}

function sessionSelect(centerId: string, reader: SessionReader) {
  const own = reader.studentProfileId ? { centerId, studentProfileId: reader.studentProfileId } : NOBODY;
  const label = sessionLabelSelect(centerId);
  return {
    ...label,
    id: true,
    classGroupId: true,
    kind: true,
    date: true,
    startTime: true,
    endTime: true,
    status: true,
    closedAt: true,
    timezone: true,
    backdatedAt: true,
    rescheduledToId: true,
    teacherId: true,
    studentNote: true,
    rescheduledFrom: { select: { date: true, startTime: true } },
    room: { select: { name: true } },
    center: { select: { name: true, nameEn: true, kind: true, settings: { select: { timezone: true } } } },
    classGroup: {
      select: {
        ...label.classGroup.select,
        active: true,
        room: { select: { name: true } },
        enrollments: { where: { ...own, status: "ACTIVE" as const }, select: { status: true, activeSince: true } },
        // ADD5: whether the class has anything "required to enter" at all; most have none, and are asked nothing more.
        _count: { select: { assessments: { where: { requiredToEnter: true, status: "PUBLISHED" as const } } } },
      },
    },
    attendees: {
      where: { ...own, ...EXCLUDE_DROP_IN_NO_SHOWS },
      select: { attendanceStatus: true, isDropIn: true, notLetIn: true, recordedAt: true, createdAt: true },
      take: 1,
    },
    attendanceChanges: { where: own, select: { fromStatus: true, toStatus: true, changedAt: true } },
    bookings: {
      where: {
        centerId,
        status: { in: OPEN_BOOKINGS },
        ...(reader.studentUserId
          ? { studentId: reader.studentUserId }
          : { student: { studentProfiles: { some: reader.studentProfileId ? { id: reader.studentProfileId, centerId } : NOBODY } } }),
        // As on the schedule (`studentBookedUpcoming`): a branch that may operate, or a live workspace.
        OR: [{ center: ACCESSIBLE_CENTER }, { center: LIVE_WORKSPACE }],
      },
      select: { status: true },
      take: 1,
    },
  } satisfies Prisma.SessionSelect;
}

export type StudentSessionDetail = {
  sessionId: string;
  /** What `sessionDisplayName` reads. */
  session: SessionLabelSource;
  center: { name: string; nameEn: string | null };
  /** A premium teacher's workspace: "Private class", its one room is internal (D-W38) and the student is shown no money (D-W40). */
  privateClass: boolean;
  /** A revision or an exam session is badged (Y16, BUG7). */
  kind: SessionKind;
  date: Date;
  startTime: string;
  endTime: string;
  timeZone: string;
  movedFrom: { date: Date; startTime: string } | null;
  roomName: string | null;
  teacherId: string;
  /** The teacher's note for students — never the note for the branch. */
  note: string | null;
  phase: SessionPhase;
  cancelled: boolean;
  /** In it by a class, for this one session, or a request the branch has not answered. */
  place: "ENROLLED" | "ONE_SESSION" | "REQUESTED";
  /** Their own attendance; null on a cancelled session. */
  status: ScheduleStatus | null;
  /**
   * BUG7 (D-BUG7-5): the published online exam on an exam session. `id` only for
   * a student checked in to it — to anyone else it is only said to be there.
   */
  onlineExam: { id: string | null } | null;
  /** ADD5 (D-ADD5-10): what this session requires **of them**, and whether they did it. */
  required: (RequiredItem & { done: boolean })[];
  /** ADD5 (D-ADD5-8): absent because they came and were not let in — what it was about. */
  notLetIn: AssessmentType | null;
  /** Null until they arrive — and on a session the branch added after its day, where the clock says nothing. */
  checkedInAt: Date | null;
};

export async function studentSessionAt(
  db: Db,
  centerId: string,
  sessionId: string,
  reader: SessionReader,
  now: Date,
): Promise<StudentSessionDetail | { movedTo: string } | null> {
  const session = await db.session.findFirst({
    where: scopedWhere(centerId, { id: sessionId, AND: sessionPart(reader.onlyTeachers) }),
    select: sessionSelect(centerId, reader),
  });
  if (!session) return null;

  const centreZone = session.center.settings?.timezone ?? DEFAULT_TIMEZONE;
  const timeZone = session.timezone ?? centreZone;
  const row = session.attendees[0] ?? null;
  // Null on a one-time session.
  const klass = session.classGroup;
  const expected = klass?.active === true && klass.enrollments.some((enrolment) => expectedAt(enrolment, session, timeZone));
  const booking = session.bookings.find((entry) =>
    entry.status === "PENDING" ? isBookableNow(session, now) : session.date.getTime() >= todayInTimezone(timeZone, now).getTime(),
  );
  if (!row && !expected && !booking) return null;
  // U2 — a moved session is its replacement; the page goes there and asks again.
  if (session.rescheduledToId) return { movedTo: session.rescheduledToId };

  const cancelled = session.status === "CANCELLED";
  const privateClass = session.center.kind === "PERSONAL";
  // Asked of an exam session only: any other costs no question more.
  const exam =
    session.kind === "EXAM" && !cancelled
      ? await db.assessment.findFirst({ where: scopedWhere(centerId, { examSessionId: session.id, status: "PUBLISHED" as const }), select: { id: true } })
      : null;
  const required =
    !cancelled && klass && klass.enrollments.length > 0 && klass._count.assessments > 0
      ? await requiredOfStudent(db, { centerId, session: { ...session, timezone: timeZone }, studentProfileId: reader.studentProfileId!, now })
      : [];
  return {
    sessionId: session.id,
    session: {
      title: session.title,
      subject: session.subject,
      grade: session.grade,
      educationSystem: session.educationSystem,
      classGroup: klass && { subject: klass.subject, grade: klass.grade, educationSystem: klass.educationSystem },
    },
    center: { name: session.center.name, nameEn: session.center.nameEn },
    privateClass,
    kind: session.kind,
    date: session.date,
    startTime: session.startTime,
    endTime: session.endTime,
    timeZone,
    movedFrom: session.rescheduledFrom,
    roomName: privateClass ? null : (session.room?.name ?? session.classGroup?.room?.name ?? null),
    teacherId: session.teacherId,
    note: session.studentNote?.trim() ? session.studentNote : null,
    phase: sessionPhase(session, centreZone, now),
    cancelled,
    place: row ? (row.isDropIn ? "ONE_SESSION" : "ENROLLED") : expected ? "ENROLLED" : booking?.status === "PENDING" ? "REQUESTED" : "ONE_SESSION",
    status: cancelled ? null : scheduleStatus(row, session.closedAt !== null),
    onlineExam: exam && { id: row && CHECKED_IN_STATUSES.includes(row.attendanceStatus) ? exam.id : null },
    required,
    notLetIn: cancelled ? null : (row?.notLetIn ?? null),
    checkedInAt: row && !cancelled && !session.backdatedAt ? checkInTime(row, session.attendanceChanges) : null,
  };
}
