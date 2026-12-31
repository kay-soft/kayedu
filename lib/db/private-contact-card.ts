import type { PrismaClient } from "@prisma/client";

// Relative imports on purpose — `check:private-students` runs this module
// outside the Next.js runtime.
import { inBoth, type ContactLocale, type ContactWords } from "../contact-messages.ts";
import { displayFirstName, displayName, PERSON_NAME_SELECT } from "../person-name.ts";
import { centreTimeZone } from "../scheduling.ts";
import { assistantCan, assistantFloorAt, resolveAssistantActing } from "./assistant-acting.ts";
import { ACCESSIBLE_CENTER } from "./platform.ts";
import { ownContactForWindow, ownPhonesOf, type ContactViewer } from "./private-contacts.ts";
import { cardMessages, contactNumbers, readyFacts, studentsToTell, type ContactCard, type ContactPlace, type StudentsToTell } from "./student-contact.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { teacherHistoryFloor } from "./visibility.ts";

/**
 * ADD7 (D-ADD7-11, -12) — **Contact, for a teacher and their own students.** The same
 * window as everywhere (ADD3), with the numbers of the teacher's own copy and the
 * teacher as the one who writes. For the teacher, and for an assistant with
 * `students.phones`, asked again on every press.
 *
 * - What the ready messages know is **this teacher's classes and sessions** of the
 *   student, within what the teacher (or the assistant, with `classes.view`) may read:
 *   never "has not come for a while", which counts every class of the branch.
 * - It works by the teacher's copy alone, so it reads the same whether the student is
 *   still theirs alone or the center's own by now (D-ADD7-17).
 * - It writes nothing. "Contacted" is the branch's own note, and is not here.
 */

export type OwnContactCardInput = {
  viewer: ContactViewer;
  /** The student's record, or the copy's own id from the teacher's list. */
  id: string;
  place: ContactPlace;
  locale: ContactLocale;
  words: Record<ContactLocale, ContactWords>;
  now?: Date;
};

export async function ownContactCard(db: PrismaClient, input: OwnContactCardInput): Promise<ContactCard | null> {
  const { viewer, id, locale, words, now = new Date() } = input;
  const [contact, teacher] = await Promise.all([
    ownContactForWindow(db, viewer, id, now),
    db.user.findUnique({ where: { id: viewer.teacherUserId }, select: PERSON_NAME_SELECT }),
  ]);
  if (!contact || !teacher) return null;
  const { centerId, studentProfileId } = contact;
  const at = centerId && studentProfileId ? await readingAt(db, viewer, centerId, now) : null;
  const record = at ? await db.studentProfile.findFirst({ where: scopedWhere(centerId!, { id: studentProfileId! }), select: { userId: true } }) : null;
  const facts =
    at && record
      ? await readyFacts(
          db,
          { centerId: centerId!, studentProfileId: studentProfileId!, floor: at.floor, zone: at.zone, now, locale, place: input.place, onlyTeacherId: viewer.teacherUserId },
          record.userId,
        )
      : [];
  return {
    name: displayName(contact, locale),
    numbers: contactNumbers(contact),
    parentUsesApp: false,
    messages: cardMessages(
      facts,
      { sender: inBoth((language) => displayName(teacher, language)), student: inBoth((language) => displayFirstName(contact, language)) },
      words,
    ),
  };
}

/** What this viewer may read of the teacher's sessions at the branch, or null: they teach there no more, or the assistant may not see classes. */
async function readingAt(db: PrismaClient, viewer: ContactViewer, centerId: string, now: Date): Promise<{ floor: Date | null; zone: string } | null> {
  if (viewer.assistantUserId) {
    const acting = await resolveAssistantActing(db, { assistantUserId: viewer.assistantUserId, teacherUserId: viewer.teacherUserId, now });
    const branch = acting?.branches.find((entry) => entry.centerId === centerId);
    if (!acting || !branch || !assistantCan(acting, "classes.view", centerId)) return null;
    return { floor: assistantFloorAt(acting, branch, now), zone: centreTimeZone(branch.settings) };
  }
  const member = await db.membership.findFirst({
    where: scopedWhere(centerId, { userId: viewer.teacherUserId, role: "TEACHER" as const, active: true, center: ACCESSIBLE_CENTER }),
    select: { user: { select: { teacherHistoryDays: true } }, center: { select: { settings: { select: { timezone: true } } } } },
  });
  if (!member) return null;
  const zone = centreTimeZone(member.center.settings);
  return { floor: teacherHistoryFloor(member.user.teacherHistoryDays, zone, now), zone };
}

/**
 * **Tell your students** (D-ADD7-12): of a cancelled or moved session of theirs, the
 * expected students whom this teacher has a number for. Null when there is nothing
 * left to tell, nobody of theirs, or the session is not theirs.
 */
export async function ownStudentsToTell(
  db: PrismaClient,
  input: { viewer: ContactViewer; centerId: string; sessionId: string; locale: string; now?: Date },
): Promise<(StudentsToTell & { sessionId: string }) | null> {
  const { viewer, centerId, sessionId, locale, now = new Date() } = input;
  const { teacherUserId } = viewer;
  const [at, session] = await Promise.all([
    readingAt(db, viewer, centerId, now),
    db.session.findFirst({ where: scopedWhere(centerId, { id: sessionId, OR: [{ teacherId: teacherUserId }, { classGroup: { teacherId: teacherUserId } }] }), select: { id: true } }),
  ]);
  if (!at || !session) return null;
  const all = await studentsToTell(db, { centerId, sessionId, floor: at.floor, zone: at.zone, now, locale });
  if (!all) return null;
  const phones = await ownPhonesOf(db, viewer, { centerId, studentProfileIds: all.students.map((student) => student.id), now });
  const students = all.students.filter((student) => {
    const own = phones.get(student.id);
    return Boolean(own?.phone || own?.parentPhone);
  });
  return students.length > 0 ? { sessionId, change: all.change, students } : null;
}
