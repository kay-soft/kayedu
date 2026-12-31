import type { EnrollmentStatus, Prisma, PrismaClient, WorkspaceInvitationStatus } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` runs this module
// directly, outside the Next.js runtime (the lib/db/workspaces.ts reasoning).
// The client is injected.
import { phoneVerificationOn } from "../auth/phone-verification.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { normalizePhone } from "../phone.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { writeAuditRow } from "./audit-row.ts";
import { createPlaceholderPerson } from "./identity.ts";
import { queueNotificationEmails } from "../notify/email.ts";
import { workspaceTeacherNames } from "./notifications.ts";
import { claimClassSeat } from "./reservations.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { lockPhone } from "./phone-release.ts";
import { changeStudentPhone, type PhoneChangeChoice } from "./student-phone.ts";
import { claimStudentCode } from "./students.ts";
import { linkParentsOfProfile } from "./family-auto-link.ts";
import { issueBranchCode, type FamilyRefusal, type IssuedCode } from "./parents.ts";
import { moveFamily, removeEmptiedPerson } from "./record-move.ts";
import { scopedWhere } from "./tenant-scope.ts";
import {
  LIVE_WORKSPACE,
  authorizeWrite,
  ownedWorkspaceWhere,
  resolveWorkspaceAccess,
  workspaceCan,
  type WorkspaceAccess,
  type WorkspaceAuthError,
} from "./workspaces.ts";

/**
 * PERSONAL-workspace students and invitations (W8b, D-W22, D-W27, D-W39;
 * docs/02-architecture.md §18). A workspace student is a `StudentProfile` at
 * the workspace centre, created the way a centre adds one — a local record
 * (rule 4) with its own code — behind a **placeholder** `User` that never
 * holds a global contact (`createPlaceholderPerson`, D-W39 item 2).
 *
 * **An add matches nobody (BUG8, D-BUG8-1).** Whoever holds the number is asked
 * "Is this you?" the next time they open KayEdu, and decides
 * (`lib/db/phone-questions.ts`, the rules every branch follows); a parent's
 * number links the parent to this workspace alone
 * (`lib/db/family-auto-link.ts`). Nothing is looked up here, so the teacher's
 * answer cannot differ (D-W27), and their reads say only "Linked" or "Not
 * linked" — never the account's name, email or id.
 *
 * **Invitations are what linked a student before that.** One already sent can
 * still be accepted or declined, and is withdrawn when the record gets another
 * number or another holder. No screen sends a new one
 * (`inviteWorkspaceStudentAgain`). **Accepting** moves the profile from its placeholder to the account and
 * removes the placeholder when it holds nothing else, in one transaction
 * (D-W39 item 7). This replaces "the claim merge path" (since Z13 a sign-up
 * links itself to a branch's person by phone or email, `lib/db/account-link.ts`
 * — never a workspace's): here the account already exists, so the profile
 * moves to it instead.
 *
 * Authority is the workspace's own: `authorizeWrite` (owner, the
 * `workspace.students.manage` capability, premium now, not archived) on every
 * add, edit, invitation and enrolment write; cancelling an invitation reduces
 * access, so it needs ownership only (the D-W37 precedent).
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

const STUDENTS = "workspace.students.manage" as const;
const PENDING: WorkspaceInvitationStatus = "PENDING";
const ACTIVE_ENROLLMENT: EnrollmentStatus = "ACTIVE";
const LIVE_ENROLLMENT_STATUSES: EnrollmentStatus[] = ["ACTIVE", "BLOCKED"];

/** D-W39 item 6: "Invite again" at most once per profile in this window (the add counted as the first invitation). */
export const INVITE_AGAIN_WINDOW_MS = 24 * 60 * 60_000;

/** The audit actions this module writes — ids only (D-20). */
export const WORKSPACE_STUDENT_AUDIT = {
  add: "workspace.student.add",
  // AA9 (T49): the parent block edited from the student's card (ids only).
  parent: "workspace.student.parent",
  invite: "workspace.student.invite",
  cancel: "workspace.invitation.cancel",
  accept: "workspace.invitation.accept",
  decline: "workspace.invitation.decline",
} as const;

/** A name part's length, trimmed (the people forms' own limit). */
export const WORKSPACE_STUDENT_NAME_MAX = 60;

// ── Matching and inviting ───────────────────────────────────────────────────

/**
 * Match, invite and notify — **one statement, run on every "Invite again",
 * match or not** (D-W27, D-W39 item 3; an add runs it no more, D-BUG8-1). The account a phone
 * addresses is `User.phone` equal to the stored E.164 form, with a login
 * (`"authId" IS NOT NULL`); the workspace's own teacher and an account
 * already holding a profile in this workspace count as no match. GO2 (D-GO2):
 * while phone verification is on, so does an account that has not confirmed
 * the phone; and a number KayEdu released counts only when it was written on
 * this profile after the release (`lib/db/phone-release.ts`). On a match
 * the statement inserts the PENDING invitation and its `WORKSPACE_INVITATION`
 * notice (ids only; the database's payload CHECK applies, and the dedupe key
 * is `dedupeKeys.workspaceInvitation`); otherwise it inserts nothing. Because
 * the same single round trip runs either way, the answer's timing does not
 * depend on whether an account exists. The email hook (`EMAIL_ENABLED`, off)
 * is told of a written notice exactly as `notify` tells it.
 */
async function inviteIfMatched(tx: Tx, access: WorkspaceAccess, studentProfileId: string, phone: string | null) {
  const dedupePrefix = dedupeKeys.workspaceInvitation("");
  const anyPhone = !phoneVerificationOn();
  const rows = await tx.$queryRaw<{ invitationId: string; targetUserId: string }[]>`
    WITH target AS (
      SELECT u."id" FROM "User" u
      WHERE u."phone" = ${phone} AND u."authId" IS NOT NULL AND u."id" <> ${access.ownerUserId}
        AND NOT EXISTS (SELECT 1 FROM "StudentProfile" p WHERE p."centerId" = ${access.centerId} AND p."userId" = u."id")
        AND (${anyPhone}::boolean OR u."phoneConfirmedAt" IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM "PhoneRelease" r JOIN "StudentProfile" own ON own."id" = ${studentProfileId} AND own."centerId" = ${access.centerId}
          WHERE r."phone" = u."phone" AND (own."phoneWrittenAt" IS NULL OR own."phoneWrittenAt" <= r."releasedAt")
        )
      LIMIT 1
    ), invitation AS (
      INSERT INTO "WorkspaceInvitation" ("id", "centerId", "studentProfileId", "targetUserId", "status")
      SELECT gen_random_uuid()::text, ${access.centerId}, ${studentProfileId}, target."id", 'PENDING'::"WorkspaceInvitationStatus"
      FROM target
      RETURNING "id", "targetUserId"
    ), notice AS (
      INSERT INTO "Notification" ("id", "userId", "kind", "centerId", "payload", "dedupeKey")
      SELECT gen_random_uuid()::text, invitation."targetUserId", 'WORKSPACE_INVITATION'::"NotificationKind", ${access.centerId},
             jsonb_build_object('invitationId', invitation."id"), ${dedupePrefix} || invitation."id"
      FROM invitation
      ON CONFLICT ("userId", "dedupeKey") DO NOTHING
      RETURNING "id"
    )
    SELECT invitation."id" AS "invitationId", invitation."targetUserId" AS "targetUserId" FROM invitation`;
  queueNotificationEmails(rows.map((row) => ({ userId: row.targetUserId, kind: "WORKSPACE_INVITATION" })));
}

/** Re-runs the write gate on the transaction, so a change since the pre-check cannot slip through. */
async function regate(tx: Tx, actorUserId: string, workspaceId: string, now: Date) {
  return authorizeWrite(tx, actorUserId, workspaceId, STUDENTS, now);
}

// ── Adding ──────────────────────────────────────────────────────────────────

export type WorkspaceStudentInput = {
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair — required by the form; optional to a gate or the seed. */
  firstNameAr?: string | null;
  lastNameAr?: string | null;
  /** As typed; normalised through lib/phone.ts. */
  phone: string;
  gradeId: string | null;
  /** AA4 — optional, like the grade. */
  educationSystemId?: string | null;
  /** AA9 (T49): the optional parent block — names as typed, phones normalised through lib/phone.ts. */
  parent?: WorkspaceParentInput;
};

/** AA9 (T49, D-AA9): a workspace student's parent — the branch record's six fields. */
export type WorkspaceParentInput = {
  parentFirstName: string | null;
  parentLastName: string | null;
  parentFirstNameAr: string | null;
  parentLastNameAr: string | null;
  parentPhone: string | null;
  parentAltPhone: string | null;
};

const namePart = (value: string | null | undefined) => value?.trim().slice(0, WORKSPACE_STUDENT_NAME_MAX) || null;

function parentData(parent: WorkspaceParentInput | undefined) {
  return {
    parentFirstName: namePart(parent?.parentFirstName),
    parentLastName: namePart(parent?.parentLastName),
    parentFirstNameAr: namePart(parent?.parentFirstNameAr),
    parentLastNameAr: namePart(parent?.parentLastNameAr),
    parentPhone: normalizePhone(parent?.parentPhone),
    parentAltPhone: normalizePhone(parent?.parentAltPhone),
  };
}

type StudentFieldError = "rateLimited" | "invalidPhone" | "duplicatePhone" | "gradeNotFound" | "educationSystemNotFound" | "nameRequired";

export type AddWorkspaceStudentResult =
  | { ok: true; studentProfileId: string }
  | { ok: false; error: WorkspaceAuthError | StudentFieldError };

type AddOptions = { now?: Date; source?: "typed" | "copied" };

type Study = { gradeId: string | null; educationSystemId: string | null };

/** A grade or an education system is an active one, or the one already on the record. */
async function studyRefusal(db: Db, chosen: Study, kept?: Study): Promise<"gradeNotFound" | "educationSystemNotFound" | null> {
  if (chosen.gradeId && chosen.gradeId !== kept?.gradeId) {
    const grade = await db.catalogGrade.findUnique({ where: { id: chosen.gradeId }, select: { active: true } });
    if (!grade?.active) return "gradeNotFound";
  }
  if (chosen.educationSystemId && chosen.educationSystemId !== kept?.educationSystemId) {
    const system = await db.catalogEducationSystem.findUnique({ where: { id: chosen.educationSystemId }, select: { active: true } });
    if (!system?.active) return "educationSystemNotFound";
  }
  return null;
}

/**
 * Adds a student to a workspace (D-W39 item 1). Nobody is looked up, invited
 * or told: whoever holds the number is asked when they open KayEdu (D-BUG8-1).
 */
export async function addWorkspaceStudent(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  input: WorkspaceStudentInput,
  options: AddOptions = {},
): Promise<AddWorkspaceStudentResult> {
  const now = options.now ?? new Date();
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  // Counted before anything is looked up, valid or not (D-W39 item 13).
  if (!(await checkRateLimits([{ name: "workspaceStudentAddPerUser", key: actorUserId }]))) {
    return { ok: false, error: "rateLimited" };
  }
  const [firstName, lastName] = [namePart(input.firstName), namePart(input.lastName)];
  if (!firstName || !lastName) return { ok: false, error: "nameRequired" };
  // Z12 (D-Z12): the Arabic name, required by the form (a gate may omit it).
  const [firstNameAr, lastNameAr] = [namePart(input.firstNameAr), namePart(input.lastNameAr)];
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "invalidPhone" };
  const educationSystemId = input.educationSystemId ?? null;
  const badStudy = await studyRefusal(db, { gradeId: input.gradeId, educationSystemId });
  if (badStudy) return { ok: false, error: badStudy };

  return db.$transaction(async (tx): Promise<AddWorkspaceStudentResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    const access = again.access;
    // The duplicate rule, inside this workspace only: the same phone on one of
    // its own profiles. Nothing outside the workspace is read for it. One add
    // at a time per number (D-BUG3-13): the form pressed twice at once finds
    // the first one's student here, like the form sent again later.
    await lockPhone(tx, phone);
    const duplicate = await tx.studentProfile.count({ where: scopedWhere(access.centerId, { phone }) });
    if (duplicate > 0) return { ok: false, error: "duplicatePhone" };

    const placeholder = await createPlaceholderPerson({ firstName, lastName, firstNameAr, lastNameAr, locale: "ar" }, tx);
    const studentCode = await claimStudentCode(tx, access.centerId);
    const profile = await tx.studentProfile.create({
      data: {
        userId: placeholder.id,
        centerId: access.centerId,
        studentCode,
        gradeId: input.gradeId,
        educationSystemId,
        firstName,
        lastName,
        firstNameAr,
        lastNameAr,
        phone,
        // AA9 (T49): the parent block, stored like a branch's record.
        ...parentData(input.parent),
        // A teacher-typed record is complete at creation, like a desk-registered one (M18).
        profileCompletedAt: now,
      },
      select: { id: true },
    });
    await writeAuditRow(tx, {
      centerId: access.centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.add,
      entityType: "StudentProfile",
      entityId: profile.id,
      after: { gradeId: input.gradeId, source: options.source ?? "typed" },
    });
    // AA9 (T8, T49): a parent phone here links the account that holds it.
    await linkParentsOfProfile(tx, { centerId: access.centerId, studentProfileId: profile.id, actorUserId });
    return { ok: true, studentProfileId: profile.id };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type WorkspaceStudentEdit = WorkspaceStudentInput & {
  parent: WorkspaceParentInput;
  /** The answer to "Whose is the new number?", once it was asked. */
  phoneChange?: PhoneChangeChoice | null;
};

export type UpdateWorkspaceStudentResult =
  | { ok: true }
  | { ok: false; error: WorkspaceAuthError | StudentFieldError | "askWhose" | "recordChanged" }
  | { ok: false; error: "tooManyPhoneChanges"; minutes: number };

/**
 * Edit on the student's own page (BUG8, note 37): the workspace's record —
 * names, phone, grade, education system and the parent — in one save, under
 * the gate of an add. A changed phone follows a branch's rule
 * (`changeStudentPhone`, D-GO3-5): *Same student* or *Wrong person* once
 * somebody has said "That's me" or "My child", at most `perHour` times an hour
 * for one student. It also counts as an add, because a number typed here asks
 * whoever holds it just the same. Refused, nothing of the form is saved.
 * Audited: `student.phone.change`, and `workspace.student.parent` when the
 * parent changed; never a value.
 */
export async function updateWorkspaceStudent(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  studentProfileId: string,
  input: WorkspaceStudentEdit,
  /** `perHour`: the value in force of `studentPhoneChangePerStudent` (lib/limits.ts). */
  options: { perHour: number; now?: Date },
): Promise<UpdateWorkspaceStudentResult> {
  const now = options.now ?? new Date();
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  const [firstName, lastName] = [namePart(input.firstName), namePart(input.lastName)];
  if (!firstName || !lastName) return { ok: false, error: "nameRequired" };
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "invalidPhone" };
  const study = { gradeId: input.gradeId, educationSystemId: input.educationSystemId ?? null };
  const parent = parentData(input.parent);

  const kept = await db.studentProfile.findFirst({
    where: scopedWhere(gate.access.centerId, { id: studentProfileId }),
    select: { phone: true, gradeId: true, educationSystemId: true },
  });
  if (!kept) return { ok: false, error: "notFound" };
  if (phone !== (normalizePhone(kept.phone) ?? kept.phone) && !(await checkRateLimits([{ name: "workspaceStudentAddPerUser", key: actorUserId }]))) {
    return { ok: false, error: "rateLimited" };
  }
  const badStudy = await studyRefusal(db, study, kept);
  if (badStudy) return { ok: false, error: badStudy };

  return db.$transaction(async (tx): Promise<UpdateWorkspaceStudentResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    const centerId = again.access.centerId;
    // One student per number inside the workspace, as at an add.
    await lockPhone(tx, phone);
    const duplicate = await tx.studentProfile.count({ where: scopedWhere(centerId, { phone, id: { not: studentProfileId } }) });
    if (duplicate > 0) return { ok: false, error: "duplicatePhone" };
    // The phone first, by its own rule: refused or still to be asked about, nothing is saved.
    const changed = await changeStudentPhone(
      tx,
      { centerId, studentProfileId, phone, choice: input.phoneChange ?? null, actorUserId, perHour: options.perHour },
      now,
    );
    // A workspace has no teacher's private students (ADD6): the database refuses one.
    if (!changed.ok) return changed.error === "privateStudent" ? { ok: false, error: "notFound" } : changed;
    await tx.studentProfile.updateMany({
      where: scopedWhere(centerId, { id: studentProfileId }),
      data: { firstName, lastName, firstNameAr: namePart(input.firstNameAr), lastNameAr: namePart(input.lastNameAr), ...study },
    });
    await writeParent(tx, { centerId, studentProfileId, actorUserId, parent });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type WorkspaceParentResult = { ok: true } | { ok: false; error: WorkspaceAuthError | "notFound" };

/**
 * The parent block of one record, on the caller's transaction: written and
 * audited when it changed, and then the parent's number does what it does
 * everywhere (`linkParentsOfProfile` — also with none left, so a number taken
 * off closes what it opened here, D-GO3B-6). False when the record is not this
 * workspace's.
 */
async function writeParent(
  tx: Tx,
  { centerId, studentProfileId, actorUserId, parent }: { centerId: string; studentProfileId: string; actorUserId: string; parent: ReturnType<typeof parentData> },
): Promise<boolean> {
  const before = await tx.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { parentFirstName: true, parentLastName: true, parentFirstNameAr: true, parentLastNameAr: true, parentPhone: true, parentAltPhone: true },
  });
  if (!before) return false;
  if ((Object.keys(parent) as (keyof typeof parent)[]).some((field) => parent[field] !== before[field])) {
    await tx.studentProfile.updateMany({ where: scopedWhere(centerId, { id: studentProfileId }), data: parent });
    // Which fields are set, never a value. The keys are not the contact fields' own names:
    // those are forbidden audit keys (D-20), and writeAuditRow refuses the whole row on the key alone.
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.parent,
      entityType: "StudentProfile",
      entityId: studentProfileId,
      after: { parentNameSet: Boolean(parent.parentFirstName), parentPhoneSet: Boolean(parent.parentPhone), parentAltPhoneSet: Boolean(parent.parentAltPhone) },
    });
  }
  await linkParentsOfProfile(tx, { centerId, studentProfileId, actorUserId });
  return true;
}

/**
 * AA9 (T49, D-AA9): the parent block alone, under the write gate of an add.
 * Edit on the student's page saves it with everything else
 * (`updateWorkspaceStudent`); both write it through `writeParent`.
 */
export async function updateWorkspaceStudentParent(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  studentProfileId: string,
  parent: WorkspaceParentInput,
  now: Date = new Date(),
): Promise<WorkspaceParentResult> {
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  return db.$transaction(async (tx): Promise<WorkspaceParentResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    const written = await writeParent(tx, { centerId: again.access.centerId, studentProfileId, actorUserId, parent: parentData(parent) });
    return written ? { ok: true } : { ok: false, error: "notFound" };
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * AA9 (T49): a parent code for a workspace student — F3's CENTER_CODE, with
 * the workspace as `issuingCenterId` (`issueBranchCode`: one live code per
 * student and centre, audited `family.code.issue` at the workspace). The
 * teacher must be able to write to the workspace; the profile is looked up by
 * the workspace's `centerId`, so another tenant's id is not found.
 */
export async function issueWorkspaceParentCode(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  studentProfileId: string,
  now: Date = new Date(),
): Promise<IssuedCode | FamilyRefusal | { ok: false; error: WorkspaceAuthError }> {
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  return issueBranchCode(db, { centerId: gate.access.centerId, studentProfileId, actorUserId });
}

/**
 * "Add from my other workspaces" (D-W39 item 2): a fresh profile here with the
 * name, phone, grade and education system of one of the teacher's own profiles in another of
 * their workspaces. The source is re-resolved for this owner, so another
 * teacher's workspace or profile is not-found. No branch's students are read.
 */
export async function copyWorkspaceStudent(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  source: { workspaceId: string; studentProfileId: string },
  options: { now?: Date } = {},
): Promise<AddWorkspaceStudentResult> {
  if (source.workspaceId === workspaceId) return { ok: false, error: "notFound" };
  const from = await resolveWorkspaceAccess(db, actorUserId, source.workspaceId);
  if (!from) return { ok: false, error: "notFound" };
  const profile = await db.studentProfile.findFirst({
    where: scopedWhere(from.centerId, { id: source.studentProfileId }),
    select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, phone: true, gradeId: true, educationSystemId: true },
  });
  if (!profile?.phone || !profile.firstName || !profile.lastName) return { ok: false, error: "notFound" };
  return addWorkspaceStudent(
    db,
    actorUserId,
    workspaceId,
    { firstName: profile.firstName, lastName: profile.lastName, firstNameAr: profile.firstNameAr, lastNameAr: profile.lastNameAr, phone: profile.phone, gradeId: profile.gradeId, educationSystemId: profile.educationSystemId },
    { ...options, source: "copied" },
  );
}

// ── Invitations: the teacher's side ─────────────────────────────────────────

export type InviteAgainResult =
  | { ok: true }
  | { ok: false; error: WorkspaceAuthError | "rateLimited" | "inviteTooSoon" | "alreadyLinked" };

/**
 * "Invite again" (D-W39 item 6) — **no screen offers it since BUG8**: the
 * holder of the number is asked instead (D-BUG8-1). It is what sent the
 * invitations still waiting, and `check:workspaces` holds their rules through
 * it. On an unlinked profile, at most once per
 * `INVITE_AGAIN_WINDOW_MS` — measured from the profile's last add or invite
 * audit row, the only thing stored about an attempt with no match. Cancels any
 * older PENDING invitation, then matches again. One answer either way.
 */
export async function inviteWorkspaceStudentAgain(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  studentProfileId: string,
  now: Date = new Date(),
): Promise<InviteAgainResult> {
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  if (!(await checkRateLimits([{ name: "workspaceInvitePerUser", key: actorUserId }]))) {
    return { ok: false, error: "rateLimited" };
  }
  return db.$transaction(async (tx): Promise<InviteAgainResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    const access = again.access;
    const profile = await tx.studentProfile.findFirst({
      where: scopedWhere(access.centerId, { id: studentProfileId }),
      select: { id: true, phone: true, user: { select: { authId: true } } },
    });
    if (!profile) return { ok: false, error: "notFound" };
    if (profile.user.authId) return { ok: false, error: "alreadyLinked" };
    const last = await tx.auditLog.findFirst({
      where: {
        centerId: access.centerId,
        entityType: "StudentProfile",
        entityId: profile.id,
        action: { in: [WORKSPACE_STUDENT_AUDIT.add, WORKSPACE_STUDENT_AUDIT.invite] },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (last && now.getTime() - last.createdAt.getTime() < INVITE_AGAIN_WINDOW_MS) {
      return { ok: false, error: "inviteTooSoon" };
    }
    await tx.workspaceInvitation.updateMany({
      where: scopedWhere(access.centerId, { studentProfileId: profile.id, status: PENDING }),
      data: { status: "CANCELLED", respondedAt: now },
    });
    await writeAuditRow(tx, {
      centerId: access.centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.invite,
      entityType: "StudentProfile",
      entityId: profile.id,
    });
    await inviteIfMatched(tx, access, profile.id, profile.phone);
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type CancelInvitationResult = { ok: true } | { ok: false; error: "notFound" | "forbidden" };

/**
 * The teacher withdraws whatever invitation is pending for a profile (D-W39
 * item 7), answered identically whether or not one was pending, so it says
 * nothing about a match. Reducing access, so neither premium nor "not
 * archived" is required. No screen offers it since BUG8: another number on
 * the record withdraws the invitation.
 */
export async function cancelWorkspaceInvitation(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  studentProfileId: string,
  now: Date = new Date(),
): Promise<CancelInvitationResult> {
  return db.$transaction(async (tx): Promise<CancelInvitationResult> => {
    const access = await resolveWorkspaceAccess(tx, actorUserId, workspaceId);
    if (!access) return { ok: false, error: "notFound" };
    if (!workspaceCan({ workspace: access }, STUDENTS)) return { ok: false, error: "forbidden" };
    const profile = await tx.studentProfile.findFirst({
      where: scopedWhere(access.centerId, { id: studentProfileId }),
      select: { id: true },
    });
    if (!profile) return { ok: false, error: "notFound" };
    await tx.workspaceInvitation.updateMany({
      where: scopedWhere(access.centerId, { studentProfileId: profile.id, status: PENDING }),
      data: { status: "CANCELLED", respondedAt: now },
    });
    await writeAuditRow(tx, {
      centerId: access.centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.cancel,
      entityType: "StudentProfile",
      entityId: profile.id,
    });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Invitations: the student's side ─────────────────────────────────────────

/** A PENDING invitation to `userId` from a live workspace, for a profile still unlinked. */
function pendingForUser(userId: string): Prisma.WorkspaceInvitationWhereInput {
  return {
    targetUserId: userId,
    status: PENDING,
    center: LIVE_WORKSPACE,
    studentProfile: { user: { authId: null } },
  };
}

export type WorkspaceProfileMove = { moved: false } | { moved: true; placeholderRemoved: boolean };

/**
 * **The W8b move** (D-W39 item 7), on the caller's transaction — the one path
 * that attaches a workspace profile to an account, shared by accepting an
 * invitation and (W10, D-W43) redeeming a share code. The profile's `userId`
 * moves from its placeholder to the account **only if it still sits on that
 * placeholder** (a concurrent move finds nothing: `{ moved: false }`, and the
 * caller rolls back); its enrolments move with it and its local record is
 * untouched. Then any PENDING invitation to the account from this workspace
 * is cancelled (it now holds a profile here), and the placeholder is deleted
 * only when it holds nothing else.
 */
export async function moveWorkspaceProfileToAccount(
  tx: Tx,
  input: { centerId: string; studentProfileId: string; placeholderUserId: string; accountUserId: string; now: Date },
): Promise<WorkspaceProfileMove> {
  const moved = await tx.studentProfile.updateMany({
    where: scopedWhere(input.centerId, { id: input.studentProfileId, userId: input.placeholderUserId }),
    data: { userId: input.accountUserId },
  });
  if (moved.count !== 1) return { moved: false };
  await tx.workspaceInvitation.updateMany({
    where: scopedWhere(input.centerId, { targetUserId: input.accountUserId, status: PENDING }),
    data: { status: "CANCELLED", respondedAt: input.now },
  });
  // AA9 (T49, D-AA9-9): the parent follows the child — the placeholder's
  // family links and waiting parent codes move to the account, then the
  // profile's parent phone links its parent there too (T8).
  await moveFamily(
    tx,
    { centerId: input.centerId, studentProfileId: input.studentProfileId, fromUserId: input.placeholderUserId, toUserId: input.accountUserId },
    { all: true, actorUserId: input.accountUserId },
  );
  await linkParentsOfProfile(tx, {
    centerId: input.centerId,
    studentProfileId: input.studentProfileId,
    actorUserId: input.accountUserId,
    via: "workspaceMove",
  });
  const placeholderRemoved = await removeEmptiedPerson(tx, input.placeholderUserId);
  return { moved: true, placeholderRemoved };
}

export type AcceptInvitationResult =
  | { ok: true; studentProfileId: string; placeholderRemoved: boolean }
  | { ok: false; error: "notFound" | "alreadyInWorkspace" };

/**
 * Confirm (D-W39 item 7). In one transaction: the invitation claimed
 * conditionally (two taps or two tabs accept once), the profile moved from its
 * placeholder to the account, any other PENDING invitation to this account
 * from the workspace cancelled (it now has a profile there), and the
 * placeholder removed only when it holds nothing else. Refused when the
 * account already has a profile in the workspace. Audited, ids only.
 */
export async function acceptWorkspaceInvitation(
  db: PrismaClient,
  actorUserId: string,
  invitationId: string,
  now: Date = new Date(),
): Promise<AcceptInvitationResult> {
  return db.$transaction(async (tx): Promise<AcceptInvitationResult> => {
    const invitation = await tx.workspaceInvitation.findFirst({
      where: { id: invitationId, ...pendingForUser(actorUserId) },
      select: { id: true, centerId: true, studentProfileId: true },
    });
    if (!invitation) return { ok: false, error: "notFound" };
    const profile = await tx.studentProfile.findFirst({
      where: scopedWhere(invitation.centerId, { id: invitation.studentProfileId }),
      select: { id: true, userId: true },
    });
    if (!profile) return { ok: false, error: "notFound" };
    const already = await tx.studentProfile.count({ where: scopedWhere(invitation.centerId, { userId: actorUserId }) });
    if (already > 0) return { ok: false, error: "alreadyInWorkspace" };

    const claimed = await tx.workspaceInvitation.updateMany({
      where: { id: invitation.id, status: PENDING },
      data: { status: "ACCEPTED", respondedAt: now },
    });
    if (claimed.count !== 1) return { ok: false, error: "notFound" };
    const move = await moveWorkspaceProfileToAccount(tx, {
      centerId: invitation.centerId,
      studentProfileId: profile.id,
      placeholderUserId: profile.userId,
      accountUserId: actorUserId,
      now,
    });
    if (!move.moved) throw new Error("workspace profile moved concurrently");
    const placeholderRemoved = move.placeholderRemoved;

    await writeAuditRow(tx, {
      centerId: invitation.centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.accept,
      entityType: "WorkspaceInvitation",
      entityId: invitation.id,
      before: { status: PENDING },
      after: { status: "ACCEPTED", studentProfileId: profile.id, placeholderRemoved },
    });
    return { ok: true, studentProfileId: profile.id, placeholderRemoved };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type DeclineInvitationResult = { ok: true } | { ok: false; error: "notFound" };

/** Cancel on the hub card (D-W39 item 7): DECLINED, and the profile stays unlinked. Audited, ids only. */
export async function declineWorkspaceInvitation(
  db: PrismaClient,
  actorUserId: string,
  invitationId: string,
  now: Date = new Date(),
): Promise<DeclineInvitationResult> {
  return db.$transaction(async (tx): Promise<DeclineInvitationResult> => {
    const invitation = await tx.workspaceInvitation.findFirst({
      where: { id: invitationId, ...pendingForUser(actorUserId) },
      select: { id: true, centerId: true },
    });
    if (!invitation) return { ok: false, error: "notFound" };
    const declined = await tx.workspaceInvitation.updateMany({
      where: { id: invitation.id, status: PENDING },
      data: { status: "DECLINED", respondedAt: now },
    });
    if (declined.count !== 1) return { ok: false, error: "notFound" };
    await writeAuditRow(tx, {
      centerId: invitation.centerId,
      actorUserId,
      action: WORKSPACE_STUDENT_AUDIT.decline,
      entityType: "WorkspaceInvitation",
      entityId: invitation.id,
      before: { status: PENDING },
      after: { status: "DECLINED" },
    });
    return { ok: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type PendingWorkspaceInvitation = {
  id: string;
  workspaceName: string;
  teacherName: string | null;
  createdAt: Date;
};

/** The hub's invitation cards (D-W39 item 7): the workspace's name and its teacher's, nothing else. */
export async function pendingWorkspaceInvitations(
  db: Db,
  userId: string,
  /** Z12: the reader's page language (the teacher's name). */
  locale: string = "en",
  /**
   * BUG8: the records "Is this you?" is asking about already — one card for each
   * record. Asked only when an invitation waits, so nobody else pays for it.
   */
  askedAbout: () => Promise<readonly string[]> = async () => [],
): Promise<PendingWorkspaceInvitation[]> {
  const waiting = await db.workspaceInvitation.findMany({
    where: pendingForUser(userId),
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, centerId: true, studentProfileId: true, createdAt: true, center: { select: { name: true } } },
  });
  if (waiting.length === 0) return [];
  const asked = await askedAbout();
  const rows = waiting.filter((row) => !asked.includes(row.studentProfileId));
  const teachers = await workspaceTeacherNames(db, rows.map((row) => row.centerId), locale);
  return rows.map((row) => ({
    id: row.id,
    workspaceName: row.center.name,
    teacherName: teachers.get(row.centerId) ?? null,
    createdAt: row.createdAt,
  }));
}

/** The workspaces with a PENDING invitation to `userId` — the invitation notice's re-check. */
export async function pendingInvitationCenterIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.workspaceInvitation.findMany({
    where: pendingForUser(userId),
    distinct: ["centerId"],
    select: { centerId: true },
  });
  return rows.map((row) => row.centerId);
}

// ── Enrolment ───────────────────────────────────────────────────────────────

export type WorkspaceEnrollResult =
  | { ok: true }
  | { ok: false; error: WorkspaceAuthError | "classInactive" | "studentInactive" | "alreadyEnrolled" | "classFull" | "sessionFull" };

/**
 * The enrolment itself, on the caller's transaction — the one body the
 * teacher's Enrol (below) and a registration link's "Enroll in the class"
 * (AA10, `lib/db/workspace-join-links.ts`) share: the class active, the
 * profile active, no live enrolment yet, then the shared seat function
 * (`claimClassSeat`, the class row locked first) — so the seat limit holds
 * either way. A workspace's hidden room has capacity 0 (no limit), so a seat
 * refusal is only ever a full future session of bookings.
 */
export async function enrolProfileInClass(
  tx: Tx,
  centerId: string,
  classGroupId: string,
  studentProfileId: string,
): Promise<WorkspaceEnrollResult> {
  const [classGroup, profile] = await Promise.all([
    tx.classGroup.findFirst({ where: scopedWhere(centerId, { id: classGroupId }), select: { active: true } }),
    tx.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId }), select: { active: true } }),
  ]);
  if (!classGroup || !profile) return { ok: false, error: "notFound" };
  if (!classGroup.active) return { ok: false, error: "classInactive" };
  if (!profile.active) return { ok: false, error: "studentInactive" };
  const existing = await tx.enrollment.count({
    where: scopedWhere(centerId, { classGroupId, studentProfileId, status: { in: LIVE_ENROLLMENT_STATUSES } }),
  });
  if (existing > 0) return { ok: false, error: "alreadyEnrolled" };
  const seat = await claimClassSeat(tx, centerId, classGroupId, studentProfileId);
  if (!seat.ok) return { ok: false, error: seat.error === "notFound" ? "notFound" : seat.error };
  return { ok: true };
}

/**
 * Enrols one of the workspace's own profiles in one of its classes (D-W39
 * item 11) through the shared seat function (`claimClassSeat` — it reactivates
 * a removed row rather than insert a second one). No approval and no seat cap:
 * the hidden room's capacity 0 means no limit.
 */
export async function enrolWorkspaceStudent(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  classGroupId: string,
  studentProfileId: string,
  now: Date = new Date(),
): Promise<WorkspaceEnrollResult> {
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  return db.$transaction(async (tx): Promise<WorkspaceEnrollResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    return enrolProfileInClass(tx, again.access.centerId, classGroupId, studentProfileId);
  }, WRITE_TRANSACTION_OPTIONS);
}

export type WorkspaceRemoveEnrollmentResult = { ok: true } | { ok: false; error: WorkspaceAuthError };

/** Removes a student from a workspace class — the staff removal's own effect (REMOVED, `leftByStudentAt` untouched). */
export async function removeWorkspaceEnrollment(
  db: PrismaClient,
  actorUserId: string,
  workspaceId: string,
  enrollmentId: string,
  now: Date = new Date(),
): Promise<WorkspaceRemoveEnrollmentResult> {
  const gate = await authorizeWrite(db, actorUserId, workspaceId, STUDENTS, now);
  if (!gate.ok) return gate;
  return db.$transaction(async (tx): Promise<WorkspaceRemoveEnrollmentResult> => {
    const again = await regate(tx, actorUserId, workspaceId, now);
    if (!again.ok) return again;
    const removed = await tx.enrollment.updateMany({
      where: scopedWhere(again.access.centerId, { id: enrollmentId, status: { in: LIVE_ENROLLMENT_STATUSES } }),
      data: { status: "REMOVED" },
    });
    return removed.count === 1 ? { ok: true } : { ok: false, error: "notFound" };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── The teacher's reads (scoped by the workspace's centerId) ────────────────

const GRADE_NAME = { select: { nameAr: true, nameEn: true } } as const;

/**
 * One workspace student as the teacher sees them: the workspace's own local
 * record, and `linked` — a boolean, the one thing said about the account
 * (D-W39 item 4). No user id, account name, email or invitation state leaves.
 */
export type WorkspaceStudentRow = {
  id: string;
  studentCode: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  phone: string | null;
  gradeId: string | null;
  grade: { nameAr: string; nameEn: string } | null;
  educationSystemId: string | null;
  educationSystem: { nameAr: string; nameEn: string } | null;
  active: boolean;
  linked: boolean;
  activeClasses: number;
  /** AA9 (T49): the parent block, as the teacher typed it (this workspace's own record). */
  parent: WorkspaceParentInput;
};

function toStudentRow(row: {
  id: string;
  studentCode: string;
  firstName: string | null;
  lastName: string | null;
  firstNameAr: string | null;
  lastNameAr: string | null;
  phone: string | null;
  gradeId: string | null;
  grade: { nameAr: string; nameEn: string } | null;
  educationSystemId: string | null;
  educationSystem: { nameAr: string; nameEn: string } | null;
  active: boolean;
  user: { authId: string | null };
  _count: { enrollments: number };
  parentFirstName: string | null;
  parentLastName: string | null;
  parentFirstNameAr: string | null;
  parentLastNameAr: string | null;
  parentPhone: string | null;
  parentAltPhone: string | null;
}): WorkspaceStudentRow {
  return {
    id: row.id,
    studentCode: row.studentCode,
    firstName: row.firstName ?? "",
    lastName: row.lastName ?? "",
    firstNameAr: row.firstNameAr ?? "",
    lastNameAr: row.lastNameAr ?? "",
    phone: row.phone,
    gradeId: row.gradeId,
    grade: row.grade,
    educationSystemId: row.educationSystemId,
    educationSystem: row.educationSystem,
    active: row.active,
    linked: row.user.authId !== null,
    activeClasses: row._count.enrollments,
    parent: {
      parentFirstName: row.parentFirstName,
      parentLastName: row.parentLastName,
      parentFirstNameAr: row.parentFirstNameAr,
      parentLastNameAr: row.parentLastNameAr,
      parentPhone: row.parentPhone,
      parentAltPhone: row.parentAltPhone,
    },
  };
}

const STUDENT_ROW_SELECT = {
  id: true,
  studentCode: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  phone: true,
  gradeId: true,
  grade: GRADE_NAME,
  educationSystemId: true,
  educationSystem: GRADE_NAME,
  active: true,
  // Only whether a login exists — never the account's name, email or id.
  user: { select: { authId: true } },
  // AA9 (T49): the parent block.
  parentFirstName: true,
  parentLastName: true,
  parentFirstNameAr: true,
  parentLastNameAr: true,
  parentPhone: true,
  parentAltPhone: true,
  _count: { select: { enrollments: { where: { status: ACTIVE_ENROLLMENT, classGroup: { active: true } } } } },
} satisfies Prisma.StudentProfileSelect;

/** One of the workspace's students, by its own `centerId` — another tenant's id is not found. */
export async function findWorkspaceStudent(db: Db, centerId: string, studentProfileId: string): Promise<WorkspaceStudentRow | null> {
  const row = await db.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId }), select: STUDENT_ROW_SELECT });
  return row ? toStudentRow(row) : null;
}

/** The workspace's students, by name. */
export async function listWorkspaceStudents(db: Db, centerId: string): Promise<WorkspaceStudentRow[]> {
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {}),
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { createdAt: "asc" }],
    take: 1000,
    select: STUDENT_ROW_SELECT,
  });
  return rows.map(toStudentRow);
}

export type WorkspaceRosterRow = { enrollmentId: string; student: WorkspaceStudentRow };

/** A workspace class's ACTIVE roster, and the workspace's active profiles not on it (the enrol picker). */
export async function workspaceClassRoster(db: Db, centerId: string, classGroupId: string) {
  const [enrollments, students] = await Promise.all([
    db.enrollment.findMany({
      where: scopedWhere(centerId, { classGroupId, status: ACTIVE_ENROLLMENT }),
      orderBy: { enrolledAt: "asc" },
      select: { id: true, studentProfile: { select: STUDENT_ROW_SELECT } },
    }),
    db.studentProfile.findMany({
      where: scopedWhere(centerId, {
        active: true,
        enrollments: { none: { classGroupId, status: { in: LIVE_ENROLLMENT_STATUSES } } },
      }),
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 1000,
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    }),
  ]);
  return {
    roster: enrollments.map((row): WorkspaceRosterRow => ({ enrollmentId: row.id, student: toStudentRow(row.studentProfile) })),
    enrollable: students.map((row) => ({ id: row.id, firstName: row.firstName ?? "", lastName: row.lastName ?? "", firstNameAr: row.firstNameAr ?? "", lastNameAr: row.lastNameAr ?? "" })),
  };
}

export type CopyableStudentGroup = {
  workspaceId: string;
  workspaceName: string;
  students: { id: string; firstName: string; lastName: string; phone: string }[];
};

/**
 * The "Add from my other workspaces" picker (D-W39 item 2): the teacher's own
 * profiles in each of their other workspaces — one scoped read per workspace,
 * unioned in memory (rule 1) — less any whose phone is already here.
 */
export async function copyableWorkspaceStudents(
  db: Db,
  actorUserId: string,
  workspaceId: string,
): Promise<CopyableStudentGroup[]> {
  const access = await resolveWorkspaceAccess(db, actorUserId, workspaceId);
  if (!access) return [];
  const [others, herePhones] = await Promise.all([
    db.center.findMany({
      where: { ...ownedWorkspaceWhere(actorUserId), id: { not: access.centerId } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.studentProfile.findMany({ where: scopedWhere(access.centerId, { phone: { not: null } }), select: { phone: true } }),
  ]);
  const taken = new Set(herePhones.map((row) => row.phone));
  const groups = await Promise.all(
    others.map(async (workspace) => {
      const rows = await db.studentProfile.findMany({
        where: scopedWhere(workspace.id, { active: true, phone: { not: null } }),
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        take: 500,
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, phone: true },
      });
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        students: rows
          .filter((row) => row.phone && !taken.has(row.phone))
          .map((row) => ({ id: row.id, firstName: row.firstName ?? "", lastName: row.lastName ?? "", firstNameAr: row.firstNameAr ?? "", lastNameAr: row.lastNameAr ?? "", phone: row.phone as string })),
      };
    }),
  );
  return groups.filter((group) => group.students.length > 0);
}

// ── The student's reads ─────────────────────────────────────────────────────

/**
 * The student-side resolver's input (D-W39 item 8): this account's **own**
 * active profiles at live PERSONAL workspaces — archived ones included, so
 * archiving never hides history. A profile still on its placeholder belongs
 * to the placeholder, so an unlinked profile reaches nobody.
 */
export function studentWorkspaceProfiles(db: Db, userId: string) {
  return db.studentProfile.findMany({
    where: { userId, active: true, center: LIVE_WORKSPACE },
    include: { center: true },
    orderBy: { createdAt: "asc" },
  });
}

/** Whether the account has the Student experience through a workspace (D-W39 item 9). */
export async function hasWorkspaceStudentProfile(db: Db, userId: string): Promise<boolean> {
  return (await db.studentProfile.count({ where: { userId, active: true, center: LIVE_WORKSPACE } })) > 0;
}
