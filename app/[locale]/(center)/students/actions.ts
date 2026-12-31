"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { applyAccountGrade } from "@/lib/db/account-study";
import { confirmGradePromotion, undoGradePromotion } from "@/lib/db/promotion";
import { writeAuditLog } from "@/lib/db/audit";
import { resolveGrade, resolveSystem } from "@/lib/center-catalog-choice";
import { prisma } from "@/lib/db/client";
import {
  deletePersonIfOrphaned,
  describeMatch,
  MatchGoneError,
  resolveContact,
  seedLocalName,
} from "@/lib/db/identity";
import { linkParentsOfProfile } from "@/lib/db/family-auto-link";
import { WRITE_TRANSACTION_OPTIONS, runInTransaction } from "@/lib/db/session-lifecycle";
import { answerNewNumber, changeStudentPhone } from "@/lib/db/student-phone";
import { changeConsentAsStaff } from "@/lib/db/guardian-consent";
import { giveBranchContact, samePersonStep, sameStudentHere } from "@/lib/db/private-ends";
import { enrolStudent, newStudentStudyWarning, studyQuestion } from "@/lib/db/staff-add";
import { registerStudentOnce, studentOfForm, writeNewStudent } from "@/lib/db/student-writes";
import { studentCardSvg } from "@/lib/db/id-cards";
import { issueBranchCode, revokeBranchCode, revokeFamilyLink } from "@/lib/db/parents";
import { scoped, scopedIgnoringVisibilityWindow, type ScopedDb } from "@/lib/db/scoped";
import { studentDeleteBlockers } from "@/lib/db/students";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { scopedWhere } from "@/lib/db/tenant-scope";
import { removeStoredObject, signedUrlFor, uploadIdCard } from "@/lib/db/storage";
import { formatDate } from "@/lib/format";
import { centreTimeZone } from "@/lib/scheduling";
import { redirect } from "@/lib/i18n/navigation";
import { limitValue } from "@/lib/limits";
import { normalizePhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { ID_CARDS_BUCKET, studentIdCardPath } from "@/lib/storage-paths";
import { fieldErrorsFrom } from "@/lib/validation/form";
import { staffConsentSchema } from "@/lib/validation/guardian-consent";
import {
  gradePromotionConfirmSchema,
  gradePromotionUndoSchema,
  giveContactSchema,
  newNumberSchema,
  studentActionSchema,
  studentActiveSchema,
  studentCreateSchema,
  studentGradeSchema,
  studentUpdateSchema,
  type PeopleActionState,
  type PhoneLookupResult,
} from "@/lib/validation/people";
import { branchCodeSchema, branchRevokeLinkSchema, type FamilyActionState } from "@/lib/validation/parents";
import { parseActionArgs, phoneLookupArgs, searchArgs } from "@/lib/validation/action-args";
import { logBestEffort } from "@/lib/log";
import { localDisplayName } from "@/lib/person-name";

/**
 * Students (M3, revised). Every action follows docs/02 §7: getTenantContext()
 * → permission check → zod → scoped write → audit if sensitive → revalidate.
 *
 * A student is a **StudentProfile** at this center, hanging off one global
 * `User` (CLAUDE.md rule 4). Registering someone who already exists links a
 * profile to that person and says so in the UI — it never creates a second
 * identity and never merges silently (spec §5).
 *
 * Name and contact details (firstName/lastName/email/phone/altPhone) are
 * **this center's own local record** for the student (docs/01-data-model.md
 * §6) — seeded from the global `User` at creation, then always editable here,
 * independently of any other center, with no lock of any kind. The student
 * code is never typed: it is claimed race-free from a per-center counter
 * (`lib/db/students.ts`) in the same transaction that creates the record.
 */

const FORBIDDEN: PeopleActionState = { error: "forbidden" };
const NOT_FOUND: PeopleActionState = { error: "notFound" };

type Scope = { ctx: TenantContext; db: ScopedDb };

/** Receptionists register students; only Manager/Owner delete them (spec §3). */
async function studentScope(): Promise<Scope | PickBranch | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.manage")) return null;
  return { ctx, db: scoped(ctx) };
}

function revalidateStudentList(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerStudents}`);
  // A freshly registered student must be findable by the Reception Desk's
  // search immediately (M5) — not just on the Students list.
  revalidatePath(`/${locale}${ROUTES.centerReception}`);
}

/** List + detail — the two views that show name, grade, code and status. */
function revalidateStudentDetail(locale: string, studentId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerStudent(studentId)}`);
}

/** Card + paper only — the views affected by a photo or a printable field. */
function revalidateStudentPrintables(locale: string, studentId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerStudentCard(studentId)}`);
  revalidatePath(`/${locale}${ROUTES.centerStudentPaper(studentId)}`);
}

// ── Live type-ahead (M18, docs/04 §11.8) ────────────────────────────────────

/**
 * Bounded, server-checked results for the Students list's live search — the
 * exact same search (`lib/search.ts`) the full page uses, just
 * capped short for a dropdown instead of paginated. Re-checks permission
 * itself rather than trusting that the page that rendered the input did —
 * every action in this file follows that rule.
 */
export async function searchStudentsTypeAheadAction(
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const scope = await studentScope();
  if (isPickBranch(scope)) return [];
  if (!scope) return [];
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];

  const rows = await scope.db.students.search({
    query: trimmed,
    take: 8,
  });

  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.studentCode,
    href: ROUTES.centerStudent(row.id),
  }));
}

// ── Receptionist phone lookup (M18, spec §5.1) ──────────────────────────────
// Explicitly NOT a raw "phone → full record" endpoint: it is the exact same
// duplicate-match workflow (`resolveContact`/`describeMatch`) the add-student
// form already runs on submit, just reachable from a phone alone, before the
// rest of the form is filled in — minimum fields, rate-limited inside
// `resolveContact` (the shared store, SEC-11), and a match still requires the
// form's own explicit "link" submit to attach anything. Since SEC-2a (D-02) a
// phone is never a link key, so a phone alone only ever finds someone who is
// already a student here.

export async function lookupPersonByPhoneAction(
  phone: string,
): Promise<PhoneLookupResult> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return { status: "notFound" };
  if (!scope) return { status: "notFound" };
  const args = parseActionArgs(phoneLookupArgs, [phone]);
  if (!args) return { status: "notFound" };

  const normalized = normalizePhone(args[0]);
  if (!normalized) return { status: "notFound" };

  const resolution = await resolveContact(
    { centerId: scope.ctx.center.id, actorUserId: scope.ctx.user.id, adding: "student" },
    { phone: normalized },
  );
  if (resolution.kind === "rateLimited") return { status: "rateLimited" };
  if (resolution.kind !== "matched") return { status: "notFound" };

  const match = await describeMatch(
    scope.ctx.center.id,
    resolution.match,
    { phone: normalized },
    await getLocale(),
  );
  return { status: "found", match };
}

// ── Add ────────────────────────────────────────────────────────────────────

/**
 * Register a student. BUG3 (note 7): opened from a class page it carries that
 * class (`classGroupId`, needs `class.manage` too) and registers, then
 * enrols, after the question every staff add asks when the grade or the
 * education system differs.
 *
 * D-BUG3-13: the student and the audit row commit together, before the class
 * is asked for a place. A class that refuses answers with its reason **and**
 * `registeredOnly`: the student is registered, only not in the class. The same
 * form sent again (its `mutationId`) goes on with that student.
 */
export async function createStudentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = studentCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const {
    locale,
    firstName,
    lastName,
    firstNameAr,
    lastNameAr,
    email,
    phone,
    altPhone,
    gradeId,
    educationSystemId,
    parentFirstName,
    parentLastName,
    parentFirstNameAr,
    parentLastNameAr,
    parentPhone,
    parentAltPhone,
    linkUserId,
    classGroupId,
    gradeDecision,
    samePerson,
    samePersonPhone,
    mutationId,
  } = parsed.data;
  const centerId = scope.ctx.center.id;
  if (classGroupId && !ctxCan(scope.ctx, "class.manage")) return FORBIDDEN;
  if (!mutationId) return { error: "formOutdated" };

  const [grade, system, classGroup, sent] = await Promise.all([
    resolveGrade(scope.db, gradeId),
    resolveSystem(scope.db, educationSystemId),
    classGroupId ? scope.db.classGroups.findById(classGroupId) : null,
    studentOfForm(prisma, centerId, mutationId),
  ]);
  if (classGroupId && !classGroup) return NOT_FOUND;

  /** The place in the class for the student this form registered, or just "registered". */
  const place = async (studentProfileId: string): Promise<PeopleActionState> => {
    if (classGroup) {
      const enrolled = await runInTransaction(prisma, (tx) =>
        enrolStudent(tx, { centerId, classGroupId: classGroup.id, studentProfileId, actorUserId: scope.ctx.user.id, source: "class" }),
      );
      // Enrolled already: this form's own first send did it.
      if (!enrolled.ok && enrolled.error !== "alreadyEnrolled") {
        return {
          error: enrolled.error,
          ...(enrolled.error === "sessionFull" ? { errorDate: formatDate(enrolled.date, locale) } : {}),
          registeredOnly: { studentProfileId },
        };
      }
      revalidatePath(`/${locale}${ROUTES.centerClass(classGroup.id)}`);
    }
    return { status: "created", studentProfileId };
  };
  // Sent before: the student is there, and every question was answered then.
  if (sent) return place(sent);

  if (classGroup && !classGroup.active) return { error: "classInactive" };
  if (!grade.ok) return { fieldErrors: { gradeId: "notFound" } };
  if (!system.ok) return { fieldErrors: { educationSystemId: "notFound" } };

  const contact = { email, phone };
  const resolution = await resolveContact(
    { centerId, actorUserId: scope.ctx.user.id, adding: "student" },
    contact,
  );
  if (resolution.kind === "rateLimited") return { error: "rateLimited" };

  // ADD7 (D-ADD7-14): a teacher typed this very number for a student here. Asked about a
  // complete form only, on the lookup limit just spent, and before any other question.
  const same = await samePersonStep(prisma, { centerId, locale, phone, samePerson, samePersonPhone });
  if (same.kind === "ask") return { status: "samePerson", samePerson: same.samePerson };
  if (same.kind === "same") {
    const { studentProfileId } = same;
    const inClass = classGroup && (await scope.db.enrollments.findExisting(classGroup.id, studentProfileId));
    if (classGroup && !inClass && gradeDecision !== "continue") {
      const place = { kind: "class" as const, id: classGroup.id };
      const about = { centerId, locale, studentProfileId, target: classGroup, targetKind: "class" as const, place };
      const gradeWarning = await studyQuestion(prisma, { ...about, reader: "branch", timeZone: centreTimeZone(scope.ctx.settings) });
      if (gradeWarning) return { error: "gradeMismatch", gradeWarning };
    }
    const parent = { parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone };
    const kept = await sameStudentHere(prisma, { centerId, actorUserId: scope.ctx.user.id, studentProfileId, contact: { phone, altPhone, email, ...parent } });
    if (!kept.ok) return { error: kept.error };
    revalidateStudentDetail(locale, studentProfileId);
    revalidateStudentPrintables(locale, studentProfileId);
    revalidateStudentList(locale);
    return place(studentProfileId);
  }

  // Two different people carry these details — merging identities is a manual,
  // audited admin action (docs/02 §3), not something this form decides.
  if (resolution.kind === "conflict") return { error: "contactConflict" };

  let userId: string | null = null;
  let described: Awaited<ReturnType<typeof describeMatch>> | null = null;

  if (resolution.kind === "matched") {
    const match = await describeMatch(centerId, resolution.match, contact, locale);
    described = match;

    // Show the person before linking anything (spec §5).
    if (linkUserId !== resolution.match.user.id) {
      return { status: "matchFound", match };
    }
    if (match.existingHere === "student" || !match.linkable) {
      return { error: "alreadyStudent", match };
    }
    userId = resolution.match.user.id;
  } else if (linkUserId) {
    return { error: "matchGone" };
  }

  // The name to seed onto this center's record: the existing person's real
  // name when linking to a match (unless it is masked, D-08), or the form's
  // own input for a brand-new person (docs/01 §6) — editable here immediately
  // either way, no lock.
  const name = seedLocalName(resolution, { firstName, lastName, firstNameAr, lastNameAr }, described);

  // BUG3 (D-BUG3-2): the class's grade or system differs — asked before anyone
  // is registered. A person shown without a name is not compared.
  if (classGroup && gradeDecision !== "continue") {
    const gradeWarning = await newStudentStudyWarning(prisma, {
      centerId,
      locale,
      name,
      record: { gradeId: grade.id, educationSystemId: system.id },
      linkUserId: described?.name ? userId : null,
      target: classGroup,
      targetKind: "class",
    });
    if (gradeWarning) return { error: "gradeMismatch", gradeWarning, ...(described ? { match: described } : {}) };
  }

  // AA9 (D-AA9): the one writer of a new student (lib/db/student-writes.ts),
  // shared with the Excel import — the person, the code claim, the profile,
  // its audit row and the parent-phone link (T8) in one transaction: a
  // rollback for any reason undoes the claim too, so a crash never burns a
  // code into a permanent gap (docs/01 §6). The class comes after it.
  let created: { id: string };
  try {
    created = await registerStudentOnce(prisma, { centerId, mutationId }, (tx, id) =>
      writeNewStudent(tx, {
        centerId,
        actorUserId: scope.ctx.user.id,
        id,
        linkUserId: userId,
        record: {
          name,
          typed: { firstName, lastName, firstNameAr, lastNameAr, email, phone, altPhone },
          gradeId: grade.id,
          educationSystemId: system.id,
          parentFirstName,
          parentLastName,
          parentFirstNameAr,
          parentLastNameAr,
          parentPhone,
          parentAltPhone,
          locale,
        },
      }),
    );
  } catch (error) {
    if (error instanceof MatchGoneError) return { error: "matchGone" };
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return { error: "contactInUse" };
    }
    throw error;
  }
  revalidateStudentList(locale);
  return place(created.id);
}

// ── Edit ───────────────────────────────────────────────────────────────────

export async function updateStudentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = studentUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const {
    locale,
    studentProfileId,
    firstName,
    lastName,
    firstNameAr,
    lastNameAr,
    email,
    phone,
    altPhone,
    gradeId,
    educationSystemId,
    parentFirstName,
    parentLastName,
    parentFirstNameAr,
    parentLastNameAr,
    parentPhone,
    parentAltPhone,
    phoneChange,
    contactHidden,
  } = parsed.data;

  const student = await scope.db.students.findDetailById(studentProfileId);
  if (!student) return NOT_FOUND;
  // ADD6 (D-ADD6-3): of a teacher's private student the branch corrects the names, the
  // grade and the system. The form has no other field, so a contact here is a direct call.
  const typedContact = [email, phone, altPhone, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone].some(Boolean);
  if ((student.privateAt || contactHidden) && typedContact) return { error: "privateStudent" };

  const [grade, system, perHour] = await Promise.all([
    resolveGrade(scope.db, gradeId, student.gradeId),
    resolveSystem(scope.db, educationSystemId, student.educationSystemId),
    limitValue("studentPhoneChangePerStudent"),
  ]);
  if (!grade.ok) return { fieldErrors: { gradeId: "notFound" } };
  if (!system.ok) return { fieldErrors: { educationSystemId: "notFound" } };

  // This center's own record — name included — is always editable, with no
  // lock of any kind (docs/01 §6). The student code is never part of this
  // form; it was assigned once, at creation.
  // AA9 (T8, D-AA9): saving a parent phone links the account that holds it
  // (lib/db/family-auto-link.ts), on the save's own transaction. GO3B
  // (D-GO3B-6): a number changed or cleared closes what it opened at this branch.
  // GO3 (D-GO3-5): the phone first, by its own rule (lib/db/student-phone.ts) —
  // refused or still to be asked about, nothing of this form is saved.
  const phoneChanged = await prisma.$transaction(async (tx) => {
    // ADD7 (D-ADD7-13): the form of a private student has the names, the grade and the
    // system. What it does not show it does not clear, also when the branch got a contact
    // of its own while the page was open.
    if (contactHidden) {
      await tx.studentProfile.updateMany({
        where: scopedWhere(scope.ctx.center.id, { id: student.id }),
        data: { firstName, lastName, firstNameAr, lastNameAr, gradeId: grade.id, educationSystemId: system.id },
      });
      return { ok: true as const };
    }
    const changed = await changeStudentPhone(tx, {
      centerId: scope.ctx.center.id,
      studentProfileId: student.id,
      phone,
      choice: phoneChange ?? null,
      actorUserId: scope.ctx.user.id,
      perHour,
    });
    if (!changed.ok) return changed;
    await tx.studentProfile.updateMany({
      where: scopedWhere(scope.ctx.center.id, { id: student.id }),
      data: {
        firstName,
        lastName,
        firstNameAr,
        lastNameAr,
        gradeId: grade.id,
        educationSystemId: system.id,
        email,
        altPhone,
        parentFirstName,
        parentLastName,
        parentFirstNameAr,
        parentLastNameAr,
        parentPhone,
        parentAltPhone,
      },
    });
    // GO3B (D-GO3B-6): also with no parent phone left — a number taken off closes what it opened here.
    await linkParentsOfProfile(tx, { centerId: scope.ctx.center.id, studentProfileId: student.id, actorUserId: scope.ctx.user.id });
    return changed;
  }, WRITE_TRANSACTION_OPTIONS);
  if (!phoneChanged.ok) {
    if (phoneChanged.error === "askWhose") return { status: "askWhose" };
    if (phoneChanged.error === "tooManyPhoneChanges") {
      return { fieldErrors: { phone: "tooManyPhoneChanges" }, minutes: phoneChanged.minutes };
    }
    return { error: phoneChanged.error };
  }

  revalidateStudentDetail(locale, student.id);
  revalidateStudentPrintables(locale, student.id);
  revalidateStudentList(locale);
  return { status: "saved" };
}

/**
 * ADD7 (D-ADD7-13): the student or a parent gave **the branch** a phone or an email, and
 * staff type it on a teacher's private student. The student is the branch's own from then
 * on (`giveBranchContact`). The answer never says whether it is the teacher's number.
 */
export async function giveContactAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = giveContactSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { locale, studentProfileId, given: _given, ...contact } = parsed.data;

  const gave = await giveBranchContact(prisma, { centerId: scope.ctx.center.id, studentProfileId, actorUserId: scope.ctx.user.id, contact });
  if (!gave.ok) return { error: gave.error };
  // Somebody else added one while this window was open: the page shows it, and nothing was changed.
  if (!gave.ended) return { error: "contactThere" };
  revalidateStudentDetail(locale, studentProfileId);
  revalidateStudentPrintables(locale, studentProfileId);
  revalidateStudentList(locale);
  return { status: "saved" };
}

/**
 * GO3 (D-GO3-9): the number this student confirmed and sent to this branch —
 * *Use it* puts it on the record, *Ignore* leaves the record as it is.
 */
export async function answerNewNumberAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = newNumberSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "generic" };
  const { locale, studentProfileId, newNumberId, use } = parsed.data;

  const answered = await answerNewNumber(prisma, {
    centerId: scope.ctx.center.id,
    studentProfileId,
    newNumberId,
    actorUserId: scope.ctx.user.id,
    use,
  });
  revalidateStudentDetail(locale, studentProfileId);
  if (!answered.ok) return { error: "newNumberGone" };
  if (use) {
    revalidateStudentPrintables(locale, studentProfileId);
    revalidateStudentList(locale);
  }
  return { status: "saved" };
}

export async function setStudentActiveAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = studentActiveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { studentProfileId, active, locale } = parsed.data;
  const student = await scope.db.students.findById(studentProfileId);
  if (!student) return NOT_FOUND;
  if (student.active === active) return { status: "saved" };

  await scope.db.students.update(student.id, { active });

  // Active/inactive shows on the list row and the detail header only.
  revalidateStudentList(locale);
  revalidateStudentDetail(locale, student.id);
  return { status: "saved" };
}

// ── Delete ─────────────────────────────────────────────────────────────────

export async function deleteStudentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  // Delete is a Manager/Owner action, never a receptionist's (spec §3).
  if (!ctxCan(ctx, "student.delete")) return FORBIDDEN;
  const db = scoped(ctx);

  const parsed = studentActionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { studentProfileId, locale } = parsed.data;
  const student = await db.students.findDetailById(studentProfileId);
  if (!student) return NOT_FOUND;

  // Attendance and money are append-only (CLAUDE.md rule 2): a student with
  // history is deactivated, not deleted. The whole history counts, not just
  // what the visibility window shows (SEC-62's "integrity" opt-out).
  if ((await studentDeleteBlockers(scopedIgnoringVisibilityWindow(ctx, "integrity"), student.id)) > 0) {
    return { error: "studentInUse" };
  }

  // The ID card goes with the record; its path is re-checked against this
  // center before anything is removed. AA9 (T7): `photoUrl` is DEPRECATED and
  // never read — an old photo's object stays until docs/05's photo line decides.
  await removeStoredObject(
    ctx.center.id,
    ID_CARDS_BUCKET,
    studentIdCardPath(ctx.center.id, student.id),
  ).catch(logBestEffort("deleted student's ID card clean-up"));

  await db.students.remove(student.id);

  const blocks = await db.studentBlocks.list({ blockedUserId: student.userId });
  for (const block of blocks) await db.studentBlocks.remove(block.id);

  const personDeleted = await deletePersonIfOrphaned(student.userId);

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "student.delete",
    entityType: "StudentProfile",
    entityId: student.id,
    before: {
      userId: student.userId,
      studentCode: student.studentCode,
    },
    after: { personDeleted, blocksRemoved: blocks.length },
  });

  revalidateStudentList(locale);
  // The delete control lives on this very record's own detail page
  // (/students/[id]) — without a redirect, Next's automatic post-action
  // refresh of that same route re-fetches the now-deleted row and 404s
  // (docs/00-master-product-spec.md §7.1's "student-delete 404" gap). Send
  // the user back to the list instead of leaving them staring at a 404 for
  // the record they just removed.
  redirect({ href: ROUTES.centerStudents, locale });
  return { status: "deleted" };
}

// ── Grade promotion (F4: preview → confirm → undo) ─────────────────────────
//
// The preview is a page (`/students/promote?from=&to=`) that reads; these two
// actions write. Both gate on `student.promote` (MANAGER baseline; OWNER
// always), re-check everything on the server, and call `lib/db/promotion.ts`,
// which writes the grade changes, the batch and its audit row in one
// transaction. The old one-click "promote everyone in a grade" is gone.

const PROMOTION_ERRORS = {
  notFound: "notFound",
  samePromotionGrade: "samePromotionGrade",
  noNextGrade: "promotionNoNextGrade",
  notNextGrade: "promotionNotNextGrade",
  noStudentsToPromote: "noStudentsToPromote",
  tooMany: "tooManyStudents",
  notLatest: "promotionNotLatest",
  expired: "promotionExpired",
  alreadyUndone: "promotionAlreadyUndone",
} as const;

export async function confirmPromotionAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.promote")) return FORBIDDEN;

  const parsed = gradePromotionConfirmSchema.safeParse({
    ...Object.fromEntries(formData),
    studentIds: formData.getAll("studentIds"),
  });
  if (!parsed.success) {
    const fieldErrors = fieldErrorsFrom(parsed.error);
    // A bare "nothing ticked" is a form-level message, not a field's.
    if (fieldErrors.studentIds) return { error: fieldErrors.studentIds };
    return { fieldErrors };
  }

  const { fromGradeId, toGradeId, studentIds, locale } = parsed.data;
  const result = await confirmGradePromotion(prisma, {
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    fromGradeId,
    toGradeId,
    studentIds,
  });
  if (!result.ok) return { error: PROMOTION_ERRORS[result.error] };

  revalidateStudentList(locale);
  revalidatePath(`/${locale}${ROUTES.centerStudentsPromote}`);
  return { status: "saved", count: result.count, skipped: result.skipped };
}

export async function undoPromotionAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.promote")) return FORBIDDEN;

  const parsed = gradePromotionUndoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const result = await undoGradePromotion(prisma, {
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    batchId: parsed.data.batchId,
  });
  if (!result.ok) return { error: PROMOTION_ERRORS[result.error] };

  const { locale } = parsed.data;
  revalidateStudentList(locale);
  revalidatePath(`/${locale}${ROUTES.centerStudentsPromote}`);
  return { status: "saved", count: result.reverted, skipped: result.skipped };
}

/** Move one student — the same action, one row at a time. */
export async function setStudentGradeAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.promote")) return FORBIDDEN;
  const db = scoped(ctx);

  const parsed = studentGradeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { studentProfileId, gradeId, locale } = parsed.data;
  const student = await db.students.findById(studentProfileId);
  if (!student) return NOT_FOUND;

  const grade = await resolveGrade(db, gradeId, student.gradeId);
  if (!grade.ok) return { fieldErrors: { gradeId: "notFound" } };
  if (student.gradeId === grade.id) return { status: "saved" };

  await db.students.update(student.id, { gradeId: grade.id });

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "student.promote",
    entityType: "StudentProfile",
    entityId: student.id,
    before: { gradeId: student.gradeId },
    after: { gradeId: grade.id },
  });

  revalidateStudentList(locale);
  revalidateStudentDetail(locale, student.id);
  return { status: "saved" };
}

/**
 * "Use account grade" (F4): this branch adopts the student's own account grade
 * as its record. The existing student-edit permission (`student.manage`, the
 * one `updateStudentAction` needs); audited `student.grade.account`. Writes
 * this branch's `StudentProfile.gradeId` and nothing else.
 */
export async function applyAccountGradeAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = studentActionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { studentProfileId, locale } = parsed.data;

  const result = await applyAccountGrade(prisma, {
    centerId: scope.ctx.center.id,
    studentProfileId,
    actorUserId: scope.ctx.user.id,
  });
  if (!result.ok) return result.error === "gradeNotOffered" ? { error: "accountGradeNotOffered" } : NOT_FOUND;

  revalidateStudentList(locale);
  revalidateStudentDetail(locale, studentProfileId);
  return { status: "saved" };
}

/**
 * Guardian consent (GO1, D-GO1-7): needed or not, a signed paper received, or a
 * recorded consent removed — this branch's own record, audited
 * `student.consent`. Refused in support mode: KayEdu never answers for a guardian.
 */
export async function changeGuardianConsentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;
  if (scope.ctx.support) return { error: "supportNoConsent" };

  const parsed = staffConsentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;
  const { studentProfileId, change, locale } = parsed.data;

  const result = await changeConsentAsStaff(prisma, {
    centerId: scope.ctx.center.id,
    actorUserId: scope.ctx.user.id,
    studentProfileId,
    change,
  });
  // Another person answered first: show what is recorded now.
  revalidateStudentDetail(locale, studentProfileId);
  if (!result.ok) {
    if (result.error === "alreadyReceived") return { error: "consentAlreadyReceived" };
    if (result.error === "notReceived") return { error: "consentNotReceived" };
    return NOT_FOUND;
  }
  revalidateStudentList(locale);
  return { status: "saved" };
}

// ── ID card generation ─────────────────────────────────────────────────────

/**
 * Renders the card from `CenterSettings.cardLayout` and stores it under
 * `id-cards/{centerId}/{studentProfileId}.svg` (docs/02 §10), returning a
 * short-lived signed link for download.
 */
export async function generateIdCardAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await studentScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = studentActionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { studentProfileId, locale } = parsed.data;
  const student = await scope.db.students.findDetailById(studentProfileId);
  if (!student) return NOT_FOUND;

  const t = await getTranslations({ locale, namespace: "Students" });
  const svg = await studentCardSvg(scope.ctx, student, {
    dir: locale === "ar" ? "rtl" : "ltr",
    codeLabel: t("card.codeLabel"),
  });

  const stored = await uploadIdCard(scope.ctx.center.id, student.id, svg);
  if (!stored.ok) return { error: "storage" };

  const downloadUrl = await signedUrlFor(
    scope.ctx.center.id,
    ID_CARDS_BUCKET,
    stored.path,
  );

  revalidateStudentPrintables(locale, student.id);
  return downloadUrl
    ? { status: "generated", downloadUrl }
    : { error: "storage" };
}

// ── Parent access (F3) ──────────────────────────────────────────────────────

/**
 * The "Parent access" card on `/students/[id]` (F3, OD-6 decided). Every
 * action needs `parent.link.manage` (MANAGER_BASELINE — OWNER/MANAGER by
 * default, configurable like any other post-M12 action) on a non-denied
 * centre context, and resolves the student through `ctx.center.id` inside
 * `lib/db/parents.ts`, so another branch's student id is `notFound`. The
 * data layer writes the audit row in the same transaction.
 */
async function parentAccessContext() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  return ctxCan(ctx, "parent.link.manage") ? ctx : null;
}

/** "Generate parent code": the code comes back once, in this answer only. */
export async function generateParentCodeAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const ctx = await parentAccessContext();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return { error: "forbidden" };
  const parsed = branchCodeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await issueBranchCode(prisma, {
    centerId: ctx.center.id,
    studentProfileId: parsed.data.studentProfileId,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) return { error: result.error };
  revalidateStudentDetail(parsed.data.locale, parsed.data.studentProfileId);
  return { status: "issued", code: result.code };
}

/** Cancels this branch's waiting code for the student. */
export async function cancelParentCodeAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const ctx = await parentAccessContext();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return { error: "forbidden" };
  const parsed = branchCodeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };

  const result = await revokeBranchCode(prisma, {
    centerId: ctx.center.id,
    studentProfileId: parsed.data.studentProfileId,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) return { error: result.error };
  revalidateStudentDetail(parsed.data.locale, parsed.data.studentProfileId);
  return { status: "revoked" };
}

/** "Remove access": ends one parent's link, with a reason kept on the link. */
export async function revokeParentLinkAction(
  _state: FamilyActionState,
  formData: FormData,
): Promise<FamilyActionState> {
  const ctx = await parentAccessContext();
  if (isPickBranch(ctx)) return ctx;
  if (!ctx) return { error: "forbidden" };
  const parsed = branchRevokeLinkSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  // The link must belong to a student who is on this branch's books.
  const profile = await scoped(ctx).students.findById(parsed.data.studentProfileId);
  if (!profile) return { error: "notFound" };

  const result = await revokeFamilyLink(prisma, {
    by: "branch",
    linkId: parsed.data.linkId,
    actorUserId: ctx.user.id,
    centerId: ctx.center.id,
    studentUserId: profile.userId,
    reason: parsed.data.reason,
  });
  if (!result.ok) return { error: result.error };
  revalidateStudentDetail(parsed.data.locale, profile.id);
  return { status: "revoked" };
}
