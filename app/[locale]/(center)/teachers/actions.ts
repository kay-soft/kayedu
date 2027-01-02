"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import { PICK_BRANCH, isPickBranch, requireBranchScope, type PickBranch } from "@/lib/auth/branch-scope";
import {
  ctxCan,
  getTenantContext,
  getTenantContextForBranch,
  type TenantContext,
} from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { resolveSubject } from "@/lib/center-catalog-choice";
import { withAccessNotices } from "@/lib/db/access-notices";
import { writeAuditLog } from "@/lib/db/audit";
import { prisma } from "@/lib/db/client";
import { WRITE_TRANSACTION_OPTIONS } from "@/lib/db/session-lifecycle";
import { scopedWhere } from "@/lib/db/tenant-scope";
import {
  deletePersonIfOrphaned,
  describeMatch,
  resolveContact,
} from "@/lib/db/identity";
import { switchBringRightByStaff } from "@/lib/db/private-right";
import { createTeacherMembership } from "@/lib/db/teacher-membership";
import { scoped, scopedIgnoringVisibilityWindow, type ScopedDb } from "@/lib/db/scoped";
import { teacherDeleteBlockers } from "@/lib/db/students";
import { teacherIsHeld } from "@/lib/validation/student-leaving";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { redirect } from "@/lib/i18n/navigation";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { openToTeacherRequests } from "@/lib/teacher-requests";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  blockCreateSchema,
  blockRemoveSchema,
  membershipActionSchema,
  membershipActiveSchema,
  teacherCreateSchema,
  teacherUpdateSchema,
  type PeopleActionState,
  type PhoneLookupResult,
} from "@/lib/validation/people";
import {
  boundSearchArgs,
  branchPhoneLookupArgs,
  parseActionArgs,
  searchArgs,
} from "@/lib/validation/action-args";
import { staffBringSchema, type BringStudentsState } from "@/lib/validation/private-students";
import { localDisplayName } from "@/lib/person-name";

/**
 * Teachers (M3, revised). Every action follows docs/02 §7: getTenantContext()
 * → permission check → zod → scoped write → audit if sensitive → revalidate.
 *
 * A teacher is a **Membership**, not a user (CLAUDE.md rule 4). Adding one who
 * already exists on the platform links a membership to that person; it never
 * creates a second identity (spec §5), and the match is always shown to staff
 * before it is acted on.
 *
 * Name and contact details (firstName/lastName/email/phone/altPhone) are
 * **this center's own local record** for the person (docs/01-data-model.md
 * §6) — seeded from the global `User` at creation, then always editable here,
 * independently of any other center, with no lock of any kind.
 */

const FORBIDDEN: PeopleActionState = { error: "forbidden" };
const NOT_FOUND: PeopleActionState = { error: "notFound" };

type Scope = { ctx: TenantContext; db: ScopedDb };

/**
 * The active branch — or, for Add teacher (F1), the branch the form names.
 * A named branch is never trusted: the actor's context is re-resolved there
 * (`getTenantContextForBranch`, the same relation resolution) and
 * `teacher.manage` is checked at that branch; every write is then scoped to it.
 */
async function teacherScope(branchId?: string | null): Promise<Scope | PickBranch | null> {
  const active = await getTenantContext("center");
  if (requireBranchScope(active)) return PICK_BRANCH;
  const ctx =
    branchId && branchId !== active.center.id ? await getTenantContextForBranch(branchId, "center") : active;
  if (!ctx || !ctxCan(ctx, "teacher.manage")) return null;
  return { ctx, db: scoped(ctx) };
}

function revalidateTeacherList(locale: string): void {
  revalidatePath(`/${locale}${ROUTES.centerTeachers}`);
}

function revalidateTeacherDetail(locale: string, teacherId: string): void {
  revalidatePath(`/${locale}${ROUTES.centerTeacher(teacherId)}`);
}

// ── Live type-ahead (M18, docs/04 §11.8) ────────────────────────────────────

export async function searchTeachersTypeAheadAction(
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const scope = await teacherScope();
  if (isPickBranch(scope)) return [];
  if (!scope) return [];
  const args = parseActionArgs(searchArgs, [query]);
  if (!args) return [];
  const [trimmed] = args;
  if (trimmed.length < 2) return [];

  const rows = await scope.db.teachers.search({
    query: trimmed,
    take: 8,
  });

  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.phone ? formatPhone(row.phone) : (row.email ?? undefined),
    href: ROUTES.centerTeacher(row.id),
  }));
}

/**
 * Candidates for a teacher's block-list (a student not already blocked from
 * them). Bound to `teacherMembershipId` via `.bind(null, teacher.id)` where
 * it's passed to `TypeAheadSearch` — the component's own `search` prop only
 * ever supplies the typed query. Selecting a result re-navigates to this
 * same detail page with `?q=<exact student code>`, which reuses the page's
 * own existing candidate-rendering (`BlockList`) unchanged — a self-
 * referencing link is simpler than teaching this screen a second render path.
 */
export async function searchBlockCandidatesAction(
  teacherMembershipId: string,
  query: string,
): Promise<TypeAheadResult[]> {
  const locale = await getLocale();
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return [];
  if (!ctxCan(ctx, "student.block")) return [];
  const args = parseActionArgs(boundSearchArgs, [teacherMembershipId, query]);
  if (!args) return [];
  const [membershipId, trimmed] = args;
  if (trimmed.length < 2) return [];

  const db = scoped(ctx);
  const teacher = await db.teachers.findById(membershipId);
  if (!teacher) return [];

  const blocks = await db.studentBlocks.list({ scope: "TEACHER", refId: teacher.userId });
  const blockedUserIds = blocks.map((block) => block.blockedUserId);

  const rows = await db.students.search({
    query: trimmed,
    where: {
      active: true,
      ...(blockedUserIds.length > 0 ? { NOT: { userId: { in: blockedUserIds } } } : {}),
    },
    take: 8,
  });

  return rows.map((row) => ({
    id: row.id,
    primary: localDisplayName(row, row.user, locale),
    secondary: row.studentCode,
    href: `${ROUTES.centerTeacher(teacherMembershipId)}?q=${encodeURIComponent(row.studentCode)}`,
  }));
}

// ── Receptionist phone lookup (M18, spec §5.1) ──────────────────────────────
// Same shape as the students screen's own (`students/actions.ts`) — the
// existing duplicate-match workflow, reachable from a phone alone.

export async function lookupPersonByPhoneAction(
  phone: string,
  branchId?: string,
): Promise<PhoneLookupResult> {
  const args = parseActionArgs(branchPhoneLookupArgs, [phone, branchId]);
  if (!args) return { status: "notFound" };
  const scope = await teacherScope(args[1]);
  if (!scope || isPickBranch(scope)) return { status: "notFound" };

  const normalized = normalizePhone(args[0]);
  if (!normalized) return { status: "notFound" };

  const resolution = await resolveContact(
    { centerId: scope.ctx.center.id, actorUserId: scope.ctx.user.id, adding: "teacher" },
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

export async function createTeacherAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const active = await teacherScope();
  if (isPickBranch(active)) return active;
  if (!active) return FORBIDDEN;

  const parsed = teacherCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, firstName, lastName, firstNameAr, lastNameAr, email, phone, altPhone, linkUserId, branchId, isTrustedTeacher, defaultSubjectId } =
    parsed.data;

  // F1: the teacher lands at the branch the form names — only where the
  // actor holds `teacher.manage` there.
  const scope = branchId && branchId !== active.ctx.center.id ? await teacherScope(branchId) : active;
  if (isPickBranch(scope)) return scope;
  if (!scope) return { fieldErrors: { branchId: "branchNotAllowed" } };
  // BUG3 (note 16): one the target branch offers.
  const subject = await resolveSubject(scope.db, defaultSubjectId);
  if (!subject.ok) return { fieldErrors: { defaultSubjectId: "subjectNotOffered" } };

  // R6: the one teacher-creation path (lib/db/teacher-membership.ts) — also
  // what the class dialog's "New teacher" runs, inside its own transaction.
  // Nothing matched → a new person + this centre's membership; a match is
  // returned for confirmation and only linked once `linkUserId` confirms it,
  // never a silent merge (spec §5); audited in the same transaction.
  const result = await createTeacherMembership(
    prisma,
    scope.ctx.center.id,
    { firstName, lastName, firstNameAr, lastNameAr, email, phone, altPhone, locale },
    {
      actorUserId: scope.ctx.user.id,
      linkUserId,
      via: "teacher.add",
      refusePrivileged: false,
      isTrustedTeacher,
      defaultSubjectId: subject.id,
    },
  );

  if (!result.ok) {
    if (result.error === "matchFound" && result.match) {
      return { status: "matchFound", match: result.match };
    }
    return { error: result.error };
  }

  revalidateTeacherList(locale);
  return {
    status: "created",
    ...(scope.ctx.center.id !== active.ctx.center.id ? { branchName: branchName(scope.ctx.center, locale) } : {}),
  };
}

// ── Edit ───────────────────────────────────────────────────────────────────

export async function updateTeacherAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await teacherScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = teacherUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const {
    locale,
    membershipId,
    firstName,
    lastName,
    firstNameAr,
    lastNameAr,
    email,
    phone,
    altPhone,
    isTrustedTeacher,
    defaultSubjectId,
  } = parsed.data;

  const teacher = await scope.db.teachers.findById(membershipId);
  if (!teacher) return NOT_FOUND;
  const subject = await resolveSubject(scope.db, defaultSubjectId, teacher.defaultSubjectId);
  if (!subject.ok) return { fieldErrors: { defaultSubjectId: "subjectNotOffered" } };

  // This center's own record — name included — is always editable, with no
  // lock of any kind (docs/01 §6).
  await scope.db.teachers.update(teacher.id, {
    firstName,
    lastName,
    firstNameAr,
    lastNameAr,
    email,
    phone,
    altPhone,
    // BUG3 (note 16): this branch's own; the teacher's account is never written.
    ...(formData.has("defaultSubjectId") ? { defaultSubjectId: subject.id } : {}),
    // AA2 (T52): while the branch takes requests from any teacher the switch is
    // read-only, so nothing posted changes the stored choice.
    ...(openToTeacherRequests(scope.ctx.settings) ? {} : { isTrustedTeacher }),
  });

  revalidateTeacherDetail(locale, teacher.id);
  revalidateTeacherList(locale);
  return { status: "saved" };
}

export async function setTeacherActiveAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const scope = await teacherScope();
  if (isPickBranch(scope)) return scope;
  if (!scope) return FORBIDDEN;

  const parsed = membershipActiveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { membershipId, active, locale } = parsed.data;
  const teacher = await scope.db.teachers.findById(membershipId);
  if (!teacher) return NOT_FOUND;
  if (teacher.active === active) return { status: "saved" };

  // Y2 (D-Y02): the teacher hears about it — an ACCESS_CHANGED notice with
  // the change and its audit row, wherever what they reach changed.
  const centerId = scope.ctx.center.id;
  await prisma.$transaction((tx) =>
    withAccessNotices(tx, teacher.userId, async () => {
      await tx.membership.updateMany({
        where: scopedWhere(centerId, { id: teacher.id, role: "TEACHER" as const }),
        data: {
          active,
          ...(active && !teacher.joinedAt ? { joinedAt: new Date() } : {}),
        },
      });
      await writeAuditLog(
        {
          centerId,
          actorUserId: scope.ctx.user.id,
          action: active ? "membership.activate" : "membership.deactivate",
          entityType: "Membership",
          entityId: teacher.id,
          before: { active: teacher.active },
          after: { active },
        },
        tx,
      );
    }),
    WRITE_TRANSACTION_OPTIONS,
  );

  // Active/inactive shows on the list row and the detail header only.
  revalidateTeacherList(locale);
  revalidateTeacherDetail(locale, teacher.id);
  return { status: "saved" };
}

/**
 * ADD6 (D-ADD6-2) — let this teacher bring private students to the branch, or
 * stop, without a request (`teacher.manage`). On needs an active teacher with
 * premium now; a request that waits is answered with it. The students already
 * here are not touched either way.
 */
export async function setBringRightAction(_state: BringStudentsState, formData: FormData): Promise<BringStudentsState> {
  const scope = await teacherScope();
  if (isPickBranch(scope)) return { error: "pickBranch" };
  if (!scope) return { error: "forbidden" };
  const parsed = staffBringSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const { locale, membershipId, on } = parsed.data;
  const result = await switchBringRightByStaff(prisma, {
    centerId: scope.ctx.center.id,
    membershipId,
    on,
    actorUserId: scope.ctx.user.id,
  });
  if (!result.ok) return { error: result.error };
  revalidateTeacherDetail(locale, membershipId);
  revalidatePath(`/${locale}${ROUTES.centerApprovals}`);
  return { status: on ? "switchedOn" : "switchedOff" };
}

// ── Delete ─────────────────────────────────────────────────────────────────

export async function deleteTeacherAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  // Delete is a Manager/Owner action, never a receptionist's (spec §3).
  if (!ctxCan(ctx, "teacher.delete")) return FORBIDDEN;
  const db = scoped(ctx);

  const parsed = membershipActionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const { membershipId, locale } = parsed.data;
  const teacher = await db.teachers.findById(membershipId);
  if (!teacher) return NOT_FOUND;

  // A teacher who already carries classes or sessions is deactivated, not
  // deleted — the schedule and its money history must keep resolving.
  // The whole history counts, not just the visibility window (SEC-62 "integrity").
  if (teacherIsHeld(await teacherDeleteBlockers(scopedIgnoringVisibilityWindow(ctx, "integrity"), teacher.userId))) {
    // Their page says what holds them now, and offers Deactivate (UP2).
    revalidateTeacherDetail(locale, teacher.id);
    return { error: "teacherInUse" };
  }

  // Y2 (D-Y02): a teacher who loses the branch this way is told too (a
  // person deleted below takes the notice with them).
  await prisma.$transaction((tx) =>
    withAccessNotices(tx, teacher.userId, () =>
      tx.membership.deleteMany({ where: scopedWhere(ctx.center.id, { id: teacher.id, role: "TEACHER" as const }) }),
    ),
    WRITE_TRANSACTION_OPTIONS,
  );
  // Their block-list here goes with the relationship.
  const blocks = await db.studentBlocks.list({
    scope: "TEACHER",
    refId: teacher.userId,
  });
  for (const block of blocks) await db.studentBlocks.remove(block.id);

  const personDeleted = await deletePersonIfOrphaned(teacher.userId);

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "membership.delete",
    entityType: "Membership",
    entityId: teacher.id,
    before: {
      role: "TEACHER",
      userId: teacher.userId,
    },
    after: { personDeleted, blocksRemoved: blocks.length },
  });

  revalidateTeacherList(locale);
  // Same fix as deleteStudentAction (M18, docs/00 §7.1): the delete control
  // lives on /teachers/[id] itself, so without a redirect the implicit
  // post-action refresh re-fetches the deleted row and 404s.
  redirect({ href: ROUTES.centerTeachers, locale });
  return { status: "deleted" };
}

// ── Block-list (block a student from this teacher) ─────────────────────────

export async function blockStudentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.block")) return FORBIDDEN;
  const db = scoped(ctx);

  const parsed = blockCreateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, teacherUserId, studentProfileId, reason } = parsed.data;

  // Both sides are re-resolved inside this center: a teacher or a student from
  // another center simply does not exist here.
  const teacher = await db.teachers.findByUserId(teacherUserId);
  if (!teacher) return NOT_FOUND;

  const student = await db.students.findById(studentProfileId);
  if (!student) return NOT_FOUND;

  if (
    await db.studentBlocks.isBlocked("TEACHER", teacherUserId, student.userId)
  ) {
    return { error: "alreadyBlocked" };
  }

  const block = await db.studentBlocks.create({
    scope: "TEACHER",
    refId: teacherUserId,
    blockedUserId: student.userId,
    reason,
  });

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "student.block",
    entityType: "StudentBlock",
    entityId: block.id,
    after: {
      scope: "TEACHER",
      teacherUserId,
      studentProfileId: student.id,
    },
  });

  revalidateTeacherDetail(locale, teacher.id);
  return { status: "created" };
}

export async function unblockStudentAction(
  _state: PeopleActionState,
  formData: FormData,
): Promise<PeopleActionState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return PICK_BRANCH;
  if (!ctxCan(ctx, "student.block")) return FORBIDDEN;
  const db = scoped(ctx);

  const parsed = blockRemoveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return NOT_FOUND;

  const block = await db.studentBlocks.findById(parsed.data.blockId);
  // SEC-09: this screen manages teachers' block-lists only. A CLASS-scope
  // block (placed from a class roster under `class.manage`) is removed there,
  // never through `student.block`.
  if (!block || block.scope !== "TEACHER") return NOT_FOUND;

  await db.studentBlocks.remove(block.id);

  await writeAuditLog({
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    action: "student.unblock",
    entityType: "StudentBlock",
    entityId: block.id,
    before: {
      scope: block.scope,
      refId: block.refId,
      blockedUserId: block.blockedUserId,
    },
  });

  const teacher = await db.teachers.findByUserId(block.refId);
  if (teacher) revalidateTeacherDetail(parsed.data.locale, teacher.id);
  return { status: "deleted" };
}
