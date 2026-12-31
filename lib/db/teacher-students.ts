import type { Prisma, PrismaClient, SessionBookingStatus } from "@prisma/client";

// Relative imports on purpose — `check:teacher-portal` and `check:enrollment`
// call this module directly, outside the Next.js runtime.
import { catalogLabel } from "../catalog.ts";
import type { StudyPair } from "../grade-warning.ts";
import { dedupeKeys, type TEACHER_STUDENT_KINDS } from "../notifications/kinds.ts";
import { localDisplayName } from "../person-name.ts";
import { exactStudentKey, parseSearch, studentExactWhere, studentSearchWhere } from "../search.ts";
import { writeAuditRow } from "./audit-row.ts";
import { notify } from "./notifications.ts";
import { branchLeadIds } from "./request-offers.ts";
import { lockClassRow } from "./reservations.ts";
import { teacherBookSession, type StaffBookingError } from "./session-bookings.ts";
import { enrolStudent, type EnrolError } from "./staff-add.ts";
import { enrolledWithTeacherWhere, taughtByTeacherWhere } from "./teacher-portal.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { isOptionalSession } from "../session-kinds.ts";

/**
 * BUG5 (notes 25 and 26, D-BUG5-1 to -7) — **a teacher's own students at a
 * branch**: finding one, adding one to a class or a session of theirs, and
 * taking one off a class. The one module behind the permission
 * `student.manage.own`, which the caller has checked at this branch.
 *
 * - **Whose class.** Every write finds the class or session again with
 *   `teacherId` = this teacher; another teacher's is "not found", like an id of
 *   another branch.
 * - **Which students (`reachWhere`).** The ones this teacher already teaches
 *   here, and the one whose **whole** code or **whole** phone was typed. A part
 *   of a number, or a name of someone they do not teach, finds nobody — and an
 *   add proves it again: a student id alone is never enough.
 * - **Never money.** Nothing here imports a payment writer, and the student
 *   shows as not paid (or booked) until the branch checks them in.
 * - **Never another branch.** Every read carries `centerId`; a phone that
 *   exists only at another branch finds nobody and says nothing (D-GO3-1).
 * - **The branch is told** — its OWNERs and MANAGERs — on the same transaction.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const OPEN_BOOKINGS: SessionBookingStatus[] = ["PENDING", "CONFIRMED"];

/** A page of results: a teacher picks from a few, never scrolls the branch. */
export const TEACHER_FIND_MAX = 8;

/** Where the student is being added: the class, or one session. */
export type TeacherPlace = { kind: "class"; id: string } | { kind: "session"; id: string };

export type TeacherActor = { centerId: string; teacherUserId: string };

const taughtHere = ({ centerId, teacherUserId }: TeacherActor): Prisma.StudentProfileWhereInput => ({
  // Whoever ever came to a session of theirs, or is in a class of theirs now.
  // No history floor: that is how far back the teacher's own pages go, not whom they teach.
  OR: [taughtByTeacherWhere(centerId, teacherUserId), enrolledWithTeacherWhere(centerId, teacherUserId)],
});

/** Who this teacher may add: a student they teach here, or the one the typed key names exactly. */
function reachWhere(actor: TeacherActor, key: string | null): Prisma.StudentProfileWhereInput {
  return { OR: [taughtHere(actor), ...(key ? [studentExactWhere(key)] : [])] };
}

const STUDENT_SELECT = (centerId: string) => {
  const catalog = {
    select: {
      nameAr: true,
      nameEn: true,
      selections: { where: { centerId }, select: { displayNameAr: true, displayNameEn: true }, take: 1 },
    },
  } as const;
  return {
    id: true,
    userId: true,
    active: true,
    studentCode: true,
    firstName: true,
    lastName: true,
    firstNameAr: true,
    lastNameAr: true,
    user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    grade: catalog,
    educationSystem: catalog,
  } as const;
};

/** One result. Never a phone, an email or a parent: a teacher is not shown them (D-AA9-2). */
export type TeacherFoundStudent = {
  id: string;
  name: string;
  studentCode: string;
  /** "Grade 10 · National", in the branch's own words; null when neither is on file. */
  study: string | null;
  /** Already in the class or session being added to, or not active at this branch: shown, with no Add. */
  state: "inClass" | "inSession" | "inactive" | null;
};

/** What an add needs to know of the class or session it is for. */
export type OwnPlace = StudyPair & {
  /** Set when a student of this class is already in it: "In the class", no Add. */
  classGroupId: string | null;
  sessionId: string | null;
  /** A deactivated class takes nobody. */
  active: boolean;
  /** Whether the grade and system are a class's or a one-time session's own (the warning names it). */
  studyOf: "class" | "session";
};

/** The class or session of theirs this add is for, or null. */
export async function ownPlace(db: Db, actor: TeacherActor, place: TeacherPlace): Promise<OwnPlace | null> {
  const { centerId, teacherUserId } = actor;
  if (place.kind === "class") {
    const classGroup = await db.classGroup.findFirst({
      where: scopedWhere(centerId, { id: place.id, teacherId: teacherUserId }),
      select: { id: true, active: true, gradeId: true, educationSystemId: true },
    });
    return (
      classGroup && {
        classGroupId: classGroup.id,
        sessionId: null,
        active: classGroup.active,
        studyOf: "class",
        gradeId: classGroup.gradeId,
        educationSystemId: classGroup.educationSystemId,
      }
    );
  }
  const session = await db.session.findFirst({
    where: scopedWhere(centerId, { id: place.id, teacherId: teacherUserId }),
    select: {
      id: true,
      classGroupId: true,
      kind: true,
      gradeId: true,
      educationSystemId: true,
      classGroup: { select: { gradeId: true, educationSystemId: true } },
    },
  });
  if (!session) return null;
  const study = session.classGroup ?? session;
  return {
    // An enrolled student may book a revision of their own class; a lesson they are already in.
    classGroupId: isOptionalSession(session) ? null : session.classGroupId,
    sessionId: session.id,
    active: true,
    studyOf: session.classGroup ? "class" : "session",
    gradeId: study.gradeId,
    educationSystemId: study.educationSystemId,
  };
}

/**
 * The students a teacher may add from what they typed. A number is a whole code
 * or a whole phone, among this branch's students; letters are a name, among the
 * students they already teach here. Null: nothing that can be searched.
 */
export async function findStudentsForTeacher(
  db: Db,
  actor: TeacherActor,
  /** `ownIds`: ADD6 — students the typed phone is on in the teacher's **own** copies (the caller reads those; this file never does). */
  input: { query: string; place: Pick<OwnPlace, "classGroupId" | "sessionId">; locale: string; ownIds?: readonly string[] },
): Promise<TeacherFoundStudent[] | null> {
  const { centerId } = actor;
  const exact = exactStudentKey(input.query) !== null;
  const parsed = parseSearch(input.query);
  // Digits that are neither ("0105") and an email match nobody: only a name is searched for.
  const byName = parsed.kind === "words" && parsed.words.every((word) => word.kind === "name");
  if (!exact && !byName) return null;

  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {
      AND: exact
        ? [{ OR: [studentExactWhere(input.query), { id: { in: [...(input.ownIds ?? [])] } }] }]
        : [taughtHere(actor), { active: true }, studentSearchWhere(input.query, { phones: false, email: false }) ?? {}],
    }),
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    take: TEACHER_FIND_MAX,
    select: STUDENT_SELECT(centerId),
  });
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const { classGroupId, sessionId } = input.place;
  const [enrolled, arrived, booked] = await Promise.all([
    classGroupId
      ? db.enrollment.findMany({
          where: scopedWhere(centerId, { classGroupId, studentProfileId: { in: ids }, status: "ACTIVE" as const }),
          select: { studentProfileId: true },
        })
      : [],
    sessionId
      ? db.sessionAttendee.findMany({ where: scopedWhere(centerId, { sessionId, studentProfileId: { in: ids } }), select: { studentProfileId: true } })
      : [],
    sessionId
      ? db.sessionBooking.findMany({
          where: scopedWhere(centerId, { sessionId, studentId: { in: rows.map((row) => row.userId) }, status: { in: OPEN_BOOKINGS } }),
          select: { studentId: true },
        })
      : [],
  ]);
  const inClass = new Set(enrolled.map((row) => row.studentProfileId));
  const inSession = new Set(arrived.map((row) => row.studentProfileId));
  const hasBooking = new Set(booked.map((row) => row.studentId));
  const label = (entry: { nameAr: string; nameEn: string; selections: { displayNameAr: string | null; displayNameEn: string | null }[] } | null) =>
    entry ? catalogLabel(input.locale, entry, entry.selections[0]) : null;
  return rows.map((row) => ({
    id: row.id,
    name: localDisplayName(row, row.user, input.locale),
    studentCode: row.studentCode,
    study: [label(row.grade), label(row.educationSystem)].filter(Boolean).join(" · ") || null,
    state: !row.active
      ? "inactive"
      : inClass.has(row.id)
        ? "inClass"
        : inSession.has(row.id) || hasBooking.has(row.userId)
          ? "inSession"
          : null,
  }));
}

/** Whether this teacher may add this student here, with the key they typed (an add proves its find again). */
export async function teacherReachesStudent(
  db: Db,
  actor: TeacherActor,
  studentProfileId: string,
  key: string | null,
  /** ADD6: as for `findStudentsForTeacher`. */
  ownIds: readonly string[] = [],
): Promise<boolean> {
  const count = await db.studentProfile.count({
    where: scopedWhere(actor.centerId, { AND: [{ id: studentProfileId, active: true }, ownIds.includes(studentProfileId) ? {} : reachWhere(actor, key)] }),
  });
  return count > 0;
}

export type TeacherAddResult = { ok: true } | ({ ok: false } & EnrolError) | { ok: false; error: StaffBookingError };

/**
 * Adds one student to the teacher's own class (an ordinary enrolment, source
 * `teacher`) or to one session of theirs (a confirmed booking, D-BUG5-4). Staff's
 * own writers decide: seats, blocks, an inactive class, already there. The
 * caller proved the reach — `teacherReachesStudent`, or the student they have
 * just registered — and asked about the grade and system.
 */
export async function addStudentToOwnPlace(
  tx: Prisma.TransactionClient,
  actor: TeacherActor,
  /** `quiet`: one of many (ADD6) — the caller tells the branch once, for the whole act. */
  input: { place: TeacherPlace; studentProfileId: string; now: Date; quiet?: boolean },
): Promise<TeacherAddResult> {
  const { centerId, teacherUserId } = actor;
  const { place, studentProfileId, now, quiet = false } = input;
  if (!(await ownPlace(tx, actor, place))) return { ok: false, error: "notFound" };
  if (place.kind === "class") {
    const added = await enrolStudent(tx, { centerId, classGroupId: place.id, studentProfileId, actorUserId: teacherUserId, source: "teacher" });
    if (!added.ok) return added;
    if (!quiet) await tellBranch(tx, actor, "TEACHER_ADDED_TO_CLASS", studentProfileId, { classGroupId: place.id }, now);
    return { ok: true };
  }
  const booked = await teacherBookSession(tx, { centerId, sessionId: place.id, studentProfileId, teacherUserId, now });
  if (!booked.ok) return booked;
  if (!quiet) await tellBranch(tx, actor, "TEACHER_ADDED_TO_SESSION", studentProfileId, { sessionId: place.id }, now);
  return { ok: true };
}

/** A new student the teacher registered whose place was refused: the branch hears of the student all the same. */
export async function tellBranchOfRegistration(tx: Prisma.TransactionClient, actor: TeacherActor, studentProfileId: string, now: Date): Promise<void> {
  await tellBranch(tx, actor, "TEACHER_REGISTERED_STUDENT", studentProfileId, {}, now);
}

/**
 * Note 26 — **Remove from class**: ends the enrolment from now on, as staff's
 * own removal does (REMOVED; no later session expects them). Past attendance and
 * payments are untouched. Audited `enrollment.remove`; the branch and the
 * student are told on the same transaction.
 */
export async function removeStudentFromOwnClass(
  tx: Prisma.TransactionClient,
  actor: TeacherActor,
  input: { classGroupId: string; studentProfileId: string; now: Date },
): Promise<{ ok: true } | { ok: false; error: "notFound" | "notEnrolled" }> {
  const { centerId, teacherUserId } = actor;
  const { classGroupId, studentProfileId, now } = input;
  const own = await tx.classGroup.findFirst({ where: scopedWhere(centerId, { id: classGroupId, teacherId: teacherUserId }), select: { id: true } });
  if (!own) return { ok: false, error: "notFound" };
  // The class's lock, as every enrolment takes it: an add at the same moment waits its turn.
  await lockClassRow(tx, centerId, classGroupId);
  const enrollment = await tx.enrollment.findFirst({
    where: scopedWhere(centerId, { classGroupId, studentProfileId, status: "ACTIVE" as const }),
    select: { id: true, studentProfile: { select: { userId: true } } },
  });
  if (!enrollment) return { ok: false, error: "notEnrolled" };
  await tx.enrollment.update({ where: { id: enrollment.id }, data: { status: "REMOVED" } });
  await writeAuditRow(tx, {
    centerId,
    actorUserId: teacherUserId,
    action: "enrollment.remove",
    entityType: "Enrollment",
    entityId: enrollment.id,
    before: { status: "ACTIVE" },
    after: { status: "REMOVED", classGroupId, studentProfileId, source: "teacher" },
  });
  await tellBranch(tx, actor, "TEACHER_REMOVED_FROM_CLASS", studentProfileId, { classGroupId }, now);
  await notify(tx, [
    {
      userId: enrollment.studentProfile.userId,
      kind: "CLASS_REMOVED",
      centerId,
      payload: { classGroupId },
      dedupeKey: dedupeKeys.classRemoved(enrollment.id, now),
    },
  ]);
  return { ok: true };
}

/**
 * ADD6 (D-ADD6-9) — many students brought at once are **one** notice: who, how
 * many, and where. Never a student's name, and never a number.
 */
export async function tellBranchOfMany(
  tx: Prisma.TransactionClient,
  { centerId, teacherUserId }: TeacherActor,
  place: TeacherPlace,
  count: number,
  now: Date,
): Promise<void> {
  if (count < 1) return;
  const leads = await branchLeadIds(tx, centerId);
  await notify(
    tx,
    leads
      .filter((userId) => userId !== teacherUserId)
      .map((userId) => ({
        userId,
        kind: "TEACHER_BROUGHT_STUDENTS" as const,
        centerId,
        payload: {
          teacherUserId,
          count: String(count),
          ...(place.kind === "class" ? { classGroupId: place.id } : { sessionId: place.id }),
        },
        dedupeKey: dedupeKeys.teacherBrought(teacherUserId, place.id, now),
      })),
  );
}

/** One notice to each of the branch's OWNERs and MANAGERs — not to a teacher who is one of them. */
async function tellBranch(
  tx: Prisma.TransactionClient,
  { centerId, teacherUserId }: TeacherActor,
  kind: (typeof TEACHER_STUDENT_KINDS)[number],
  studentProfileId: string,
  place: { classGroupId?: string; sessionId?: string },
  now: Date,
): Promise<void> {
  const leads = await branchLeadIds(tx, centerId);
  await notify(
    tx,
    leads
      .filter((userId) => userId !== teacherUserId)
      .map((userId) => ({
        userId,
        kind,
        centerId,
        payload: { teacherUserId, studentProfileId, ...place },
        dedupeKey: dedupeKeys.teacherStudent(kind, studentProfileId, place.classGroupId ?? place.sessionId ?? centerId, now),
      })),
  );
}
