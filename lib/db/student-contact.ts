import { Prisma, type ContactResult, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:follow-up` runs this module
// outside the Next.js runtime.
import { absencesInARow, attendanceDisplay } from "../attendance-rules.ts";
import {
  CONTACT_AUDIENCES,
  contactMessage,
  inBoth,
  type ContactAudience,
  type ContactFacts,
  type ContactLocale,
  type ContactPeople,
  type ContactTopic,
  type ContactWords,
  type InBoth,
} from "../contact-messages.ts";
import { expectedAt } from "../expected-at.ts";
import { FOLLOW_UP } from "../limits.ts";
import { displayFirstName, localDisplayName, localPersonName, PERSON_NAME_SELECT } from "../person-name.ts";
import { formatPhone, normalizePhone } from "../phone.ts";
import { dayMarker, hasSessionStarted, isSessionDayOver } from "../scheduling.ts";
import { classDisplayName, sessionDisplayName, sessionLabelParts, sessionLabelSelect, type SessionLabelSource } from "../session-label.ts";
import { normalizeContactNote } from "../validation/student-contact.ts";
import { writeAuditRow } from "./audit-row.ts";
import { followUpOf, type FollowUpScope } from "./follow-up.ts";
import { privateLabels } from "./private-label.ts";
import { familyRecord, openLinksOf } from "./family-access.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **Contact a parent or a student** (ADD3, D-ADD3-4 … -9) — the one module that
 * reads the numbers and the ready messages of the Contact window, and the one
 * that writes and reads "Contacted".
 *
 * - The numbers are **this center's own record** of the student, normalized
 *   (`lib/phone.ts`); one that is no phone is not offered. A linked parent's
 *   account number is never read here: the window only says that a parent uses
 *   KayEdu when the record has no number for one.
 * - They are read when somebody presses Contact, after the action asked for the
 *   permission that shows that phone today, and only then sent to that browser.
 *   No page carries them.
 * - Opening WhatsApp writes nothing. A contact is written only by hand
 *   (`markContacted`), at a branch, never in a private workspace.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Where Contact was pressed: it decides which messages are ready. */
export type ContactPlace =
  | { kind: "student" }
  | { kind: "request" }
  | { kind: "class"; classGroupId: string }
  | { kind: "session"; sessionId: string }
  /** ADD4: under a report, with the days it covers (YYYY-MM-DD). */
  | { kind: "report"; from: string; to: string };

export const CONTACT_PEOPLE = ["parent", "parentAlt", "student"] as const;
export type ContactPerson = (typeof CONTACT_PEOPLE)[number];

export type ContactCard = {
  name: string;
  /** Empty: no phone on this record. `phone` is international, `shown` as people write it. */
  numbers: { person: ContactPerson; phone: string; shown: string }[];
  /** The record has no number for a parent, and a parent with an account opens it. Never their number. */
  parentUsesApp: boolean;
  /** ADD6 (D-ADD6-4): a teacher's private student: who contacts them, and nothing else in this answer. */
  privateOf?: string[];
  /** Best first; "own" is always the last. `about` names the class when more than one message is ready. */
  messages: { id: string; topic: ContactTopic; about: string | null; text: Record<ContactAudience, InBoth> }[];
};

/** What the ready messages are worked out from. */
export type ReadyInput = FollowUpScope & {
  studentProfileId: string;
  place: ContactPlace;
  locale: ContactLocale;
  /** ADD7 (D-ADD7-11): a teacher writes to their own student: their classes and sessions alone. */
  onlyTeacherId?: string;
};

export type ContactInput = ReadyInput & {
  /** Who is writing: the branch, or a private workspace's teacher. */
  sender: InBoth;
  words: Record<ContactLocale, ContactWords>;
  /** A private workspace never says that a parent has an account (D-ADD3-7). */
  sayParentUsesApp: boolean;
};

export async function contactCard(db: Db, input: ContactInput): Promise<ContactCard | null> {
  const { centerId, studentProfileId, locale, sender, words } = input;
  const student = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { ...PERSON_NAME_SELECT, id: true, privateAt: true, phone: true, altPhone: true, parentPhone: true, parentAltPhone: true, userId: true, user: { select: PERSON_NAME_SELECT } },
  });
  if (!student) return null;
  if (student.privateAt) {
    const { teachers } = (await privateLabels(db, centerId, [student], locale)).get(student.id) ?? { teachers: [] };
    return { name: localDisplayName(student, student.user, locale), numbers: [], parentUsesApp: false, messages: [], privateOf: teachers };
  }
  const numbers = contactNumbers(student);
  const [facts, family] = await Promise.all([
    readyFacts(db, input, student.userId),
    input.sayParentUsesApp && !numbers.some((row) => row.person !== "student") ? familyRecord(db, centerId, studentProfileId) : null,
  ]);
  const named = localPersonName(student, student.user);
  const people = { sender, student: inBoth((language) => displayFirstName(named, language)) };
  return {
    name: localDisplayName(student, student.user, locale),
    numbers,
    parentUsesApp: family !== null && openLinksOf(family).length > 0,
    messages: cardMessages(facts, people, words),
  };
}

/** The ready messages, best first, and "Write your own" after them. */
export function cardMessages(facts: readonly Ready[], people: ContactPeople, words: Record<ContactLocale, ContactWords>): ContactCard["messages"] {
  return [...facts, { facts: { topic: "own" as const }, about: null }].map(({ facts: about, about: place }, index) => ({
    id: `${index}`,
    topic: about.topic,
    about: place,
    text: Object.fromEntries(CONTACT_AUDIENCES.map((to) => [to, inBoth((language) => contactMessage(about, people, to, language, words[language]))])) as Record<ContactAudience, InBoth>,
  }));
}

type RecordPhones = { phone: string | null; altPhone: string | null; parentPhone: string | null; parentAltPhone: string | null };

/** The parent first; a missing number, one that is no phone, or the same number twice is left out. */
export function contactNumbers(record: RecordPhones): ContactCard["numbers"] {
  const found: ContactCard["numbers"] = [];
  const add = (person: ContactPerson, typed: string | null) => {
    const phone = normalizePhone(typed);
    if (phone && !found.some((row) => row.phone === phone)) found.push({ person, phone, shown: formatPhone(phone) });
  };
  add("parent", record.parentPhone);
  add("parentAlt", record.parentAltPhone);
  // The student's own number, or their other one when the first is missing.
  add("student", normalizePhone(record.phone) ? record.phone : record.altPhone);
  return found;
}

export type Ready = { facts: Exclude<ContactFacts, { topic: "own" }>; about: string | null };
const subjectOf = (session: SessionLabelSource): InBoth =>
  inBoth((locale) => {
    const name = sessionLabelParts(locale, session).subjectName ?? sessionDisplayName(locale, session);
    return name === "—" ? "" : name;
  });

/** What there is to say, best first, for the place Contact was pressed from. */
export async function readyFacts(db: Db, input: ReadyInput, studentUserId: string): Promise<Ready[]> {
  const { place } = input;
  if (place.kind === "request") return [];
  if (place.kind === "report") return [{ facts: { topic: "report", from: dayMarker(place.from), to: dayMarker(place.to) }, about: null }];
  if (place.kind === "session") return sessionFacts(db, input, place.sessionId, studentUserId);
  return standingFacts(db, input, place.kind === "class" ? place.classGroupId : null);
}

/** From Follow up, the Students list, the student's page and a class: the reasons that hold now, and an absence at the last session. */
async function standingFacts(db: Db, input: ReadyInput, onlyClassId: string | null): Promise<Ready[]> {
  const { centerId, locale, studentProfileId, zone, onlyTeacherId } = input;
  const standing = await followUpOf(db, input, studentProfileId);
  if (!standing) return [];
  const theirs = onlyTeacherId
    ? new Set((await db.classGroup.findMany({ where: scopedWhere(centerId, { id: { in: standing.classIds }, teacherId: onlyTeacherId }), select: { id: true } })).map((row) => row.id))
    : null;
  const here = (row: { classGroupId: string }) => (!onlyClassId || row.classGroupId === onlyClassId) && (theirs === null || theirs.has(row.classGroupId));
  // Absent once: the last session of a class, and nothing in a row yet.
  const once = standing.misses
    .filter(here)
    .filter((row) => absencesInARow(row.misses.map((session) => ({ attendanceStatus: "ABSENT" as const, session })), row.activeSince, zone) === 1)
    .map((row) => ({ classGroupId: row.classGroupId, session: row.misses[0]! }))
    .sort((a, b) => b.session.date.getTime() - a.session.date.getTime());
  // "Away" counts every class of the branch, so it is the branch's to say (D-ADD7-11).
  const reasons = standing.reasons.filter((reason) => (reason.kind === "away" ? theirs === null : here(reason)));
  const classIds = [...new Set([...reasons, ...once].map((row) => row.classGroupId))];
  const classes = classIds.length
    ? await db.classGroup.findMany({ where: scopedWhere(centerId, { id: { in: classIds } }), select: { ...sessionLabelSelect(centerId).classGroup.select, id: true } })
    : [];
  const labels = new Map(classes.map((row) => [row.id, row]));
  const subject = (id: string) => subjectOf({ classGroup: labels.get(id) ?? null });
  const about = (id: string) => (labels.has(id) ? classDisplayName(locale, labels.get(id)!) : null);
  return [
    ...reasons.map((reason): Ready => {
      if (reason.kind === "away") return { facts: { topic: "away", since: standing.seen.kind === "came" ? standing.seen.date : null }, about: null };
      return {
        facts: { topic: reason.kind === "absent" ? "absentSeveral" : "homeworkNotDone", subject: subject(reason.classGroupId), count: reason.count },
        about: about(reason.classGroupId),
      };
    }),
    ...once.map((row): Ready => ({ facts: { topic: "absentOnce", subject: subject(row.classGroupId), date: row.session.date, time: row.session.startTime }, about: about(row.classGroupId) })),
  ];
}

// ── A session ───────────────────────────────────────────────────────────────

const CHANGE_SELECT = {
  id: true,
  classGroupId: true,
  date: true,
  startTime: true,
  status: true,
  closedAt: true,
  timezone: true,
  rescheduledToId: true,
  scheduledStartTime: true,
  rescheduledFrom: { select: { id: true, date: true, startTime: true } },
} satisfies Prisma.SessionSelect;
type ChangeRow = Prisma.SessionGetPayload<{ select: typeof CHANGE_SELECT }>;

/** A cancelled or moved session that still lies ahead. `expectedAt` is the session whose students were waiting for it. */
export type SessionChange = { expectedAtId: string; date: Date; time: string } & (
  | { kind: "sessionCancelled" }
  | { kind: "sessionMoved"; newDate: Date; newTime: string }
);

/** Longer than anyone moves one session. */
const MAX_MOVES = 10;

/**
 * What there is to tell the students of this session: that it is cancelled
 * (until its day is over), or that it moved — to another day, or to other hours —
 * until it starts at its new time. A session moved more than once is told by
 * where it is now. Null when there is nothing left to tell.
 */
async function changeOf(db: Db, centerId: string, session: ChangeRow, zone: string, now: Date): Promise<SessionChange | null> {
  let last: ChangeRow | null = session;
  for (let move = 0; last?.rescheduledToId && move < MAX_MOVES; move++) {
    last = await db.session.findFirst({ where: scopedWhere(centerId, { id: last.rescheduledToId }), select: CHANGE_SELECT });
  }
  if (!last || last.rescheduledToId) return null;
  const its = last.timezone ?? zone;
  const from = session.rescheduledToId ? session : session.rescheduledFrom;
  if (last.status === "CANCELLED") {
    return isSessionDayOver(last.date, now, its) ? null : { kind: "sessionCancelled", expectedAtId: from?.id ?? last.id, date: last.date, time: last.startTime };
  }
  if (last.closedAt || hasSessionStarted(last, now, its)) return null;
  const to = { newDate: last.date, newTime: last.startTime };
  if (from) return { kind: "sessionMoved", expectedAtId: from.id, date: from.date, time: from.startTime, ...to };
  if (!last.scheduledStartTime || last.scheduledStartTime === last.startTime) return null;
  return { kind: "sessionMoved", expectedAtId: last.id, date: last.date, time: last.scheduledStartTime, ...to };
}

/** From a session: what happened to it, or what this student did there. */
async function sessionFacts(db: Db, input: ReadyInput, sessionId: string, studentUserId: string): Promise<Ready[]> {
  const { centerId, floor, zone, now, studentProfileId, onlyTeacherId } = input;
  const label = sessionLabelSelect(centerId);
  const session = await db.session.findFirst({
    where: scopedWhere(centerId, {
      id: sessionId,
      ...(floor ? { date: { gte: floor } } : {}),
      ...(onlyTeacherId ? { OR: [{ teacherId: onlyTeacherId }, { classGroup: { teacherId: onlyTeacherId } }] } : {}),
    }),
    select: {
      ...CHANGE_SELECT,
      ...label,
      classGroup: { select: { ...label.classGroup.select, teacherId: true } },
      attendees: { where: { studentProfileId }, select: { attendanceStatus: true, isDropIn: true, notLetIn: true } },
      bookings: { where: { studentId: studentUserId, status: "CONFIRMED" }, select: { id: true } },
    },
  });
  if (!session) return [];
  const subject = subjectOf(session);
  const change = await changeOf(db, centerId, session, zone, now);
  if (change) {
    const slot = { subject, date: change.date, time: change.time };
    if (change.kind === "sessionCancelled") return [{ facts: { topic: "sessionCancelled", ...slot }, about: null }];
    return [{ facts: { topic: "sessionMoved", ...slot, newDate: change.newDate, newTime: change.newTime }, about: null }];
  }
  if (session.status === "CANCELLED" || session.rescheduledToId) return [];
  const slot = { subject, date: session.date, time: session.startTime };
  const [row] = session.attendees;
  if (row && attendanceDisplay(row, session.closedAt !== null) === "ABSENT") {
    // ADD5 (D-ADD5-8): they came. "Was absent" would be wrong, and it is no absence in a row.
    if (row.notLetIn) return [{ facts: { topic: "notLetIn", ...slot, type: row.notLetIn }, about: null }];
    // In a row: in the class, which a stand-in for one session does not know.
    const theirClass = !onlyTeacherId || session.classGroup?.teacherId === onlyTeacherId;
    const absent = session.classGroupId && theirClass ? (await followUpOf(db, input, studentProfileId))?.misses.find((item) => item.classGroupId === session.classGroupId) : undefined;
    // "The last 2 sessions" is said from the last one they missed; from an older session, that session alone.
    const latest = absent?.misses[0];
    const count = absent ? absencesInARow(absent.misses.map((session) => ({ attendanceStatus: "ABSENT" as const, session })), absent.activeSince, zone) : 0;
    const several = count >= FOLLOW_UP.absencesInARow && latest?.date.getTime() === session.date.getTime() && latest.startTime === session.startTime;
    return [...(several ? [{ facts: { topic: "absentSeveral" as const, subject, count }, about: null }] : []), { facts: { topic: "absentOnce" as const, ...slot }, about: null }];
  }
  if (!row && session.bookings.length > 0 && hasSessionStarted(session, now, session.timezone ?? zone)) {
    return [{ facts: { topic: "bookingMissed", ...slot }, about: null }];
  }
  return [];
}

export type StudentsToTell = { change: SessionChange; students: { id: string; name: string; studentCode: string }[] };

/**
 * "Tell the students": who was expected at a session that is cancelled or moved —
 * its class (`expectedAt`) and whoever had a place booked, the bookings the
 * change itself cancelled included. Null when there is nothing left to tell.
 */
export async function studentsToTell(db: Db, scope: Omit<FollowUpScope, "zone"> & { zone: string; sessionId: string; locale: string }): Promise<StudentsToTell | null> {
  const { centerId, sessionId, floor, zone, now, locale } = scope;
  const session = await db.session.findFirst({ where: scopedWhere(centerId, { id: sessionId, ...(floor ? { date: { gte: floor } } : {}) }), select: CHANGE_SELECT });
  const change = session ? await changeOf(db, centerId, session, zone, now) : null;
  if (!change) return null;
  const waiting = await db.session.findFirst({
    where: scopedWhere(centerId, { id: change.expectedAtId }),
    select: { classGroupId: true, date: true, startTime: true, scheduledStartTime: true, timezone: true },
  });
  if (!waiting) return null;
  const named = { ...PERSON_NAME_SELECT, id: true, studentCode: true, user: { select: PERSON_NAME_SELECT } } as const;
  const [enrolled, booked] = await Promise.all([
    waiting.classGroupId
      ? db.enrollment.findMany({
          where: scopedWhere(centerId, { classGroupId: waiting.classGroupId, status: "ACTIVE" as const }),
          select: { status: true, activeSince: true, studentProfile: { select: named } },
        })
      : [],
    db.sessionBooking.findMany({
      where: scopedWhere(centerId, {
        sessionId: change.expectedAtId,
        OR: [
          { status: "CONFIRMED" as const },
          // A request nobody had answered was not a place.
          { status: "CANCELLED" as const, cancelReason: { in: ["SESSION_CANCELLED" as const, "SESSION_RESCHEDULED" as const] }, resolvedAt: { not: null } },
        ],
      }),
      select: { studentId: true },
    }),
  ]);
  const bookers = booked.length
    ? await db.studentProfile.findMany({ where: scopedWhere(centerId, { userId: { in: booked.map((row) => row.studentId) } }), select: named })
    : [];
  const expected = enrolled.filter((row) => expectedAt(row, waiting, waiting.timezone ?? zone)).map((row) => row.studentProfile);
  const students = [...new Map([...expected, ...bookers].map((row) => [row.id, row])).values()]
    .map((row) => ({ id: row.id, name: localDisplayName(row, row.user, locale), studentCode: row.studentCode }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { change, students };
}

/** Which of these accounts have a record here with a phone on it — for the requests in Approvals. By account id. */
export async function recordsWithPhone(db: Db, centerId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, { userId: { in: [...new Set(userIds)] } }),
    select: { id: true, userId: true, phone: true, altPhone: true, parentPhone: true, parentAltPhone: true },
  });
  return new Map(rows.filter((row) => contactNumbers(row).length > 0).map((row) => [row.userId, row.id]));
}

// ── Contacted ───────────────────────────────────────────────────────────────

export type MarkContactedResult = { ok: true } | { ok: false; error: "notFound" | "tooLong" };

/** A retry of the same press (a lost connection) is one contact. */
const SAME_PRESS_MS = 60_000;

/**
 * "Contacted", with what came of it. Moves nothing and removes nobody: the
 * student leaves the Follow up list until something new happens. One
 * transaction with its audit row, which carries the result and never the note.
 */
export async function markContacted(
  db: PrismaClient,
  input: { centerId: string; studentProfileId: string; result: ContactResult; note: string | null; actorUserId: string; now?: Date },
): Promise<MarkContactedResult> {
  const { centerId, studentProfileId, result, actorUserId } = input;
  const now = input.now ?? new Date();
  const typed = normalizeContactNote(input.note);
  if (!typed.ok) return { ok: false, error: "tooLong" };
  return db.$transaction(async (tx): Promise<MarkContactedResult> => {
    // The record's row, locked: two presses are written one after the other.
    await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
    // A private workspace has no follow-up (docs/05): the record must be a branch's.
    const student = await tx.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId, center: { kind: "BRANCH" as const } }), select: { id: true } });
    if (!student) return { ok: false, error: "notFound" };
    const same = await tx.studentContact.findFirst({
      where: scopedWhere(centerId, { studentProfileId, result, note: typed.note, contactedBy: actorUserId, contactedAt: { gt: new Date(now.getTime() - SAME_PRESS_MS) } }),
      select: { id: true },
    });
    if (same) return { ok: true };
    await tx.studentContact.create({ data: { centerId, studentProfileId, result, note: typed.note, contactedBy: actorUserId, contactedAt: now } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "student.contact",
      entityType: "StudentProfile",
      entityId: studentProfileId,
      after: { result },
    });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** The student's page: every contact, newest first. The branch's own; no student, parent or teacher read includes it. */
export function listContacts(db: Db, centerId: string, studentProfileId: string) {
  return db.studentContact.findMany({
    where: scopedWhere(centerId, { studentProfileId }),
    orderBy: [{ contactedAt: "desc" }, { id: "desc" }],
    select: { id: true, result: true, note: true, contactedBy: true, contactedAt: true },
  });
}
