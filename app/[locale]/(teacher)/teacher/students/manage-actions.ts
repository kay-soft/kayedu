"use server";

import { revalidatePath } from "next/cache";

import { ctxCan, type TenantContext } from "@/lib/auth/tenant";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { resolveGrade, resolveSystem } from "@/lib/center-catalog-choice";
import { prisma } from "@/lib/db/client";
import { MatchGoneError, resolveContact } from "@/lib/db/identity";
import { ownStudentIdsByPhone } from "@/lib/db/private-contacts";
import { bringRight } from "@/lib/db/private-right";
import { bringPrivateStudent, privateStudyQuestion, type StudentToBring } from "@/lib/db/private-students";
import { scoped } from "@/lib/db/scoped";
import { WRITE_TRANSACTION_OPTIONS, runInTransaction } from "@/lib/db/session-lifecycle";
import { newStudentStudyWarning, studyQuestion } from "@/lib/db/staff-add";
import { registerStudentOnce, studentOfForm, writeNewStudent } from "@/lib/db/student-writes";
import {
  addStudentToOwnPlace,
  findStudentsForTeacher,
  ownPlace,
  removeStudentFromOwnClass,
  teacherReachesStudent,
  tellBranchOfRegistration,
  type OwnPlace,
  type TeacherActor,
  type TeacherPlace,
} from "@/lib/db/teacher-students";
import { formatDate } from "@/lib/format";
import { normalizePhone } from "@/lib/phone";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { exactStudentKey } from "@/lib/search";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  placeOf,
  teacherAddStudentSchema,
  teacherFindStudentSchema,
  teacherRegisterStudentSchema,
  teacherRemoveStudentSchema,
  type TeacherStudentState,
} from "@/lib/validation/teacher-students";

/**
 * BUG5 (notes 25 and 26) — a teacher adds students to their own classes and
 * sessions at a branch, and takes them off a class. `student.manage.own` at that
 * branch (TEACHER only, the Owner may switch it off), and the class or session
 * must be this teacher's (`lib/db/teacher-students.ts`). No payment, attendance
 * or price is reachable from here: the student shows as not paid and the branch
 * takes the money.
 */

const FORBIDDEN: TeacherStudentState = { error: "forbidden" };
const NOT_FOUND: TeacherStudentState = { error: "notFound" };
const TOO_MANY: TeacherStudentState = { error: "rateLimited" };

/** Who acts, and at which branch: both from the resolved context, never from the form. */
const actorOf = (ctx: TenantContext): TeacherActor => ({ centerId: ctx.center.id, teacherUserId: ctx.user.id });

/** ADD6: the teacher's own private students here whom a whole phone names. A code or a name asks nothing. */
async function ownIdsFor(actor: TeacherActor, query: string): Promise<string[]> {
  const phone = normalizePhone(query);
  return phone ? ownStudentIdsByPhone(prisma, { ...actor, phone }) : [];
}

const mayChange = (userId: string) => checkRateLimits([{ name: "teacherStudentChangePerUser", key: userId }]);

function revalidatePlace(locale: string, place: TeacherPlace): void {
  revalidatePath(`/${locale}${place.kind === "class" ? ROUTES.teacherClass(place.id) : ROUTES.teacherSession(place.id)}`);
}

/** The place's answer, for one student: added, or why not. */
async function addToPlace(actor: TeacherActor, place: TeacherPlace, studentProfileId: string, locale: string): Promise<TeacherStudentState> {
  const added = await runInTransaction(prisma, (tx) => addStudentToOwnPlace(tx, actor, { place, studentProfileId, now: new Date() }));
  if (added.ok) {
    revalidatePlace(locale, place);
    return { status: "added" };
  }
  return { error: added.error, ...("date" in added && added.date ? { errorDate: formatDate(added.date, locale) } : {}) };
}

/** Find a student: a whole code or phone among the branch's students, or a name among the teacher's own. */
export async function findOwnStudentAction(_state: TeacherStudentState, formData: FormData): Promise<TeacherStudentState> {
  const parsed = teacherFindStudentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, query } = parsed.data;
  // U7: the row's branch, re-resolved — its own `student.manage.own`.
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return FORBIDDEN;
  const actor = actorOf(ctx);

  const place = await ownPlace(prisma, actor, placeOf(parsed.data));
  if (!place) return NOT_FOUND;
  // Codes are short: looking one up costs from a limit of its own, a name of a student they teach does not.
  if (exactStudentKey(query) && !(await checkRateLimits([{ name: "teacherStudentLookupPerUser", key: ctx.user.id }]))) {
    return TOO_MANY;
  }
  const students = await findStudentsForTeacher(prisma, actor, { query, place, locale, ownIds: await ownIdsFor(actor, query) });
  if (students === null) return { fieldErrors: { query: "wholeKey" }, query };
  return { status: "found", query, students };
}

/** Add a student who is already registered at the branch. */
export async function addOwnStudentAction(_state: TeacherStudentState, formData: FormData): Promise<TeacherStudentState> {
  const parsed = teacherAddStudentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, studentProfileId, query, gradeDecision } = parsed.data;
  // U7: the row's branch, re-resolved — its own `student.manage.own`.
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return FORBIDDEN;
  const actor = actorOf(ctx);
  if (!(await mayChange(ctx.user.id))) return TOO_MANY;

  const place = placeOf(parsed.data);
  const target = await ownPlace(prisma, actor, place);
  if (!target) return NOT_FOUND;
  // An id alone is never enough: the student is one they teach, or the code or phone typed is theirs.
  if (!(await teacherReachesStudent(prisma, actor, studentProfileId, query, await ownIdsFor(actor, query)))) return NOT_FOUND;

  // Note 12's question, as for every add: Cancel or Continue. Changing a grade stays the branch's.
  if (!gradeDecision) {
    const gradeWarning = await studyQuestion(prisma, {
      centerId: actor.centerId,
      locale,
      studentProfileId,
      target,
      targetKind: target.studyOf,
      place,
      // FIX1: a teacher is told the name of a class of their own only.
      reader: actor,
      timeZone: centreTimeZone(ctx.settings),
    });
    if (gradeWarning) return { error: "gradeMismatch", gradeWarning };
  }
  return addToPlace(actor, place, studentProfileId, locale);
}

/**
 * Register a new student of the branch and add them. The branch's own writer and
 * its rules (`writeNewStudent`, GO3): a phone that is on a student of this branch
 * already registers nobody and answers with that student; a phone known only at
 * another branch says nothing.
 *
 * D-BUG3-13: the student is registered first, then given a place. A refused
 * place answers `registeredOnly`, and the branch is told of the student.
 */
export async function registerOwnStudentAction(_state: TeacherStudentState, formData: FormData): Promise<TeacherStudentState> {
  const parsed = teacherRegisterStudentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, phone, mutationId, gradeDecision, firstName, lastName, firstNameAr, lastNameAr } = parsed.data;
  // U7: the row's branch, re-resolved — its own `student.manage.own`.
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return FORBIDDEN;
  const actor = actorOf(ctx);
  if (!mutationId) return { error: "formOutdated" };
  if (!(await mayChange(ctx.user.id))) return TOO_MANY;

  const { centerId } = actor;
  const db = scoped(ctx);
  const place = placeOf(parsed.data);
  const [target, sent, grade, system] = await Promise.all([
    ownPlace(prisma, actor, place),
    studentOfForm(prisma, centerId, mutationId),
    resolveGrade(db, parsed.data.gradeId),
    resolveSystem(db, parsed.data.educationSystemId),
  ]);
  if (!target) return NOT_FOUND;

  // ADD6 (D-ADD6-4): a private student of the teacher's own is another writer's, and its own rules.
  if (parsed.data.privateStudent) {
    if (!sent && !target.active) return { error: "classInactive" };
    if (!grade.ok || !system.ok) {
      return { fieldErrors: { ...(grade.ok ? {} : { gradeId: "notFound" }), ...(system.ok ? {} : { educationSystemId: "notFound" }) } };
    }
    return registerPrivateStudent(ctx, {
      place,
      target,
      student: {
        contact: { firstName, lastName, firstNameAr, lastNameAr, phone, parentPhone: parsed.data.parentPhone },
        gradeId: grade.id,
        educationSystemId: system.id,
      },
      mutationId,
      asked: gradeDecision || sent !== null,
      locale,
    });
  }

  const giveAPlace = async (studentProfileId: string): Promise<TeacherStudentState> => {
    const added = await addToPlace(actor, place, studentProfileId, locale);
    // In it already: this form's own first send did it.
    if (!added.error || added.error === "alreadyEnrolled" || added.error === "alreadyBooked") return { status: "created" };
    return { ...added, registeredOnly: { studentProfileId } };
  };
  // Sent before: the student is there, and every question was answered then.
  if (sent) return giveAPlace(sent);

  if (!target.active) return { error: "classInactive" };
  if (!grade.ok || !system.ok) {
    return { fieldErrors: { ...(grade.ok ? {} : { gradeId: "notFound" }), ...(system.ok ? {} : { educationSystemId: "notFound" }) } };
  }

  const resolution = await resolveContact({ centerId, actorUserId: actor.teacherUserId, adding: "student" }, { phone });
  if (resolution.kind === "rateLimited") return TOO_MANY;
  // A phone links nobody (rule 4): a match by phone is a student of this branch, so the teacher adds that one.
  // ADD6: …and so is a private student of their own with this number.
  const ownIds = await ownIdsFor(actor, phone);
  if (resolution.kind !== "none" || ownIds.length > 0) {
    const students = await findStudentsForTeacher(prisma, actor, { query: phone, place: target, locale, ownIds });
    return { status: "found", phoneHere: true, query: phone, students: students ?? [] };
  }

  const name = { firstName, lastName, firstNameAr, lastNameAr };
  if (!gradeDecision) {
    const gradeWarning = await newStudentStudyWarning(prisma, {
      centerId,
      locale,
      name,
      record: { gradeId: grade.id, educationSystemId: system.id },
      linkUserId: null,
      target,
      targetKind: target.studyOf,
    });
    if (gradeWarning) return { error: "gradeMismatch", gradeWarning };
  }

  let student: { id: string };
  try {
    student = await registerStudentOnce(prisma, { centerId, mutationId }, (tx, id) =>
      writeNewStudent(tx, {
        centerId,
        actorUserId: actor.teacherUserId,
        id,
        linkUserId: null,
        record: {
          name,
          typed: { ...name, email: null, phone, altPhone: null },
          gradeId: grade.id,
          educationSystemId: system.id,
          parentFirstName: null,
          parentLastName: null,
          parentFirstNameAr: null,
          parentLastNameAr: null,
          parentPhone: null,
          parentAltPhone: null,
          locale,
        },
      }),
    );
  } catch (error) {
    if (error instanceof MatchGoneError) return { error: "formOutdated" };
    throw error;
  }
  const answer = await giveAPlace(student.id);
  // Placed: the branch's notice names the class or session. Not placed: it still hears of the student.
  if (answer.registeredOnly) {
    await prisma.$transaction((tx) => tellBranchOfRegistration(tx, actor, student.id, new Date()), WRITE_TRANSACTION_OPTIONS);
  }
  return answer;
}

/**
 * ADD6 (D-ADD6-4, -5): the switch "Private student" was on. The contact goes to
 * the teacher's own copy and the branch gets a name, a grade and a system. The
 * right is asked first, so that a form left open says so at once, and again
 * inside the write. The answer is "Added", whoever the phone turned out to be.
 */
async function registerPrivateStudent(
  ctx: TenantContext,
  input: { place: TeacherPlace; target: OwnPlace; student: StudentToBring; mutationId: string; asked: boolean; locale: string },
): Promise<TeacherStudentState> {
  const actor = actorOf(ctx);
  const { place, target, student, mutationId, locale } = input;
  const right = await bringRight(prisma, actor);
  if (right.refusal) return { error: right.refusal };
  if (!input.asked) {
    const gradeWarning = await privateStudyQuestion(prisma, actor, { place, target, student, locale, timeZone: centreTimeZone(ctx.settings) });
    if (gradeWarning) return { error: "gradeMismatch", gradeWarning };
  }
  const added = await bringPrivateStudent(prisma, actor, { place, student, mutationId, locale });
  if (!added.ok) return { error: added.error, ...(added.date ? { errorDate: formatDate(added.date, locale) } : {}) };
  revalidatePlace(locale, place);
  return { status: "created", privateStudent: true };
}

/** Note 26 — Remove from class: from now on; attendance and payments stay. */
export async function removeOwnStudentAction(_state: TeacherStudentState, formData: FormData): Promise<TeacherStudentState> {
  const parsed = teacherRemoveStudentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { locale, classGroupId, studentProfileId } = parsed.data;
  // U7: the row's branch, re-resolved — its own `student.manage.own`.
  const ctx = await teacherBranchContext(parsed.data.centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return FORBIDDEN;
  const actor = actorOf(ctx);
  if (!(await mayChange(ctx.user.id))) return TOO_MANY;

  const removed = await runInTransaction(prisma, (tx) =>
    removeStudentFromOwnClass(tx, actor, { classGroupId, studentProfileId, now: new Date() }),
  );
  if (!removed.ok) return { error: removed.error };
  revalidatePath(`/${locale}${ROUTES.teacherStudent(studentProfileId)}`);
  revalidatePath(`/${locale}${ROUTES.teacherClass(classGroupId)}`);
  return { status: "removed" };
}
