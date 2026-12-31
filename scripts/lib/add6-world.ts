import { randomUUID } from "node:crypto";

import type { NotificationKind, Prisma, PrismaClient } from "@prisma/client";

import { DEFAULT_ROLE_GRANTS } from "../../lib/auth/permissions.ts";
import { bringPrivateStudent, type StudentToBring } from "../../lib/db/private-students.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import type { StudyCatalog } from "./bug3-cases.ts";
import { schoolAt } from "./bug5-cases.ts";
import type { FamilyWorld } from "./go3b-world.ts";
import { form, realActions, signIn } from "./real-actions.ts";

/**
 * A branch with a teacher who may bring private students (ADD6), and the ways they
 * do: for `check:private-students`, its own parts and ADD7's (`add7-cases.ts`).
 */

const T = "app/[locale]/(teacher)/teacher";
const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);
const json = (value: unknown) => JSON.stringify(value);

export type Answer = { status?: string; error?: string; fieldErrors?: Record<string, string>; gradeWarning?: unknown; otherStudy?: number; done?: { added: number; failed: { name: string; error: string }[] }; token?: string; href?: string; study?: string[]; students?: { id: string }[]; privateStudent?: boolean };
export type Action = (state: object, data: FormData) => Promise<Answer>;
export const said = (answer: Answer) => answer.status ?? answer.error ?? (answer.fieldErrors ? Object.entries(answer.fieldErrors).map((entry) => entry.join(":")).join("+") : json(answer));

type OwnActions = { registerOwnStudentAction: Action; addOwnStudentAction: Action; findOwnStudentAction: Action };
type BringActions = { askToBringStudentsAction: Action; stopBringingStudentsAction: Action };
type ManyActions = { bringFromListsAction: Action; createClassJoinLinkAction: Action; revokeClassJoinLinkAction: Action };
type JoinActions = { joinClassByLinkAction: Action };
export const own = await realActions<OwnActions>(`${T}/students/manage-actions.ts`);
export const ask = await realActions<BringActions>(`${T}/centers/bring-actions.ts`);
export const many = await realActions<ManyActions>(`${T}/students/bring/actions.ts`);
export const door = await realActions<JoinActions>("app/[locale]/(auth)/join-link-actions.ts");

export async function privateSchool(prisma: PrismaClient, w: FamilyWorld, study: StudyCatalog, tag: string, { allowed = true, premium = true } = {}) {
  const s = await schoolAt(prisma, w, tag, study);
  await prisma.permissionGrant.createMany({
    data: (["OWNER", "MANAGER", "RECEPTIONIST", "TEACHER"] as const).flatMap((role) => DEFAULT_ROLE_GRANTS[role].map((action) => scopedData(s.at.id, { role, action, allowed: true }))),
    skipDuplicates: true,
  });
  const allow = (teacherUserId: string, on: boolean) => prisma.membership.updateMany({ where: { centerId: s.at.id, userId: teacherUserId }, data: { bringsPrivateStudents: on } });
  const pay = (userId: string, days: number | null) => prisma.user.update({ where: { id: userId }, data: { premiumUntil: days === null ? null : later(days), premiumFrom: null } });
  if (premium) await pay(s.teacher.id, 30);
  if (allowed) await allow(s.teacher.id, true);
  // Every "Mr Ahmed" of this world has a name of his own.
  await prisma.membership.updateMany({ where: { centerId: s.at.id, userId: s.teacher.id }, data: { firstName: "Ahmed", lastName: `Teacher ${tag}`, firstNameAr: "أحمد", lastNameAr: "المدرس" } });

  const inClass = { placeKind: "class", placeId: s.mine.id };
  /** The teacher's own form, with "Private student" on. */
  const add = (more: Record<string, string | null>, as = s.teacher, centerId = s.at.id) => {
    signIn(as.id, centerId);
    return own.registerOwnStudentAction({}, form({
      locale: "en", centerId, ...inClass, firstName: "Salma", lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص",
      gradeId: study.g1, educationSystemId: study.american, privateStudent: "on", mutationId: randomUUID(), ...more,
    }));
  };
  const typed = (firstName: string, phone: string, more: Partial<StudentToBring["contact"]> = {}): StudentToBring => ({
    contact: { firstName, lastName: "Private", firstNameAr: "سلمى", lastNameAr: "خاص", phone, ...more }, gradeId: study.g1, educationSystemId: study.american,
  });
  const actor = { centerId: s.at.id, teacherUserId: s.teacher.id };
  const place = { kind: "class" as const, id: s.mine.id };
  const bring = async (firstName: string, phone: string, more: Partial<StudentToBring["contact"]> = {}, as = s.teacher, at: { kind: "class" | "session"; id: string } = place) => {
    const result = await bringPrivateStudent(prisma, { centerId: s.at.id, teacherUserId: as.id }, { place: at, student: typed(firstName, phone, more), mutationId: randomUUID(), locale: "en" });
    if (!result.ok) throw new Error(`fixture: bring ${result.error}`);
    return prisma.studentProfile.findUniqueOrThrow({ where: { id: result.studentProfileId } });
  };
  const records = (where: Prisma.StudentProfileWhereInput = {}) =>
    prisma.studentProfile.findMany({ where: { centerId: s.at.id, ...where }, include: { user: true, enrollments: true, privateTeachers: true, teacherStudentContacts: true }, orderBy: { createdAt: "asc" } });
  const copies = (teacherUserId = s.teacher.id) => prisma.teacherStudentContact.findMany({ where: { centerId: s.at.id, teacherUserId }, orderBy: { createdAt: "asc" } });
  const seats = (record: { id: string }, classGroupId = s.mine.id) => prisma.enrollment.count({ where: { centerId: s.at.id, classGroupId, studentProfileId: record.id, status: "ACTIVE" } });
  const notices = (kinds: NotificationKind[]) => prisma.notification.findMany({ where: { centerId: s.at.id, kind: { in: kinds } }, select: { userId: true, kind: true, payload: true }, orderBy: { createdAt: "asc" } });
  const audits = (actions: string[]) => prisma.auditLog.findMany({ where: { centerId: s.at.id, action: { in: actions } }, orderBy: { createdAt: "asc" } });
  return { ...s, study, allow, pay, inClass, add, typed, actor, place, bring, records, copies, seats, notices, audits };
}
export type School = Awaited<ReturnType<typeof privateSchool>>;

export const CONTACT_COLUMNS = ["email", "phone", "altPhone", "parentFirstName", "parentLastName", "parentFirstNameAr", "parentLastNameAr", "parentPhone", "parentAltPhone"] as const;
/** No contact on the branch's record, nor on the person behind it. */
export const bare = (record: Awaited<ReturnType<School["records"]>>[number]) =>
  CONTACT_COLUMNS.every((column) => record[column] === null) && [record.user.email, record.user.phone, record.user.altPhone, record.user.contactPhone, record.user.pendingPhone].every((value) => value === null);

/** A phone in a text, however it is written there: only its digits in a row matter. */
export const holds = (text: string, phone: string) => text.replace(/[^0-9a-z]/gi, "").includes(phone.replace(/\D/g, "").slice(2));
