import type { Role } from "@prisma/client";

/**
 * The configurable, action-level permission matrix (M12,
 * docs/02-architecture.md §6.1, docs/00-master-product-spec.md §3).
 *
 * Phase 1 shipped a hardcoded `Record<TenantRole, Permission[]>` plus two
 * `CenterSettings` boolean grants. M12 replaces both with stored
 * `PermissionGrant` rows (`centerId × role × action × allowed`,
 * `lib/db/permissions.ts`) — this module stays the single place the
 * `Permission` union and the resolution algorithm live, and it stays free of
 * runtime imports so the acceptance gates can exercise it outside Next.
 */

export type TenantRole = Role | "STUDENT" | "PLATFORM_ADMIN" | "PARENT";

export const PERMISSIONS = [
  // Ownership — OWNER only, forced true for OWNER and forbidden to every
  // other role regardless of any stored grant (see the ceiling below).
  "center.ownership.manage", // transfer / close the center
  "permission.manage", // edit the permission matrix (M12)
  "membership.role.assign", // grant/change a member's role (M12)
  "membership.branch.grant", // widen a member's branch access (M12)
  // GO4 (OD-4, D-GO4-6): one branch's data as an Excel file. Never a matrix cell.
  "center.data.export",
  // Center-level
  "center.settings.edit",
  "center.branding.edit",
  "center.profit.view",
  // Staff & people
  "staff.invite",
  "staff.manage",
  "teacher.manage",
  "teacher.delete",
  "student.manage",
  "student.delete",
  "student.promote",
  "student.block",
  // ADD3 (D-ADD3-2) — "Follow up with students": the Follow up page, "Mark as
  // contacted" and the history of contacts on a student's page. OWNER, MANAGER
  // and RECEPTIONIST in the baseline, Owner-switchable; never ACCOUNTANT or
  // TEACHER (the ceiling). The Contact button itself shows a phone, so it asks
  // for `student.manage`, which shows that phone today.
  "student.followUp",
  // Academic
  "class.manage",
  "class.delete",
  "session.manage",
  // Change hours and Overtime (AA14, A1, D-AA14-21) — a session's own start and
  // end, and its own branch cut. Apart from `session.manage` so the reception
  // desk holds it by default. A new cut once the session has payments, and
  // "Void all", need `payment.void` as well. Never a teacher's (the ceiling).
  "session.hours.change",
  "session.cancel",
  // Daily loop
  // Ending a session (R2) — closes it for good: attendance and money lock,
  // enrolled no-shows become ABSENT. Core-loop, so RECEPTIONIST holds it by
  // default and the R2 migration backfilled it onto every existing centre.
  "session.close",
  "session.view",
  "reception.use",
  "attendance.record",
  "attendance.correct",
  // ADD1 (D-ADD1-4) — "Check homework": tick who did the notebook homework of
  // the session before (Done, Partly, Not done). OWNER and MANAGER in the
  // baseline; RECEPTIONIST grantable, off by default; never ACCOUNTANT. The
  // teacher ticks by teaching the session, not by this cell, so it is above
  // TEACHER's ceiling; giving homework is the teacher's and their assistant's
  // alone and has no cell (lib/db/notebook-homework.ts).
  "homework.check",
  "payment.record",
  "payment.void",
  "payment.refund",
  // Y11 (D-Y11) — a discount on one payment (`payment.discount`: entering one,
  // or changing or removing the session's for one student) and the
  // session-wide discount (`session.discount`). OWNER and MANAGER in the
  // baseline; RECEPTIONIST grantable, off by default. Teachers see discounts
  // and never set them (the ceiling below).
  "payment.discount",
  "session.discount",
  // BUG1B (D-BUG1B-4) — "Correct a payment method": how a recorded amount was
  // paid, never how much. On by default for OWNER, MANAGER, RECEPTIONIST and
  // ACCOUNTANT. The right to record that kind of money is needed as well
  // (`mayCorrectMethod`, lib/method-correction.ts). Never a teacher's (the ceiling).
  "payment.method.correct",
  // Workbooks (Y13, D-Y13) — a teacher's workbooks the branch keeps and
  // sells. `workbook.view`: the list and a workbook's page (OWNER, MANAGER,
  // RECEPTIONIST, ACCOUNTANT in the baseline). `workbook.manage`: create,
  // edit, stock in/out and paying the teacher (OWNER, MANAGER; ACCOUNTANT
  // grantable). `workbook.sell`: a sale and its void (OWNER, MANAGER,
  // RECEPTIONIST). All three are centre-staff actions, above TEACHER's
  // ceiling. `workbook.own.view`: a teacher's own workbooks, read-only (in
  // TEACHER's baseline, Owner-switchable; above every staff role's ceiling).
  "workbook.view",
  "workbook.manage",
  "workbook.sell",
  "workbook.own.view",
  // Settlements (M14) — creating a settlement, and each DRAFT→APPROVED /
  // APPROVED→PAID transition, all gate on this one action.
  "settlement.manage",
  // Money & reporting
  "expense.manage",
  "analytics.center.view",
  "analytics.own.view",
  // Workflow
  "approvals.manage",
  "changeRequest.create",
  // A teacher's own queue of students requesting to join their classes (M15,
  // spec §4.2 item 6) — a separate decision from the centre's own
  // `approvals.manage` queue, and scoped in the action itself to reservations
  // whose class this teacher actually teaches.
  "reservation.manage.own",
  // A teacher's own exams and homework (W2, D-W30): build, edit, preview and
  // delete drafts on classes and sessions they teach. Owning the row is still
  // the authority (lib/db/assessments.ts); this cell is the Owner's switch.
  // Never grantable to a centre staff role (the ceiling below).
  "assessment.manage.own",
  // BUG5 (D-BUG5-1) — "Add and remove students in own classes": from their own
  // class or session, a teacher adds a student of the branch (by exact code or
  // full phone, or one they already teach there), registers a new one, or takes
  // one off the class. Never money, and never a class that is not theirs
  // (lib/db/teacher-students.ts). On by default for the Teacher role; the
  // Owner's switch. Above every centre staff role's ceiling.
  "student.manage.own",
  // Trust
  "audit.view",
  // Parent access (M16, F3 — OD-6 decided): from a student's page, generate
  // or cancel this branch's one-time parent code and remove a parent's
  // access (with a reason). Audited `family.code.issue` / `family.code.revoke`
  // / `family.link.revoke` (lib/db/parents.ts).
  "parent.link.manage",
  // Platform
  "platform.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Ownership actions: forced true for OWNER regardless of any stored
 * `PermissionGrant` row, and forbidden to every other role regardless of any
 * row (docs/02-architecture.md §6.1 "a hardcoded grantable ceiling still
 * exists"). This is what keeps "an OWNER can never be stripped of ownership
 * actions" and "a MANAGER cannot reach the matrix, assign a role, or grant a
 * branch — by UI or by direct action call" true even against a bad or
 * malicious `PermissionGrant` row, not merely against the UI.
 */
const OWNER_ONLY_ACTIONS: readonly Permission[] = [
  "center.ownership.manage",
  "permission.manage",
  "membership.role.assign",
  "membership.branch.grant",
  "center.data.export",
  // U5: there is no centre-side branch action at all — `organization.branch.create`
  // (F1) was removed from the catalogue. Branches are a platform admin's alone.
];

/**
 * A hard denylist on top of the open matrix: actions a role can never be
 * granted, however a centre configures its matrix (docs/00-master-product-spec.md
 * §3: "a TEACHER can never be granted center.profit.view"). Everything else is
 * genuinely configurable — M12 deliberately opens the matrix beyond the old
 * narrow per-role allowlist (`GRANTABLE_PERMISSIONS`), so a centre may now
 * grant, say, RECEPTIONIST `analytics.center.view` if it wants to.
 */
/**
 * The teacher portal's own cells (D-W30, Y13, AA9 — T5): a teacher's own exams
 * and homework, own workbooks, own analytics ("View own analytics"), own class
 * and session requests ("Submit class/session requests") and own class
 * reservations ("Manage own class reservations"), and the students of their own
 * classes ("Add and remove students in own classes", BUG5). TEACHER-only: above every
 * centre staff role's ceiling, so the matrix shows them in the Teacher column
 * only and a stored row for another role never takes effect (the AA9
 * migration deleted those rows). OWNER is untouched — it holds every
 * non-platform action (SEC-45) and acts in the teacher portal as TEACHER.
 */
export const TEACHER_ONLY_ACTIONS: readonly Permission[] = [
  "assessment.manage.own",
  "workbook.own.view",
  "analytics.own.view",
  "changeRequest.create",
  "reservation.manage.own",
  // BUG5: the branch's staff have `student.manage` and `class.manage` for it.
  "student.manage.own",
];

const FORBIDDEN_CEILING: Partial<Record<TenantRole, readonly Permission[]>> = {
  // Y13 (D-Y13): a teacher never reads the branch's workbook list (every
  // teacher's position) or sells/stocks one; their own is `workbook.own.view`.
  // AA14 (A1): nor changes a branch session's hours or cut.
  TEACHER: [
    "center.profit.view",
    "analytics.center.view",
    "session.hours.change",
    "payment.discount",
    "session.discount",
    // BUG1B: nor corrects how a branch's money was paid.
    "payment.method.correct",
    // ADD1: staff's cell; a teacher ticks in the sessions they teach.
    "homework.check",
    // ADD3: a teacher sees no phone at a branch, and calls nobody for it.
    "student.followUp",
    "workbook.view",
    "workbook.manage",
    "workbook.sell",
  ],
  // D-W30 / D-W11: centre staff never build, read or manage assessments.
  // Y13: `workbook.own.view` is the teacher portal's cell only.
  // AA9 (T5, D-AA9): a teacher's own analytics, class/session requests and
  // class reservations are TEACHER-only too — no other role has an "own" to see.
  MANAGER: TEACHER_ONLY_ACTIONS,
  RECEPTIONIST: TEACHER_ONLY_ACTIONS,
  // ADD1: the accountant never checks homework. ADD3: nor calls students.
  ACCOUNTANT: [...TEACHER_ONLY_ACTIONS, "homework.check", "student.followUp"],
};

/** Resolved-role actions that are not Memberships and never go through the matrix. */
const PLATFORM_ADMIN_ACTIONS: readonly Permission[] = ["platform.manage", "audit.view"];

/**
 * Platform-level actions no centre's matrix may ever grant to any Membership
 * role, OWNER included — these belong to `User.isPlatformAdmin`, a wholly
 * separate axis from a centre's own role matrix.
 */
const PLATFORM_ONLY_ACTIONS: readonly Permission[] = ["platform.manage"];

/**
 * The resolved grant map for one role at one center — loaded fresh per
 * request from `PermissionGrant` rows (`lib/db/permissions.ts`), the direct
 * replacement for the old `permissionGrantsFromSettings()` seam. Deny by
 * default: a permission with no entry here is denied.
 */
export type PermissionGrants = Partial<Record<Permission, boolean>>;

/**
 * Resolution order (docs/02-architecture.md §6.1): platform ceiling → the
 * centre's stored grant → deny. `STUDENT`/`PLATFORM_ADMIN` are resolved roles,
 * not `Role` enum values — they never have `PermissionGrant` rows, so they are
 * settled before the matrix is even consulted.
 */
export function can(
  role: TenantRole,
  permission: Permission,
  grants?: PermissionGrants,
): boolean {
  if (PLATFORM_ONLY_ACTIONS.includes(permission)) return role === "PLATFORM_ADMIN";
  if (role === "PLATFORM_ADMIN") return PLATFORM_ADMIN_ACTIONS.includes(permission);
  // PARENT is a resolved role, not a Membership — it never has a
  // PermissionGrant row, and it holds no permission at all: the parent
  // portal has no write path of any kind (00-master-product-spec.md §4.5,
  // §5.1 "Parent role & portal"). This denies unconditionally, the same
  // shape as STUDENT, so a future stray grant row could never reopen one.
  if (role === "STUDENT" || role === "PARENT") return false;

  // SEC-45: OWNER is "full control" (spec §3) — every non-platform action,
  // whatever rows exist. OWNER is not a matrix role (`MATRIX_ROLES`) and no
  // screen can repair a missing OWNER grant row, so a permission shipped
  // without a backfill must never lock every owner out of it.
  if (role === "OWNER") return true;

  if (OWNER_ONLY_ACTIONS.includes(permission)) return false;
  if (FORBIDDEN_CEILING[role]?.includes(permission)) return false;

  return grants?.[permission] === true;
}

/**
 * `can()` bound to a resolved request context (SEC-09). A context whose
 * requested experience the user holds no role for grants nothing at all —
 * `lib/auth/tenant.ts`'s `ctxCan` is exactly this, and every centre Server
 * Action passes through it.
 */
export function canInContext(
  ctx: { experienceDenied: boolean; role: TenantRole; grants: PermissionGrants },
  permission: Permission,
): boolean {
  if (ctx.experienceDenied) return false;
  return can(ctx.role, permission, ctx.grants);
}

export class PermissionError extends Error {
  readonly permission: Permission;
  readonly role: TenantRole;

  constructor(role: TenantRole, permission: Permission) {
    super(`Role ${role} is not permitted to perform "${permission}".`);
    this.name = "PermissionError";
    this.role = role;
    this.permission = permission;
  }
}

export function permissionsFor(role: TenantRole, grants?: PermissionGrants): Permission[] {
  return PERMISSIONS.filter((permission) => can(role, permission, grants));
}

/**
 * Every action a centre's matrix screen may actually edit for a given role —
 * the ownership actions are excluded (they are never stored rows, see
 * `OWNER_ONLY_ACTIONS` above) and a role's own forbidden ceiling is excluded
 * too, since no toggle there could ever take effect.
 */
export function editableActionsFor(role: Role): Permission[] {
  const forbidden = FORBIDDEN_CEILING[role] ?? [];
  return PERMISSIONS.filter(
    (permission) =>
      !OWNER_ONLY_ACTIONS.includes(permission) &&
      !PLATFORM_ONLY_ACTIONS.includes(permission) &&
      !forbidden.includes(permission),
  );
}

/**
 * The roles the `/settings/permissions` matrix screen actually edits. OWNER
 * is excluded — its actions are forced/ceiling-protected, never a stored row
 * (see `OWNER_ONLY_ACTIONS` above and docs/02-architecture.md §6.1).
 */
export const MATRIX_ROLES: readonly Role[] = [
  "MANAGER",
  "RECEPTIONIST",
  "ACCOUNTANT",
  "TEACHER",
];

/**
 * The baseline `PermissionGrant` rows a freshly provisioned center starts
 * with — written once at creation by `provisionCenterBaseline`
 * (`lib/db/provision.ts`, the single provisioning function every centre-creating
 * path calls: `createCenterWithSettings` and the demo seed), then freely
 * reconfigurable through the matrix from that point on. This is the same baseline the M12 migration backfilled
 * onto every pre-existing center (`prisma/migrations/20260906224000_m12_permission_matrix`),
 * kept here as the one canonical list so a brand-new center's provisioning
 * path can never quietly drift from what that one-time migration established.
 */
const MANAGER_BASELINE: readonly Permission[] = [
  "center.settings.edit",
  "center.branding.edit",
  "center.profit.view",
  "staff.invite",
  "staff.manage",
  "teacher.manage",
  "teacher.delete",
  "student.manage",
  "student.delete",
  "student.promote",
  "student.block",
  "student.followUp",
  "class.manage",
  "class.delete",
  "session.manage",
  "session.hours.change",
  "session.cancel",
  "session.close",
  "session.view",
  "reception.use",
  "attendance.record",
  "attendance.correct",
  "homework.check",
  "payment.record",
  "payment.void",
  "payment.refund",
  "payment.discount",
  "session.discount",
  "payment.method.correct",
  "settlement.manage",
  "expense.manage",
  "analytics.center.view",
  "approvals.manage",
  "workbook.view",
  "workbook.manage",
  "workbook.sell",
  "audit.view",
  "parent.link.manage",
];

export const DEFAULT_ROLE_GRANTS: Record<Role, readonly Permission[]> = {
  OWNER: MANAGER_BASELINE,
  MANAGER: MANAGER_BASELINE,
  RECEPTIONIST: [
    "reception.use",
    "session.view",
    "session.hours.change",
    "session.close",
    "attendance.record",
    "payment.record",
    "payment.method.correct",
    "student.manage",
    "student.followUp",
    "workbook.view",
    "workbook.sell",
  ],
  ACCOUNTANT: ["analytics.center.view", "expense.manage", "workbook.view", "payment.method.correct"],
  TEACHER: [
    "analytics.own.view",
    "changeRequest.create",
    "student.block",
    "reservation.manage.own",
    "assessment.manage.own",
    "workbook.own.view",
    "student.manage.own",
  ],
};

export const CENTER_STAFF_ROLES: readonly Role[] = [
  "OWNER",
  "MANAGER",
  "RECEPTIONIST",
  "ACCOUNTANT",
];

/** Highest-authority role first — used to resolve a user's role at a center. */
export const ROLE_PRECEDENCE: readonly Role[] = [
  "OWNER",
  "MANAGER",
  "RECEPTIONIST",
  "ACCOUNTANT",
  "TEACHER",
];

export function isCenterStaffRole(role: TenantRole): role is Role {
  return (CENTER_STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Branch-scoped roles a `MembershipBranchGrant` may widen (M12,
 * docs/01-data-model.md "Organization layer"). OWNER already resolves every
 * branch under its organization; TEACHER's multi-center reach is a second
 * real `Membership` row, not a widening of one — so neither is grantable
 * here.
 */
export const BRANCH_GRANTABLE_ROLES: readonly Role[] = [
  "MANAGER",
  "RECEPTIONIST",
  "ACCOUNTANT",
];

export function isBranchGrantableRole(role: Role): boolean {
  return (BRANCH_GRANTABLE_ROLES as readonly string[]).includes(role);
}
