/**
 * Permissions engine check — the M12 acceptance gate
 * (docs/03-build-order.md M12 "Gates"): "matrix resolution, deny-by-default,
 * OWNER-only granting, the ceiling, session invalidation, the teacher-detail
 * leak."
 *
 * Run with:  npm run check:permissions
 *
 * `lib/auth/tenant.ts` is not imported here — it pulls in Next-runtime
 * modules (next-intl/server, next/headers via lib/auth/active-center.ts),
 * which every gate script in this codebase deliberately avoids
 * (docs/02-architecture.md §5) in favor of testing the underlying pure/
 * database primitive directly: `lib/auth/permissions.ts`'s `can()` (free of
 * runtime imports) and `lib/db/permissions.ts`'s DB-backed matrix functions
 * (a `PrismaClient` taken as a parameter, same shape as `lib/db/organizations.ts`).
 *
 * Five parts:
 *  1. Deny-by-default — a brand-new center starts with zero `PermissionGrant`
 *     rows, so every action is denied to every role until granted.
 *  2. The grantable ceiling holds even against a bad stored row — a TEACHER
 *     row for `center.profit.view` and a MANAGER row for an ownership action
 *     must not take effect, and OWNER's ownership actions are forced true
 *     with zero reliance on any stored row at all.
 *  3. OWNER-only granting stays enforceable in code, not just by the UI
 *     hiding the button — the ceiling above *is* that enforcement.
 *  4. Session/immediate effect — writing a `PermissionGrant` row or changing
 *     a `Membership.role` and immediately re-reading (no fresh login, no
 *     cache warm-up) already reflects the new value.
 *  5. The teacher-detail leak (security fix 16) — the exact scoped query
 *     `lib/db/scoped.ts`'s `teachers.findById` runs never structurally
 *     includes another center's `Membership` rows for a teacher who has one.
 *
 *  7. (P1) The provisioning baseline and the nav it unlocks — the regression
 *     for "an Owner / Manager sees only Dashboard". `provisionCenterBaseline`
 *     yields the full baseline (idempotently, without undoing a deliberate
 *     change); `createCenterWithSettings` (Super Admin) and the demo seed both
 *     go through it (static); a freshly provisioned centre gives its owner,
 *     manager, receptionist, accountant and teacher exactly their expected nav
 *     items, computed through the shell's own functions; and every nav item
 *     shows on the permission its page asserts.
 *  9. (Y2, D-Y02) Removing a former staff member: refused for a non-owner,
 *     for an active member, for one's own row and for the last Owner; a
 *     removed member reads nothing and is in no staff read (the CHECK refuses
 *     an active removed row); their branch grants go; a re-invite reactivates
 *     the same row; and every access change writes an ACCESS_CHANGED notice
 *     per branch whose reach changed (ids and a closed list only).
 *  8. (U5, replacing F1's owner self-serve) No centre role can create a
 *     branch: `organization.branch.create` is gone from the catalogue, no
 *     permission any role can hold (every matrix cell open) is a branch
 *     action, Settings → Branches does not exist; and every branch is created
 *     through the one `provisionBranch` (the platform admin's paths).
 * 10. (Y20, D-Y20) Support mode: the support relation is an OWNER with no
 *     Membership at exactly one branch, so its context holds every centre
 *     action an Owner holds (and nothing platform-wide); it is the admin's only
 *     relation while the session lives; and money writes are refused — a real
 *     money writer (`payWorkbookTeacher`) by direct call is rolled back with
 *     supportReadOnlyMoney, while the branch's own Owner's goes through — and
 *     every centre money action refuses before writing.
 *
 * Needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { withAccessNotices } from "../lib/db/access-notices.ts";
import { acceptInvitationMembership, removeStaffMembership } from "../lib/db/staff-membership.ts";
import { staffMembershipFilter } from "../lib/db/staff-filter.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Role } from "@prisma/client";
import { scopedData, scopedWhere } from "../lib/db/tenant-scope.ts";
import {
  DEFAULT_ROLE_GRANTS,
  MATRIX_ROLES,
  PERMISSIONS,
  TEACHER_ONLY_ACTIONS,
  can,
  editableActionsFor,
  isBranchGrantableRole,
  type Permission,
  type PermissionGrants,
} from "../lib/auth/permissions.ts";
import { PRESET_PERMISSIONS, type AssistantPermission } from "../lib/assistant-catalog.ts";
import { assistantNavItems } from "../lib/assistant-nav.ts";
import type { AssistantActingBranch } from "../lib/db/assistant-acting.ts";
import { resolveCenterRelations, roleForExperience } from "../lib/auth/relations.ts";
import { createCenterWithSettings } from "../lib/db/platform.ts";
import {
  baselineGrantKeys,
  centerBaselineGaps,
  hasFullBaseline,
  provisionCenterBaseline,
} from "../lib/db/provision.ts";
import { CENTER_NAV, TEACHER_NAV, navForExperience, withoutEmptyWorkbooks } from "../components/shell/nav.ts";
import { EXPECTED_ASSISTANT_NAV, EXPECTED_CENTER_NAV, EXPECTED_TEACHER_NAV } from "./lib/expected-nav.ts";
import { pageFileFor, pageGateFor } from "./lib/nav-gates.ts";
import { ownPendingRequests } from "../lib/db/own-requests.ts";
import { ROUTES } from "../lib/routes.ts";
import {
  grantMembershipBranch,
  loadPermissionGrants,
  membershipBranchGrantsFor,
  revokeMembershipBranch,
  savePermissionGrants,
} from "../lib/db/permissions.ts";
import { readSource } from "./lib/source.ts";
import { endSupportSession, isSupportReadOnlyMoneyError, startSupportSession } from "../lib/db/support-sessions.ts";
import { createWorkbook, payWorkbookTeacher } from "../lib/db/workbooks.ts";
import { signatureCases } from "./lib/aa7-cases.ts";
import { correctMethodPermissionCases } from "./lib/bug1b-cases.ts";
import { ownerChangeCases } from "./lib/bug4-cases.ts";
import { accountTabPageCases } from "./lib/bug9-cases.ts";
import { accountOfferCases } from "./lib/up1-cases.ts";
import { teacherAddsPermissionCases } from "./lib/bug5-cases.ts";
import { premiumExamSourceCases } from "./lib/bug6-cases.ts";

const prisma = await gatePrisma();

const SLUG_A = "permissions-check-a";
const SLUG_B = "permissions-check-b";
const ORG_NAME = "Permissions Check Org";
// P1 (part 7): a centre made by Super Admin provisioning, one made the way the
// seed makes them, and one left bare on purpose.
const SLUG_P1_ADMIN = "permissions-check-p1-admin";
const SLUG_P1_SEED = "permissions-check-p1-seed";
const SLUG_P1_BARE = "permissions-check-p1-bare";
const P1_ORG_PREFIX = "Permissions Check P1";
const ROOT = join(import.meta.dirname, "..");

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  // Y2: part 9 writes audit rows (append-only — the maintenance opt-in).
  const centres = await prisma.center.findMany({ where: { slug: { in: [SLUG_A, SLUG_B] } }, select: { id: true } });
  if (centres.length > 0) await deleteAuditRows(prisma, { centerId: { in: centres.map((centre) => centre.id) } });
  // Y20: a support session restricts its branch and admin from going.
  await prisma.supportSession.deleteMany({ where: { admin: { email: { startsWith: "permissions-check-" } } } });
  await prisma.center.deleteMany({
    where: { slug: { in: [SLUG_A, SLUG_B, SLUG_P1_ADMIN, SLUG_P1_SEED, SLUG_P1_BARE] } },
  });
  await prisma.organization.deleteMany({
    where: { OR: [{ name: ORG_NAME }, { name: { startsWith: P1_ORG_PREFIX } }] },
  });
  await prisma.user.deleteMany({ where: { email: { startsWith: "permissions-check-" } } });
}

async function makeTeacher(centerId: string, email: string, tag: string) {
  const user = await prisma.user.create({
    data: { firstName: "T", lastName: tag, email, locale: "en" },
  });
  const membership = await prisma.membership.create({
    data: scopedData(centerId, {
      userId: user.id,
      role: "TEACHER" as Role,
      firstName: "T",
      lastName: tag,
      joinedAt: new Date(),
    }),
  });
  return { user, membership };
}

async function main() {
  await cleanup();

  const org = await prisma.organization.create({ data: { name: ORG_NAME } });
  const centerA = await prisma.center.create({
    data: { slug: SLUG_A, name: "Permissions Check A", organizationId: org.id },
  });
  const centerB = await prisma.center.create({
    data: { slug: SLUG_B, name: "Permissions Check B", organizationId: org.id },
  });

  console.log("Permissions engine check");
  premiumExamSourceCases(check);

  // ── 1. Deny-by-default ────────────────────────────────────────────────
  // A brand-new center has zero PermissionGrant rows — nothing was seeded by
  // this script, unlike the M12 migration's backfill of *existing* centers.
  const freshGrants = await loadPermissionGrants(prisma, centerA.id, "MANAGER");
  check(
    "A brand-new center starts with zero grant rows",
    Object.keys(freshGrants).length === 0,
  );
  check(
    "An action with no row is denied — even one a real center's MANAGER normally holds",
    !can("MANAGER", "student.promote", freshGrants),
  );
  check(
    "A brand-new action with no row anywhere is denied to every role",
    !can("MANAGER", "expense.manage", freshGrants) &&
      !can("RECEPTIONIST", "expense.manage", {}) &&
      !can("TEACHER", "expense.manage", {}),
  );

  // ── 2 & 3. The grantable ceiling holds even against a bad stored row ────
  // savePermissionGrants() is deliberately mechanical (lib/db/permissions.ts)
  // — the ceiling is enforced by can(), not by the write path — so writing a
  // row a centre should never have been able to grant, then resolving it
  // through can(), is exactly how a stray or malicious row is proven inert.
  await savePermissionGrants(prisma, centerA.id, [
    { role: "TEACHER", action: "center.profit.view", allowed: true },
    { role: "MANAGER", action: "permission.manage", allowed: true },
    { role: "MANAGER", action: "membership.role.assign", allowed: true },
    { role: "MANAGER", action: "student.promote", allowed: true },
  ]);

  const teacherGrants = await loadPermissionGrants(prisma, centerA.id, "TEACHER");
  const managerGrants = await loadPermissionGrants(prisma, centerA.id, "MANAGER");

  check(
    "A stray TEACHER + center.profit.view row does not take effect — the ceiling wins",
    teacherGrants["center.profit.view"] === true && // the row really was written…
      !can("TEACHER", "center.profit.view", teacherGrants), // …but can() still refuses it
  );
  check(
    "A stray MANAGER + permission.manage row does not take effect — ownership actions are OWNER-only",
    managerGrants["permission.manage"] === true &&
      !can("MANAGER", "permission.manage", managerGrants),
  );
  check(
    "A stray MANAGER + membership.role.assign row does not take effect — role-granting is OWNER-only",
    !can("MANAGER", "membership.role.assign", managerGrants),
  );
  check(
    "OWNER holds every ownership action with ZERO stored rows — nothing to strip",
    can("OWNER", "center.ownership.manage", {}) &&
      can("OWNER", "permission.manage", {}) &&
      can("OWNER", "membership.role.assign", {}) &&
      can("OWNER", "membership.branch.grant", {}),
  );
  check(
    "A genuinely grantable action DOES take effect once stored (the matrix is otherwise open, M12)",
    can("MANAGER", "student.promote", managerGrants),
  );
  check(
    "No centre's matrix may ever grant the platform-only action, OWNER included",
    !can("OWNER", "platform.manage", { "platform.manage": true }) &&
      !can("MANAGER", "platform.manage", { "platform.manage": true }),
  );

  // ── 4. Session/immediate effect (security fix 17) ───────────────────────
  // Revoke the stray grant and re-read immediately — no fresh login, no
  // cache warm-up, just the next call — and the new value is already there.
  await savePermissionGrants(prisma, centerA.id, [
    { role: "MANAGER", action: "student.promote", allowed: false },
  ]);
  const managerGrantsAfterRevoke = await loadPermissionGrants(prisma, centerA.id, "MANAGER");
  check(
    "Revoking a grant takes effect on the very next read, not the next login",
    !can("MANAGER", "student.promote", managerGrantsAfterRevoke),
  );

  // A role change: create a MANAGER membership, seed distinct baseline grants
  // for MANAGER and ACCOUNTANT, flip the membership's role, and confirm the
  // very next resolution (re-reading Membership + PermissionGrant fresh, the
  // same thing `getTenantContext()` does every request) already reflects it.
  const person = await prisma.user.create({
    data: { firstName: "P", lastName: "RoleChange", email: "permissions-check-rolechange@kayedu.test", locale: "en" },
  });
  const membership = await prisma.membership.create({
    data: scopedData(centerA.id, { userId: person.id, role: "MANAGER" as Role, joinedAt: new Date() }),
  });
  await savePermissionGrants(prisma, centerA.id, [
    { role: "MANAGER", action: "class.manage", allowed: true },
    { role: "ACCOUNTANT", action: "expense.manage", allowed: true },
  ]);

  const beforeGrants = await loadPermissionGrants(prisma, centerA.id, membership.role);
  const canManageClassesBefore = can(membership.role, "class.manage", beforeGrants);

  await prisma.membership.update({ where: { id: membership.id }, data: { role: "ACCOUNTANT" } });
  const updated = await prisma.membership.findUniqueOrThrow({ where: { id: membership.id } });
  const afterGrants = await loadPermissionGrants(prisma, centerA.id, updated.role);

  check(
    "Before the change: a MANAGER resolves the MANAGER grants",
    canManageClassesBefore && !can("MANAGER", "expense.manage", beforeGrants),
  );
  check(
    "Immediately after the role change: the same membership resolves the NEW role's grants, not the old one's",
    updated.role === "ACCOUNTANT" &&
      can("ACCOUNTANT", "expense.manage", afterGrants) &&
      !can("ACCOUNTANT", "class.manage", afterGrants),
  );

  // ── 5. Teacher cross-branch leak (security fix 16) ──────────────────────
  const shared = await makeTeacher(centerA.id, "permissions-check-shared@kayedu.test", "Shared");
  await prisma.membership.create({
    data: scopedData(centerB.id, {
      userId: shared.user.id,
      role: "TEACHER" as Role,
      joinedAt: new Date(),
    }),
  });

  const rawMembershipCount = await prisma.membership.count({ where: { userId: shared.user.id } });
  check(
    "Sanity: this teacher really does have two memberships, one per center",
    rawMembershipCount === 2,
  );

  // The exact query lib/db/scoped.ts's `teachers.findById` runs.
  const teacherDetailRow = await prisma.membership.findFirst({
    where: scopedWhere(centerA.id, { id: shared.membership.id, role: "TEACHER" as Role }),
    include: { user: true },
  });
  check(
    "The teacher-detail query never includes the User's other Membership rows",
    teacherDetailRow !== null &&
      !("memberships" in (teacherDetailRow.user as object)) &&
      !("memberships" in (teacherDetailRow as object)),
  );

  // ── 6. Cross-branch grants (MembershipBranchGrant) ──────────────────────
  const managerHome = await prisma.membership.create({
    data: scopedData(centerA.id, {
      userId: (
        await prisma.user.create({
          data: { firstName: "M", lastName: "Home", email: "permissions-check-branchgrant@kayedu.test", locale: "en" },
        })
      ).id,
      role: "MANAGER" as Role,
      joinedAt: new Date(),
    }),
  });

  check(
    "MANAGER/RECEPTIONIST/ACCOUNTANT are branch-grantable; OWNER and TEACHER are not",
    isBranchGrantableRole("MANAGER") &&
      isBranchGrantableRole("RECEPTIONIST") &&
      isBranchGrantableRole("ACCOUNTANT") &&
      !isBranchGrantableRole("OWNER") &&
      !isBranchGrantableRole("TEACHER"),
  );

  await grantMembershipBranch(prisma, managerHome.id, centerB.id, "test-owner");
  const grantsByMembership = await membershipBranchGrantsFor(prisma, [managerHome.id]);
  check(
    "A branch grant widens this membership's reach to exactly the granted branch",
    (grantsByMembership.get(managerHome.id) ?? []).map((c) => c.id).includes(centerB.id),
  );

  await revokeMembershipBranch(prisma, managerHome.id, centerB.id);
  const afterRevoke = await membershipBranchGrantsFor(prisma, [managerHome.id]);
  check(
    "Revoking a branch grant is additive-only in reverse — it removes exactly that branch",
    (afterRevoke.get(managerHome.id) ?? []).length === 0,
  );

  await checkStaffRemoval(centerA.id, centerB.id);
  // AA7 (T29) — whose signature a person may set.
  await signatureCases(prisma, check);
  await correctMethodPermissionCases(prisma, check);
  await ownerChangeCases(prisma, check);
  await teacherAddsPermissionCases(prisma, check);
  await accountTabPageCases(prisma, check);
  await accountOfferCases(prisma, check);

  await checkProvisioningBaseline();
  checkBranchCreatePermission();
  checkDiscountPermissions();
  checkHoursPermission();
  checkHomeworkPermission();
  checkFollowUpPermission();
  checkWorkbookPermissions();
  await checkTeacherOnlyActions(centerA.id);
  await checkSupportMode(centerA.id, centerB.id);
}

// ── AA9 (T5, D-AA9): three more teacher-only actions ──────────────────────
// OLD -> NEW (the AA9 prompt): the matrix baseline let other roles hold "View
// own analytics", "Submit class/session requests" and "Manage own class
// reservations" → TEACHER-only by the ceiling; the other roles' rows deleted.
async function checkTeacherOnlyActions(centerId: string) {
  console.log("\nAA9 (T5): teacher-only actions");
  const three: Permission[] = ["analytics.own.view", "changeRequest.create", "reservation.manage.own"];
  const staff = ["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const;
  check(
    "AA9: the three are TEACHER-only, beside assessment.manage.own and workbook.own.view",
    three.every((action) => TEACHER_ONLY_ACTIONS.includes(action)) &&
      TEACHER_ONLY_ACTIONS.includes("assessment.manage.own") && TEACHER_ONLY_ACTIONS.includes("workbook.own.view"),
  );
  check(
    "AA9: no other matrix role can hold them, even with a stored row allowing it (the ceiling)",
    three.every((action) => staff.every((role) => !can(role, action, { [action]: true }))),
  );
  check(
    "AA9: the matrix screen shows them only in the Teacher column (editableActionsFor)",
    three.every((action) => editableActionsFor("TEACHER").includes(action) && staff.every((role) => !editableActionsFor(role).includes(action))),
  );
  check(
    "AA9: TEACHER holds them through its row, deny-by-default without one, and has them in its baseline",
    three.every((action) => can("TEACHER", action, { [action]: true }) && !can("TEACHER", action, {}) && DEFAULT_ROLE_GRANTS.TEACHER.includes(action)),
  );
  check(
    "AA9: no other role's provisioning baseline holds them",
    three.every((action) => staff.every((role) => !DEFAULT_ROLE_GRANTS[role].includes(action)) && !DEFAULT_ROLE_GRANTS.OWNER.includes(action)),
  );
  await savePermissionGrants(prisma, centerId, [{ role: "MANAGER", action: "analytics.own.view", allowed: true }]);
  const managerGrants = await loadPermissionGrants(prisma, centerId, "MANAGER");
  check(
    "AA9: a stray MANAGER + analytics.own.view row does not take effect",
    managerGrants["analytics.own.view"] === true && !can("MANAGER", "analytics.own.view", managerGrants),
  );
  const migration = readSource(join(ROOT, "prisma", "migrations", "20261218120000_aa9_people", "migration.sql"));
  check(
    "AA9: the migration deletes the stored rows of the three for every role but TEACHER (static)",
    /DELETE FROM "PermissionGrant"\s+WHERE "action" IN \('analytics\.own\.view', 'changeRequest\.create', 'reservation\.manage\.own'\)\s+AND "role"::text <> 'TEACHER';/.test(migration),
  );
}

// ── 10. Y20 (D-Y20): support mode — OWNER-equivalent at one branch, money refused ──

async function checkSupportMode(centerId: string, otherCenterId: string) {
  console.log("\nY20 — support mode is an OWNER at one branch, with money read-only (D-Y20)");
  const tenant = readSource(join(ROOT, "lib/auth/tenant.ts"));
  const relationFn = tenant.slice(tenant.indexOf("function supportRelation("), tenant.indexOf("function supportRelation(") + 400);
  check("The support relation is an OWNER with no Membership row and no student profile, at the session's one branch",
    /center: session\.center,/.test(relationFn) && /memberships: \[\],/.test(relationFn) && /studentProfile: null,/.test(relationFn) && /roles: \["OWNER"\],/.test(relationFn));
  const relations = tenant.slice(tenant.indexOf("export const getUserCenterRelations"), tenant.indexOf("export const getLiveSupport"));
  check("While a support session lives it is the admin's ONLY relation (no other branch resolves)",
    /if \(support\) return \[supportRelation\(support\)\];/.test(relations) && /current\.isPlatformAdmin/.test(relations));
  const context = tenant.slice(tenant.indexOf("export const getTenantContext"), tenant.indexOf("export const getTeacherContexts"));
  check("getTenantContext uses the support relation whatever the active-branch cookie says",
    context.indexOf("item.support") > -1 && context.indexOf("item.support") < context.indexOf("getActiveCenterId()"));
  const build = tenant.slice(tenant.indexOf("async function buildContext("), tenant.indexOf("export const getTenantContext"));
  check("A support context carries the session and reads as the branch's Owner does (isPlatformAdmin false)",
    /isPlatformAdmin: relation\.support \? false : user\.isPlatformAdmin/.test(build) && /support: relation\.support \?\? null/.test(build));

  // OWNER-equivalent: the role the context resolves holds what an Owner holds.
  // SEC-45: OWNER holds every non-platform action whatever rows exist — none here.
  const ownerGrants: PermissionGrants = {};
  const notHeld = PERMISSIONS.filter((permission) => permission !== "platform.manage" && !can("OWNER", permission, ownerGrants));
  check("The support role (OWNER) holds every centre action", notHeld.length === 0, notHeld.join(", "));
  check("…and nothing platform-wide (platform.manage stays the admin console's)", !can("OWNER", "platform.manage", ownerGrants));

  // Money writes are refused — a real writer, by direct call.
  const admin = await prisma.user.create({
    data: { firstName: "Support", lastName: "Admin", email: "permissions-check-y20-admin@kayedu.test", locale: "en", isPlatformAdmin: true },
  });
  const owner = await prisma.user.create({ data: { firstName: "Own", lastName: "Er", email: "permissions-check-y20-owner@kayedu.test", locale: "en" } });
  await prisma.membership.create({ data: scopedData(centerId, { userId: owner.id, role: "OWNER" as Role, joinedAt: new Date() }) });
  const { user: teacher } = await makeTeacher(centerId, "permissions-check-y20-teacher@kayedu.test", "Y20");
  const workbook = await prisma.$transaction((tx) =>
    createWorkbook(tx, {
      centerId,
      teacherId: teacher.id,
      actorUserId: owner.id,
      title: "Y20 workbook",
      price: 5000,
      centerShareType: "PERCENTAGE",
      centerShareValue: 10,
      classGroupId: null,
    }),
  );
  check("Fixture: a workbook to pay its teacher for", workbook.ok);
  if (!workbook.ok) return;
  const started = await startSupportSession(prisma, { actorUserId: admin.id, centerId, reason: "Permissions check" });
  check("Fixture: the admin opens the branch as support", started.ok);
  const pay = (actorUserId: string) =>
    prisma.$transaction((tx) =>
      payWorkbookTeacher(tx, { centerId, workbookId: workbook.workbookId, kind: "ADVANCE", amount: 1000, note: null, actorUserId }),
    );
  let refusal: unknown = null;
  try {
    await pay(admin.id);
  } catch (error) {
    refusal = error;
  }
  check("A money write by the support admin is refused in the data layer (supportReadOnlyMoney)", isSupportReadOnlyMoneyError(refusal), String(refusal));
  check("…and rolled back: no teacher payment was kept",
    (await prisma.workbookTeacherPayment.count({ where: { centerId, workbookId: workbook.workbookId } })) === 0);
  const ownerPaid = await pay(owner.id);
  check("The branch's own Owner pays as before", ownerPaid.ok);
  const otherBranch = await prisma.$transaction((tx) =>
    payWorkbookTeacher(tx, { centerId: otherCenterId, workbookId: workbook.workbookId, kind: "ADVANCE", amount: 1000, note: null, actorUserId: admin.id }),
  );
  check("The same workbook is not found from another branch (centerId isolation unchanged)", !otherBranch.ok && otherBranch.error === "notFound");
  await endSupportSession(prisma, { actorUserId: admin.id, reason: "EXIT" });

  // Every centre money action refuses before writing, with the message the screen shows.
  const moneyActions: Record<string, string[]> = {
    "app/[locale]/(center)/sessions/actions.ts": [
      "setAttendanceAction",
      "recordPaymentAction",
      "setSessionDiscountAction",
      "voidPaymentAction",
      "refundPaymentAction",
      // AA6 (T17, T21): a new cut, or every payment voided with new hours.
      "changeSessionHoursAction",
    ],
    "app/[locale]/(center)/reception/actions.ts": ["checkInAction"],
    // ADD8: a name with a payment. Without one it is no money, and support may add it.
    "app/[locale]/(center)/reception/fast/actions.ts": ["addFastNamesAction"],
    "app/[locale]/(center)/settlements/actions.ts": [
      "createSessionSettlementAction",
      "payAllForTeacherAction",
      "createPeriodSettlementAction",
      "approveSettlementAction",
      "paySettlementAction",
      "cancelSettlementAction",
    ],
    "app/[locale]/(center)/expenses/actions.ts": ["createExpenseAction", "voidExpenseAction"],
    "app/[locale]/(center)/workbooks/actions.ts": ["sellWorkbookAction", "voidWorkbookSaleAction", "payWorkbookTeacherAction"],
    // BUG1B: how a recorded amount was paid.
    "app/[locale]/(center)/method-correction-actions.ts": ["correctPaymentMethodAction"],
  };
  for (const [file, names] of Object.entries(moneyActions)) {
    const source = readSource(join(ROOT, file));
    for (const name of names) {
      const start = source.indexOf(`export async function ${name}(`);
      const end = source.indexOf("\nexport ", start + 10);
      const body = source.slice(start, end === -1 ? undefined : end);
      const refusal = body.indexOf("return SUPPORT_READ_ONLY_MONEY");
      const firstWrite = body.search(/\$transaction|runInTransaction\(/);
      check(`${name} refuses supportReadOnlyMoney before any write`, start > -1 && refusal > -1 && (firstWrite === -1 || refusal < firstWrite));
    }
  }
}

// ── 9. Y2: removing a former staff member, and the access notices ─────────

/** A staff member for part 9 — the user and the membership row. */
async function y2Member(centerId: string, tag: string, role: Role) {
  const user = await prisma.user.create({
    data: { firstName: tag, lastName: role, email: `permissions-check-${tag}@kayedu.test`, locale: "en" },
  });
  const membership = await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: tag, lastName: role }),
  });
  return { user, membership };
}

async function checkStaffRemoval(centerAId: string, centerBId: string) {
  console.log("\n9. Remove a staff member, and ACCESS_CHANGED (Y2)");
  const owner = await y2Member(centerAId, "y2-owner", "OWNER");
  const manager = await y2Member(centerAId, "y2-manager", "MANAGER");
  const target = await y2Member(centerAId, "y2-target", "RECEPTIONIST");
  await grantMembershipBranch(prisma, target.membership.id, centerBId, owner.user.id);

  // The actor's own resolution, as the app's `ctxCan` would answer it.
  const actorCan = async (centerId: string, role: Role) => {
    const grants = await loadPermissionGrants(prisma, centerId, role);
    return (permission: Permission) => can(role, permission, grants);
  };
  const ownerCan = await actorCan(centerAId, "OWNER");
  const managerCan = await actorCan(centerAId, "MANAGER");
  const remove = (membershipId: string, actorUserId: string, permit: (permission: Permission) => boolean, centerId = centerAId) =>
    removeStaffMembership(prisma, { centerId, membershipId, actorUserId, can: permit });

  const byManager = await remove(target.membership.id, manager.user.id, managerCan);
  check("Remove is refused for a non-owner (membership.role.assign is OWNER-only)", !byManager.ok && byManager.error === "forbidden");
  const whileActive = await remove(target.membership.id, owner.user.id, ownerCan);
  check("Remove is refused for an active member — deactivate first", !whileActive.ok && whileActive.error === "removeActive");
  const self = await remove(owner.membership.id, owner.user.id, ownerCan);
  check("Nobody removes their own row", !self.ok && self.error === "selfEdit");

  // Deactivating through the notice writer: the person hears it, for both branches they reached.
  await prisma.$transaction((tx) =>
    withAccessNotices(tx, target.user.id, () =>
      tx.membership.updateMany({ where: scopedWhere(centerAId, { id: target.membership.id }), data: { active: false } }),
    ),
  );
  const offNotices = await prisma.notification.findMany({ where: { userId: target.user.id, kind: "ACCESS_CHANGED" } });
  check(
    "Deactivating writes ACCESS_CHANGED 'removed' for every branch they reached (home + granted)",
    offNotices.length === 2 &&
      offNotices.every((row) => (row.payload as { access?: string }).access === "removed") &&
      new Set(offNotices.map((row) => row.centerId)).size === 2 &&
      offNotices.every((row) => (row.payload as { centerId?: string }).centerId === row.centerId),
    JSON.stringify(offNotices.map((row) => row.payload)),
  );

  const removed = await remove(target.membership.id, owner.user.id, ownerCan);
  const removedRow = await prisma.membership.findUniqueOrThrow({ where: { id: target.membership.id } });
  const grantsLeft = await prisma.membershipBranchGrant.count({ where: { membershipId: target.membership.id } });
  const removeAudit = await prisma.auditLog.findMany({ where: { action: "membership.remove", entityId: target.membership.id } });
  check(
    "An Owner removes a deactivated member: removedAt/removedBy set, the row kept, its branch grants gone",
    removed.ok && removedRow.removedAt !== null && removedRow.removedBy === owner.user.id && !removedRow.active && grantsLeft === 0,
  );
  check(
    "membership.remove is audited once, with ids only",
    removeAudit.length === 1 && removeAudit[0].actorUserId === owner.user.id && !JSON.stringify(removeAudit[0]).includes("@"),
  );
  const again = await remove(target.membership.id, owner.user.id, ownerCan);
  check("A removed row is not found to a second Remove", !again.ok && again.error === "notFound");

  const staffRead = await prisma.membership.findMany({ where: scopedWhere(centerAId, staffMembershipFilter()) });
  const staffCount = await prisma.membership.count({ where: scopedWhere(centerAId, staffMembershipFilter()) });
  check(
    "The staff list (Users & roles) no longer lists the removed member; the others stay",
    !staffRead.some((row) => row.id === target.membership.id) &&
      staffRead.some((row) => row.id === owner.membership.id) &&
      staffRead.some((row) => row.id === manager.membership.id) &&
      staffCount === staffRead.length,
  );
  const removedRelations = await resolveCenterRelations(prisma, target.user.id);
  check("A removed member reads nothing: no relation at the branch or the one it was granted", removedRelations.length === 0);
  const reactivateRefused = await prisma.membership
    .update({ where: { id: target.membership.id }, data: { active: true } })
    .then(() => false, () => true);
  check("The database refuses an active removed row (Membership_removed_inactive_check)", reactivateRefused);

  // The last Owner: branch B's only Owner row is inactive; the actor reaches B as A's Owner.
  const lastOwner = await y2Member(centerBId, "y2-last-owner", "OWNER");
  await prisma.membership.update({ where: { id: lastOwner.membership.id }, data: { active: false } });
  const lastRefused = await remove(lastOwner.membership.id, owner.user.id, await actorCan(centerBId, "OWNER"), centerBId);
  check("Remove is refused for the branch's last Owner", !lastRefused.ok && lastRefused.error === "lastOwner");
  const otherOwner = await y2Member(centerAId, "y2-other-owner", "OWNER");
  await prisma.membership.update({ where: { id: otherOwner.membership.id }, data: { active: false } });
  const ownerByOwner = await remove(otherOwner.membership.id, owner.user.id, ownerCan);
  check("An Owner removes another (deactivated) Owner while an active Owner remains", ownerByOwner.ok);

  // A re-invite: accepting reuses the same row — reactivated, no longer removed.
  const back = await prisma.$transaction((tx) =>
    acceptInvitationMembership(tx.membership, { userId: target.user.id, centerId: centerAId, role: "RECEPTIONIST" }),
  );
  const listedAgain = await prisma.membership.findMany({ where: scopedWhere(centerAId, staffMembershipFilter({ id: back.id })) });
  const backRelations = await resolveCenterRelations(prisma, target.user.id);
  check(
    "A re-invite reactivates the same row: active, removedAt and removedBy cleared, listed again (the unique stays)",
    back.id === target.membership.id &&
      back.active &&
      back.removedAt === null &&
      back.removedBy === null &&
      listedAgain.length === 1 &&
      backRelations.some((relation) => relation.center.id === centerAId) &&
      !backRelations.some((relation) => relation.center.id === centerBId),
  );

  // A role change writes the new role, and a change that alters no reach writes nothing.
  await prisma.$transaction((tx) =>
    withAccessNotices(tx, manager.user.id, () =>
      tx.membership.updateMany({ where: scopedWhere(centerAId, { id: manager.membership.id }), data: { role: "RECEPTIONIST" } }),
    ),
  );
  const demoted = await prisma.notification.findMany({ where: { userId: manager.user.id, kind: "ACCESS_CHANGED" } });
  await prisma.$transaction((tx) => withAccessNotices(tx, manager.user.id, async () => undefined));
  const unchanged = await prisma.notification.count({ where: { userId: manager.user.id, kind: "ACCESS_CHANGED" } });
  check(
    "A demotion writes one ACCESS_CHANGED with the new role; no change, no notice",
    demoted.length === 1 &&
      demoted[0].centerId === centerAId &&
      (demoted[0].payload as { access?: string }).access === "RECEPTIONIST" &&
      unchanged === 1,
  );
}

// ── Y11 (D-Y11 item 7): the two discount actions ──────────────────────────────

function checkDiscountPermissions() {
  console.log("");
  console.log("Y11 — payment.discount and session.discount");
  check(
    "Both actions are in the catalogue",
    PERMISSIONS.includes("payment.discount") && PERMISSIONS.includes("session.discount"),
  );
  check(
    "OWNER and MANAGER hold both in the provisioning baseline",
    (["OWNER", "MANAGER"] as const).every(
      (role) => DEFAULT_ROLE_GRANTS[role].includes("payment.discount") && DEFAULT_ROLE_GRANTS[role].includes("session.discount"),
    ),
  );
  check(
    "RECEPTIONIST and ACCOUNTANT hold neither by default",
    (["RECEPTIONIST", "ACCOUNTANT"] as const).every(
      (role) => !DEFAULT_ROLE_GRANTS[role].includes("payment.discount") && !DEFAULT_ROLE_GRANTS[role].includes("session.discount"),
    ),
  );
  check(
    "RECEPTIONIST can be granted payment.discount (an editable matrix cell that takes effect once stored)",
    editableActionsFor("RECEPTIONIST").includes("payment.discount") &&
      can("RECEPTIONIST", "payment.discount", { "payment.discount": true }) &&
      !can("RECEPTIONIST", "payment.discount", {}),
  );
  check(
    "TEACHER never sets a discount: both are above the ceiling, even with a stray stored row",
    !can("TEACHER", "payment.discount", { "payment.discount": true }) &&
      !can("TEACHER", "session.discount", { "session.discount": true }) &&
      !editableActionsFor("TEACHER").includes("payment.discount") &&
      !editableActionsFor("TEACHER").includes("session.discount") &&
      !DEFAULT_ROLE_GRANTS.TEACHER.includes("payment.discount"),
  );
  check(
    "OWNER holds both with zero stored rows",
    can("OWNER", "payment.discount", {}) && can("OWNER", "session.discount", {}),
  );
  const migration = readSource(join(ROOT, "prisma", "migrations", "20261201090000_y11_discounts", "migration.sql"));
  check(
    "The Y11 migration backfills OWNER and MANAGER rows for both actions on every BRANCH centre, keeping a centre's own row (static)",
    /'payment\.discount'/.test(migration) && /'session\.discount'/.test(migration) &&
      /\('OWNER'\), \('MANAGER'\)/.test(migration) && /c\."kind" = 'BRANCH'/.test(migration) &&
      /ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration),
  );
  const actions = readSource(join(ROOT, "app", "[locale]", "(center)", "sessions", "actions.ts"));
  const reception = readSource(join(ROOT, "app", "[locale]", "(center)", "reception", "actions.ts"));
  check(
    "Every discount write checks its action server-side: the roster's payment, the desk's check-in, the session-wide set/clear (static)",
    /discountNeedsPermission\(discount\.choice\) && !ctxCan\(ctx, "payment\.discount"\)/.test(actions) &&
      /discountNeedsPermission\(discount\) && !ctxCan\(ctx, "payment\.discount"\)/.test(reception) &&
      /if \(!ctxCan\(ctx, "session\.discount"\)\) return FORBIDDEN;/.test(actions),
  );
}

// ── AA14 (A1, D-AA14-21): Change hours and Overtime are their own action ─────

/** OLD -> NEW (listed): "Change hours and Overtime check session.manage" -> "check session.hours.change; RECEPTIONIST holds it by baseline". */
function checkHoursPermission() {
  console.log("");
  console.log("AA14 — session.hours.change");
  const action = "session.hours.change" as const;
  const holders = (Object.keys(DEFAULT_ROLE_GRANTS) as Role[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes(action)).sort();
  check("OWNER, MANAGER and RECEPTIONIST hold it by baseline; ACCOUNTANT and TEACHER do not", PERMISSIONS.includes(action) && holders.join() === "MANAGER,OWNER,RECEPTIONIST", holders.join());
  check(
    "TEACHER never holds it, even with a stray stored row; ACCOUNTANT can be granted it",
    !can("TEACHER", action, { [action]: true }) && !editableActionsFor("TEACHER").includes(action) && can("ACCOUNTANT", action, { [action]: true }) && !can("ACCOUNTANT", action, {}),
  );
  check(
    "A receptionist holds neither Manage sessions nor Void payment by baseline: once a session has payments the cut stays off for them",
    !DEFAULT_ROLE_GRANTS.RECEPTIONIST.includes("session.manage") && !DEFAULT_ROLE_GRANTS.RECEPTIONIST.includes("payment.void"),
  );
  const read = (...path: string[]) => readSource(join(ROOT, ...path));
  const actions = read("app", "[locale]", "(center)", "sessions", "actions.ts");
  const body = actions.slice(actions.indexOf("export async function changeSessionHoursAction"));
  const own = body.slice(0, body.indexOf("\nexport ", 1) === -1 ? undefined : body.indexOf("\nexport ", 1));
  check(
    "The action checks it server-side, before anything is read or written, and a new cut on recorded payments still needs payment.void",
    /if \(!ctxCan\(ctx, "session\.hours\.change"\)\) return FORBIDDEN;/.test(own) && !/ctxCan\(ctx, "session\.manage"\)/.test(own) && /mayVoidPayments: ctxCan\(ctx, "payment\.void"\)/.test(own),
  );
  check(
    "The session page's Change hours and the desk's Overtime show by the same action",
    /const canChangeHours = ctxCan\(ctx, "session\.hours\.change"\)/.test(read("app", "[locale]", "(center)", "sessions", "[id]", "page.tsx")) &&
      /hours: ctxCan\(ctx, "session\.hours\.change"\)/.test(read("app", "[locale]", "(center)", "reception", "page.tsx")),
  );
  const migration = read("prisma", "migrations", "20261224180000_aa14_hours_requests_search", "migration.sql");
  check(
    "The AA14 migration adds the three baseline rows at every BRANCH center and keeps a center's own row (static)",
    /'session\.hours\.change', true/.test(migration) && /\('OWNER'\), \('MANAGER'\), \('RECEPTIONIST'\)/.test(migration) && /c\."kind" = 'BRANCH'/.test(migration) &&
      /ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration) && !/UPDATE "PermissionGrant"|DELETE FROM "PermissionGrant"/.test(migration),
  );
  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read("messages", `${locale}.json`)) as { Settings: { permissions: { actions: Record<string, string> } } };
    check(`The matrix names it in ${locale}`, Boolean(messages.Settings.permissions.actions.session_hours_change));
  }
}

// ── ADD1 (D-ADD1-4): Check homework ─────────────────────────────────────────

/** OLD -> NEW (the ADD1 prompt): the permission lists gain "Check homework". */
function checkHomeworkPermission() {
  console.log("");
  console.log("ADD1 — homework.check");
  const action = "homework.check" as const;
  const holders = (Object.keys(DEFAULT_ROLE_GRANTS) as Role[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes(action)).sort();
  check("OWNER and MANAGER hold it by baseline, nobody else", PERMISSIONS.includes(action) && holders.join() === "MANAGER,OWNER", holders.join());
  check("RECEPTIONIST has the cell, off until an Owner switches it on", editableActionsFor("RECEPTIONIST").includes(action) && !can("RECEPTIONIST", action, {}) && can("RECEPTIONIST", action, { [action]: true }));
  check(
    "ACCOUNTANT and TEACHER never hold it, even with a stray stored row",
    (["ACCOUNTANT", "TEACHER"] as const).every((role) => !can(role, action, { [action]: true }) && !editableActionsFor(role).includes(action)),
  );
  const read = (...path: string[]) => readSource(join(ROOT, ...path));
  const actions = read("app", "[locale]", "(center)", "sessions", "homework-actions.ts");
  check("The staff action checks it server-side before anything is written", actions.indexOf('"homework.check"') > 0 && actions.indexOf('"homework.check"') < actions.indexOf("checkNotebookHomework(prisma"));
  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read("messages", `${locale}.json`)) as { Settings: { permissions: { actions: Record<string, string> } } };
    check(`The matrix names it in ${locale}`, Boolean(messages.Settings.permissions.actions.homework_check));
  }
}

// ── ADD3 (D-ADD3-1): Follow up with students ────────────────────────────────

/** OLD -> NEW (the ADD3 prompt): the permission lists and the center's menu gain "Follow up with students". */
function checkFollowUpPermission() {
  console.log("");
  console.log("ADD3 — student.followUp");
  const action = "student.followUp" as const;
  const holders = (Object.keys(DEFAULT_ROLE_GRANTS) as Role[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes(action)).sort();
  check("OWNER, MANAGER and RECEPTIONIST hold it by baseline, nobody else", PERMISSIONS.includes(action) && holders.join() === "MANAGER,OWNER,RECEPTIONIST", holders.join());
  check(
    "an Owner can switch it off for a Manager and a Receptionist",
    (["MANAGER", "RECEPTIONIST"] as const).every((role) => editableActionsFor(role).includes(action) && can(role, action, { [action]: true }) && !can(role, action, { [action]: false })),
  );
  check(
    "ACCOUNTANT and TEACHER never hold it, even with a stray stored row",
    (["ACCOUNTANT", "TEACHER"] as const).every((role) => !can(role, action, { [action]: true }) && !editableActionsFor(role).includes(action)),
  );
  const read = (...path: string[]) => readSource(join(ROOT, ...path));
  const actions = read("app", "[locale]", "(center)", "contact-actions.ts");
  check("Contacted checks it server-side before anything is written", actions.indexOf('"student.followUp"') > 0 && actions.indexOf('"student.followUp"') < actions.indexOf("markContacted(prisma"));
  check("a phone is read behind the permission that shows it on the student's page", actions.indexOf('"student.manage"') > 0 && actions.indexOf('"student.manage"') < actions.indexOf("contactCard(prisma"));
  check("the page and the menu ask for the same permission", read("app", "[locale]", "(center)", "follow-up", "page.tsx").includes('"student.followUp"') && CENTER_NAV.some((def) => def.labelKey === "followUp" && def.permission === action));
  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read("messages", `${locale}.json`)) as { Settings: { permissions: { actions: Record<string, string> } } };
    check(`The matrix names it in ${locale}`, Boolean(messages.Settings.permissions.actions.student_followUp));
  }
}

// ── Y13 (D-Y13 item 2): the four workbook actions ───────────────────────────

function checkWorkbookPermissions() {
  console.log("");
  console.log("Y13 — workbook.view, workbook.manage, workbook.sell, workbook.own.view");
  const actions = ["workbook.view", "workbook.manage", "workbook.sell", "workbook.own.view"] as const;
  check("All four are in the catalogue", actions.every((action) => PERMISSIONS.includes(action)));
  // The baseline counts, per action (Y13 OLD -> NEW: the baseline grew by these 10 rows).
  const holders = (action: Permission) =>
    (Object.keys(DEFAULT_ROLE_GRANTS) as Role[]).filter((role) => DEFAULT_ROLE_GRANTS[role].includes(action)).sort();
  check(
    "Baseline: view = OWNER, MANAGER, RECEPTIONIST, ACCOUNTANT; manage = OWNER, MANAGER; sell = OWNER, MANAGER, RECEPTIONIST; own.view = TEACHER",
    holders("workbook.view").join() === "ACCOUNTANT,MANAGER,OWNER,RECEPTIONIST" &&
      holders("workbook.manage").join() === "MANAGER,OWNER" &&
      holders("workbook.sell").join() === "MANAGER,OWNER,RECEPTIONIST" &&
      holders("workbook.own.view").join() === "TEACHER",
    actions.map((action) => `${action}: ${holders(action).join("/")}`).join("; "),
  );
  check(
    "ACCOUNTANT can be granted workbook.manage (an editable cell, off by default)",
    editableActionsFor("ACCOUNTANT").includes("workbook.manage") &&
      can("ACCOUNTANT", "workbook.manage", { "workbook.manage": true }) &&
      !can("ACCOUNTANT", "workbook.manage", {}),
  );
  check(
    "TEACHER never holds the centre's workbook actions, even with a stray stored row",
    (["workbook.view", "workbook.manage", "workbook.sell"] as const).every(
      (action) => !can("TEACHER", action, { [action]: true }) && !editableActionsFor("TEACHER").includes(action),
    ),
  );
  check(
    "workbook.own.view is the teacher's cell only: Owner-switchable for TEACHER, above every staff role's ceiling",
    editableActionsFor("TEACHER").includes("workbook.own.view") &&
      !can("TEACHER", "workbook.own.view", { "workbook.own.view": false }) &&
      (["MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const).every(
        (role) => !can(role, "workbook.own.view", { "workbook.own.view": true }) && !editableActionsFor(role).includes("workbook.own.view"),
      ),
  );
  const migration = readSource(join(ROOT, "prisma", "migrations", "20261201120000_y13_workbooks", "migration.sql"));
  check(
    "The Y13 migration backfills every baseline row of the four actions on every BRANCH centre, keeping a centre's own row (static)",
    [
      "('OWNER', 'workbook.view')", "('MANAGER', 'workbook.view')", "('RECEPTIONIST', 'workbook.view')", "('ACCOUNTANT', 'workbook.view')",
      "('OWNER', 'workbook.manage')", "('MANAGER', 'workbook.manage')",
      "('OWNER', 'workbook.sell')", "('MANAGER', 'workbook.sell')", "('RECEPTIONIST', 'workbook.sell')",
      "('TEACHER', 'workbook.own.view')",
    ].every((row) => migration.includes(row)) &&
      !migration.includes("('ACCOUNTANT', 'workbook.manage')") &&
      /c\."kind" = 'BRANCH'/.test(migration) &&
      /ON CONFLICT \("centerId", "role", "action"\) DO NOTHING/.test(migration),
  );
  check(
    "Nav: centre Workbooks shows on workbook.view (Money group); teacher Workbooks on workbook.own.view",
    CENTER_NAV.some((def) => def.labelKey === "workbooks" && def.permission === "workbook.view" && def.group === "money") &&
      TEACHER_NAV.some((def) => def.labelKey === "workbooks" && def.permission === "workbook.own.view"),
  );
  check(
    "The teacher's Workbooks item is hidden for a teacher with no workbook, kept for one with (withoutEmptyWorkbooks)",
    !withoutEmptyWorkbooks(navForExperience("teacher", "TEACHER", { "workbook.own.view": true }), false).some((item) => item.labelKey === "workbooks") &&
      withoutEmptyWorkbooks(navForExperience("teacher", "TEACHER", { "workbook.own.view": true }), true).some((item) => item.labelKey === "workbooks"),
  );
  // Z6 (D-Z06): delete is a workbook.manage write — no new action; the Sell
  // dialog's "one of the class's students?" lookup is workbook.sell's.
  const workbookActions = readSource(join(ROOT, "app", "[locale]", "(center)", "workbooks", "actions.ts"));
  const gateOf = (name: string) =>
    workbookActions.slice(workbookActions.indexOf(`export async function ${name}(`)).match(/actionScope\("([^"]+)"\)/)?.[1];
  check(
    "Z6: deleting a workbook checks workbook.manage, the buyer lookup workbook.sell, and the catalogue gains no action (static)",
    gateOf("deleteWorkbookAction") === "workbook.manage" &&
      gateOf("checkWorkbookBuyerAction") === "workbook.sell" &&
      !(PERMISSIONS as readonly string[]).some((action) => action === "workbook.delete" || action === "workbook.buyer"),
  );
  // Z7 (D-Z07 item 6): codes reuse the workbook actions — no new matrix action. Its
  // code-text actions check was deleted with approval at AA13 (item 11): AA8 removed them.
  // AA8 (D-AA8-3, D-AA8-5): "Sell at" is a workbook.manage write; codes have no actions of their own any more.
  check(
    "AA8: Sell at checks workbook.manage, a code card's sale and void workbook.sell, the code-text actions are gone, and the catalogue gains no action (static)",
    gateOf("setWorkbookSellAtAction") === "workbook.manage" &&
      gateOf("sellWorkbookAction") === "workbook.sell" &&
      gateOf("voidWorkbookSaleAction") === "workbook.sell" &&
      !/export async function (addWorkbookCodesAction|removeWorkbookCodesAction)\(/.test(workbookActions) &&
      !(PERMISSIONS as readonly string[]).some((action) => action.startsWith("code") || action.startsWith("workbook.sellAt")),
  );
  check(
    "Z7: nav — centre Codes on workbook.view (Money group), teacher Codes on workbook.own.view",
    CENTER_NAV.some((def) => def.labelKey === "codes" && def.permission === "workbook.view" && def.group === "money") &&
      TEACHER_NAV.some((def) => def.labelKey === "codes" && def.permission === "workbook.own.view"),
  );
  check(
    "Z7: the teacher's Codes item goes with Workbooks — hidden with no product of the ledger, kept with one (withoutEmptyWorkbooks)",
    !withoutEmptyWorkbooks(navForExperience("teacher", "TEACHER", { "workbook.own.view": true }), false).some((item) => item.labelKey === "codes") &&
      withoutEmptyWorkbooks(navForExperience("teacher", "TEACHER", { "workbook.own.view": true }), true).some((item) => item.labelKey === "codes"),
  );
  // AA8 (T48, D-AA8-10), renamed with approval at AA13 (item 12): the teacher's
  // page asks the permission of an account with no workspace only.
  const teacherCodes = readSource(join(ROOT, "app", "[locale]", "(teacher)", "teacher", "codes", "page.tsx"));
  const teacherProducts = readSource(join(ROOT, "app", "[locale]", "(teacher)", "teacher", "workbooks", "load-products.ts"));
  check(
    "Z7, AA8: the teacher's Codes page asks workbook.own.view of a teacher with no workspace; a workspace owner opens it without, and sees only their own workspaces' products there (and the /codes pages check workbook.view) (static)",
    /requirePermission\(ctx, "workbook\.view"\)/.test(readSource(join(ROOT, "app", "[locale]", "(center)", "codes", "page.tsx"))) &&
      /requirePermission\(ctx, "workbook\.view"\)/.test(readSource(join(ROOT, "app", "[locale]", "(center)", "codes", "[id]", "page.tsx"))) &&
      /if \(!ctxCan\(ctx, "workbook\.own\.view"\) && !\(await ownsAnyWorkspace\(prisma, scope\.user\.id\)\)\) \{\s*await requirePermission\(ctx, "workbook\.own\.view"\);/.test(teacherCodes),
  );
  check(
    "AA13: the branch half of that read still needs the grant — the loader skips a branch where workbook.own.view is denied, and reads no other branch (static)",
    /loadTeacherProducts\(await searchParams, \{ kind: "CODE" \}\)/.test(teacherCodes) &&
      /const granting = scope\.inView\.filter\(\(ctx\) => ctxCan\(ctx, "workbook\.own\.view"\)\);/.test(teacherProducts) &&
      /const branchPlaces: EarningsSource\[\] = granting\.map\(/.test(teacherProducts) &&
      /const allPlaces = \[\.\.\.branchPlaces, \.\.\.workspacePlaces\];/.test(teacherProducts) &&
      (teacherProducts.match(/scope\.inView/g) ?? []).length === 1,
  );
}

// ── 8. U5: no centre role holds any branch action (replaces F1's owner self-serve) ──

function checkBranchCreatePermission() {
  console.log("\n8. U5 — no centre role can create a branch (organization.branch.create removed)");
  const allOpen = Object.fromEntries(PERMISSIONS.map((permission) => [permission, true])) as Record<Permission, boolean>;
  check(
    "organization.branch.create is not in the permission catalogue, so no role — Owner included — can hold it",
    !(PERMISSIONS as readonly string[]).includes("organization.branch.create"),
  );
  check(
    "No permission any centre role can hold creates, edits, pauses or deletes a branch — with every matrix cell open",
    (["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER"] as const).every((role) =>
      PERMISSIONS.filter((permission) => can(role, permission, allOpen)).every(
        (permission) => !/^organization\.|^branch\./.test(permission),
      ),
    ) &&
      MATRIX_ROLES.every((role) => editableActionsFor(role).every((action) => !action.startsWith("organization."))) &&
      Object.values(DEFAULT_ROLE_GRANTS).every((actions) => actions.every((action) => !action.startsWith("organization."))),
  );

  // No centre screen or action exists to call (P1: the page gate is the authority).
  const read = (...segments: string[]) => readSource(join(ROOT, ...segments));
  const layout = read("app", "[locale]", "(center)", "settings", "layout.tsx").replace(/\/\/.*$/gm, "");
  check(
    "Settings → Branches is gone: no page, no actions, no sub-nav item (static)",
    !existsSync(join(ROOT, "app", "[locale]", "(center)", "settings", "branches")) &&
      !/centerSettingsBranches|organization\.branch/.test(layout) &&
      !/centerSettingsBranches/.test(read("lib", "routes.ts")),
  );

  // One provisioning path per kind (P1, F1; W8a W-C7, D-W38): every way a
  // branch is born goes through provisionBranch, and a PERSONAL workspace
  // through createPersonalWorkspace — the only two `center.create` calls in
  // lib/db/platform.ts. Only the latter creates a PERSONAL centre, and it
  // never provisions the baseline.
  // W8a old → new (the W8a prompt's allowed change): "exactly one center.create,
  // inside provisionBranch" → "exactly two: provisionBranch and
  // createPersonalWorkspace, and only the latter creates a PERSONAL centre
  // without the baseline".
  const platform = read("lib", "db", "platform.ts");
  const centerCreates = platform.match(/\.center\.create\(/g) ?? [];
  const bodyOf = (name: string) => {
    const start = platform.indexOf(`export async function ${name}(`);
    if (start < 0) return "";
    const next = platform.indexOf("\nexport ", start + 1);
    return platform.slice(start, next < 0 ? undefined : next);
  };
  const branchBody = bodyOf("provisionBranch");
  const workspaceBody = bodyOf("createPersonalWorkspace");
  check(
    "lib/db/platform.ts has exactly two center.create — provisionBranch (with provisionCenterBaseline) and createPersonalWorkspace (static)",
    centerCreates.length === 2 &&
      (branchBody.match(/\.center\.create\(/g) ?? []).length === 1 &&
      (workspaceBody.match(/\.center\.create\(/g) ?? []).length === 1 &&
      /\.center\.create\([\s\S]{0,1200}provisionCenterBaseline\(tx, created\.id\)/.test(branchBody),
  );
  // W8c old → new (approved in the W8c prompt): the forbidden list no longer
  // matches any "paymentMethod" text — a workspace now writes one hidden Cash
  // method (D-W40 item 2) — but still fails on the baseline, a grant, or the
  // baseline's three default methods by any of their helpers, and allows at
  // most that one method row.
  check(
    "Only createPersonalWorkspace creates a PERSONAL centre, and it never provisions the baseline (static)",
    /kind:\s*"PERSONAL"/.test(workspaceBody) &&
      !/provisionCenterBaseline\(|permissionGrant|defaultPaymentMethodRows|ensureDefaultPaymentMethods|DEFAULT_PAYMENT_METHOD_NAMES/i.test(workspaceBody) &&
      (workspaceBody.match(/centerPaymentMethod\.create(Many)?\(/g) ?? []).length <= 1 &&
      !/centerPaymentMethod\.createMany\(/.test(workspaceBody) &&
      !/kind:\s*"PERSONAL"/.test(platform.replace(workspaceBody, "")),
  );
  check(
    "createCenterWithSettings and addBranchToOrganization both create through provisionBranch (static)",
    /export async function createCenterWithSettings[\s\S]*?return provisionBranch\(tx,/.test(platform) &&
      /export async function addBranchToOrganization[\s\S]*?await provisionBranch\(tx,/.test(platform),
  );
}

// ── 7. P1: the provisioning baseline and the nav it unlocks ─────────────────

/**
 * What each role is meant to see in the sidebar of a centre that works — the
 * shared hand-written oracle (scripts/lib/expected-nav.ts). Y13 OLD -> NEW
 * (allowed): the list moved there and gained "workbooks" for all four roles.
 */
const EXPECTED_NAV: Record<"OWNER" | "MANAGER" | "RECEPTIONIST" | "ACCOUNTANT", string[]> = EXPECTED_CENTER_NAV;

async function navFor(centerId: string, userId: string, role: Role): Promise<string[]> {
  const relations = await resolveCenterRelations(prisma, userId);
  const relation = relations.find((item) => item.center.id === centerId);
  if (!relation) return ["(no relation)"];
  const experience = role === "TEACHER" ? "teacher" : "center";
  const resolved = roleForExperience(relation, experience) as Role;
  const grants = await loadPermissionGrants(prisma, centerId, resolved);
  return navForExperience(experience, resolved, grants).map((item) => item.labelKey);
}

async function staffMember(centerId: string, tag: string, role: Role) {
  const user = await prisma.user.create({
    data: { firstName: tag, lastName: role, email: `permissions-check-p1-${tag}-${role.toLowerCase()}@kayedu.test`, locale: "en" },
  });
  await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: tag, lastName: role }),
  });
  return user;
}

async function checkProvisioningBaseline() {
  console.log("\n7. P1 — the provisioning baseline and the nav it unlocks");
  const expectedRows = baselineGrantKeys().length;

  // (a) Super Admin provisioning, end to end.
  const created = await createCenterWithSettings(prisma, {
    name: `${P1_ORG_PREFIX} Admin`,
    slug: SLUG_P1_ADMIN,
    themeColor: "#2563EB",
    invite: {
      email: "permissions-check-p1-invite@kayedu.test",
      token: "permissions-check-p1-token",
      invitedBy: "permissions-check",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  if (!created.ok) throw new Error(`createCenterWithSettings: ${created.error}`);
  const adminGaps = await centerBaselineGaps(prisma, created.center.id);
  check(
    `createCenterWithSettings yields the full baseline (settings + ${expectedRows} grant rows + payment methods)`,
    hasFullBaseline(adminGaps) &&
      (await prisma.permissionGrant.count({ where: { centerId: created.center.id } })) === expectedRows,
    JSON.stringify({ missing: adminGaps.missingGrants.length, settings: adminGaps.missingSettings, methods: adminGaps.activePaymentMethods }),
  );

  // (b) The function itself, the way the seed uses it — on a bare centre.
  const org = await prisma.organization.create({ data: { name: `${P1_ORG_PREFIX} Seed` } });
  const seeded = await prisma.center.create({ data: { slug: SLUG_P1_SEED, name: "Permissions Check P1 Seed", organizationId: org.id } });
  const report = await prisma.$transaction((tx) => provisionCenterBaseline(tx, seeded.id));
  check(
    "provisionCenterBaseline on a bare centre creates settings, every baseline grant row and the default payment methods",
    report.settingsCreated && report.grantsCreated === expectedRows && report.paymentMethodsCreated === 3,
    JSON.stringify(report),
  );
  check("…and the centre then has no baseline gap", hasFullBaseline(await centerBaselineGaps(prisma, seeded.id)));

  // Idempotent, and never undoes a deliberate change an Owner made.
  await savePermissionGrants(prisma, seeded.id, [{ role: "RECEPTIONIST", action: "student.manage", allowed: false }]);
  const again = await prisma.$transaction((tx) => provisionCenterBaseline(tx, seeded.id));
  const stillOff = await loadPermissionGrants(prisma, seeded.id, "RECEPTIONIST");
  check(
    "Running it again creates nothing and does not flip a grant an Owner switched off",
    !again.settingsCreated && again.grantsCreated === 0 && again.paymentMethodsCreated === 0 && stillOff["student.manage"] === false,
    JSON.stringify(again),
  );
  await savePermissionGrants(prisma, seeded.id, [{ role: "RECEPTIONIST", action: "student.manage", allowed: true }]);
  check(
    "A switched-off baseline action is a configuration, not a gap",
    hasFullBaseline(await centerBaselineGaps(prisma, seeded.id)),
  );

  // (c) Static: every centre-creating path goes through the one function.
  const platformSource = readSource(join(ROOT, "lib", "db", "platform.ts"));
  const seedSource = readSource(join(ROOT, "prisma", "seed.ts"));
  check(
    "createCenterWithSettings calls provisionCenterBaseline (static)",
    /provisionCenterBaseline\(/.test(platformSource) && /from "\.\/provision\.ts"/.test(platformSource),
  );
  check("prisma/seed.ts calls provisionCenterBaseline (static)", /provisionCenterBaseline\(/.test(seedSource));
  check(
    "Neither re-implements the baseline — no DEFAULT_ROLE_GRANTS or permission-grant write of their own (static)",
    !/DEFAULT_ROLE_GRANTS|permissionGrants:|permissionGrant\.create/.test(platformSource) &&
      !/DEFAULT_ROLE_GRANTS|permissionGrants:|permissionGrant\.create/.test(seedSource),
  );
  check(
    "createCenterWithSettings no longer builds the settings row or payment methods itself (static)",
    !/settings:\s*\{|paymentMethods:\s*\{|defaultPaymentMethodRows/.test(platformSource),
  );

  // (d) The nav a freshly provisioned centre gives each role — through the
  // shell's own functions (relation resolution → grant load → navForExperience).
  const owner = await staffMember(created.center.id, "adm", "OWNER");
  const manager = await staffMember(created.center.id, "adm", "MANAGER");
  const receptionist = await staffMember(created.center.id, "adm", "RECEPTIONIST");
  const accountant = await staffMember(created.center.id, "adm", "ACCOUNTANT");
  const teacher = await staffMember(created.center.id, "adm", "TEACHER");
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => value === b[i]);
  for (const [label, user, role] of [
    ["owner", owner, "OWNER"],
    ["manager", manager, "MANAGER"],
    ["receptionist", receptionist, "RECEPTIONIST"],
    ["accountant", accountant, "ACCOUNTANT"],
  ] as const) {
    const nav = await navFor(created.center.id, user.id, role);
    check(
      `A freshly provisioned centre: its ${label} sees ${EXPECTED_NAV[role].length} nav items`,
      same(nav, EXPECTED_NAV[role]),
      `got [${nav.join(", ")}]`,
    );
  }
  const teacherNav = await navFor(created.center.id, teacher.id, "TEACHER");
  check("A freshly provisioned centre: its teacher sees the teacher nav", same(teacherNav, EXPECTED_TEACHER_NAV), `got [${teacherNav.join(", ")}]`);

  // X1: the assistant shell nav of the two seeded cases, through the real
  // assistantNavItems on a synthetic teacher — one branch with the baseline
  // TEACHER cells (trusted) and one PERSONAL workspace — against the
  // hand-written oracle (scripts/lib/expected-nav.ts). No database.
  const baselineTeacherCells: PermissionGrants = Object.fromEntries(DEFAULT_ROLE_GRANTS.TEACHER.map((permission) => [permission, true]));
  const syntheticBranch: AssistantActingBranch = {
    centerId: "x1-branch",
    centerName: "Branch",
    teacherMembershipId: "x1-membership",
    isTrustedTeacher: true,
    teacherGrants: baselineTeacherCells,
    settings: {} as AssistantActingBranch["settings"],
  };
  const assistantNavCases: [string, readonly AssistantPermission[], readonly string[]][] = [
    ["FULL", PRESET_PERMISSIONS.FULL, EXPECTED_ASSISTANT_NAV.FULL],
    // Hand-written: the seed's custom check-in assistant (CO_TEACHER cut down).
    ["custom check-in + payments", ["checkin.workspace", "payments.workspace"], EXPECTED_ASSISTANT_NAV.CHECKIN],
  ];
  for (const [label, grants, expected] of assistantNavCases) {
    const labels = assistantNavItems("x1-teacher", {
      grants: [...grants],
      branches: [syntheticBranch],
      workspaces: [{ centerId: "x1-workspace", centerName: "Workspace", teacherMembershipId: "x1-ws-membership", archivedAt: null, timezone: "Africa/Cairo" }],
    }).map((item) => item.labelKey);
    check(`The assistant nav (${label}) is the hand-written expected list`, same(labels, [...expected]), `got [${labels.join(", ")}]`);
  }

  // The seed's path gives the same answer as the admin path.
  const seedOwner = await staffMember(seeded.id, "seed", "OWNER");
  const seedRecep = await staffMember(seeded.id, "seed", "RECEPTIONIST");
  check(
    "The seed's path gives the same owner and receptionist nav as Super Admin provisioning",
    same(await navFor(seeded.id, seedOwner.id, "OWNER"), EXPECTED_NAV.OWNER) &&
      same(await navFor(seeded.id, seedRecep.id, "RECEPTIONIST"), EXPECTED_NAV.RECEPTIONIST),
  );

  // The regression P1 found — a centre with no baseline left its Owner nothing
  // but the ungated Dashboard — is closed for OWNER at the root since SEC-2a
  // (SEC-45): OWNER holds every non-platform action whatever rows exist, so a
  // missing baseline can no longer lock an Owner out. (Was: "…shows its Owner
  // only the Dashboard".) The other roles stay deny-by-default — the gaps
  // check below still reports every missing row.
  const bareOrg = await prisma.organization.create({ data: { name: `${P1_ORG_PREFIX} Bare` } });
  const bare = await prisma.center.create({ data: { slug: SLUG_P1_BARE, name: "Permissions Check P1 Bare", organizationId: bareOrg.id } });
  const bareOwner = await staffMember(bare.id, "bare", "OWNER");
  check(
    "SEC-45: a centre created WITHOUT the baseline still gives its Owner the full Owner nav",
    same(await navFor(bare.id, bareOwner.id, "OWNER"), EXPECTED_NAV.OWNER),
  );
  check("…and centerBaselineGaps reports every baseline row missing", (await centerBaselineGaps(prisma, bare.id)).missingGrants.length === expectedRows);

  // (f) P1b: every nav item's permission is in the provisioning baseline of
  // every role the hand-written expected nav says should see it — so a new nav
  // item (or a renamed permission) cannot ship without its baseline row. The
  // expected nav is the "meant to see" list; DEFAULT_ROLE_GRANTS is what
  // provisionCenterBaseline writes. OWNER passes `can()` regardless of rows
  // (SEC-45), so the baseline — not can() — is what must be checked for it.
  const navPermission = new Map<string, Permission | undefined>(CENTER_NAV.map((def) => [def.labelKey, def.permission]));
  for (const role of ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"] as const) {
    const unbacked = EXPECTED_NAV[role].filter((key) => {
      const permission = navPermission.get(key);
      return permission !== undefined && !DEFAULT_ROLE_GRANTS[role].includes(permission);
    });
    const unknown = EXPECTED_NAV[role].filter((key) => !navPermission.has(key));
    check(
      `Every nav item ${role} is meant to see is in ${role}'s provisioning baseline`,
      unbacked.length === 0 && unknown.length === 0,
      [...unbacked.map((key) => `${key}:${navPermission.get(key)}`), ...unknown.map((key) => `${key}:(no such nav item)`)].join(", "),
    );
  }
  check(
    "Every centre nav item is listed in OWNER's and MANAGER's expected nav",
    same(EXPECTED_NAV.OWNER, CENTER_NAV.map((def) => def.labelKey)) && same(EXPECTED_NAV.MANAGER, CENTER_NAV.map((def) => def.labelKey)),
  );
  const teacherUnbacked = TEACHER_NAV.filter((def) => def.permission && !DEFAULT_ROLE_GRANTS.TEACHER.includes(def.permission)).map((def) => def.labelKey);
  check("Every teacher nav item's permission is in TEACHER's provisioning baseline", teacherUnbacked.length === 0, teacherUnbacked.join(", "));

  // (e) The page gate is the authority: each nav item's permission is exactly
  // the one its page asserts.
  for (const [experience, defs] of [["center", CENTER_NAV], ["teacher", TEACHER_NAV]] as const) {
    const differing = defs.filter((def) => {
      // UI2 (D-UI2-4), OLD -> NEW: the teacher's Approvals page opens for any
      // teacher, and without the permission shows only their own requests —
      // asserted by itself just below, so it is not compared here.
      if (experience === "teacher" && def.href === ROUTES.teacherApprovals) return false;
      const page = pageGateFor(experience, def.href);
      return page.found && page.permission !== (def.permission ?? null);
    });
    check(
      `Every ${experience} nav item shows on exactly its page's permission`,
      differing.length === 0,
      differing.map((def) => `${def.href}: nav=${def.permission ?? "-"}`).join("; "),
    );
    const unresolved = defs.filter((def) => !pageGateFor(experience, def.href).found);
    check(`Every ${experience} nav item has a page file to compare against`, unresolved.length === 0, unresolved.map((d) => d.href).join(", "));
  }

  // UI2 (D-UI2-4), OLD -> NEW: "the page needs the same permission as its menu
  // item" -> "any teacher may open it, and without that permission sees only
  // their own requests" (AA14, U4). Every read of a student's request comes
  // after the permission.
  const approvalsFile = pageFileFor("teacher", ROUTES.teacherApprovals);
  const approvals = approvalsFile ? readSource(approvalsFile).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "") : "";
  const withoutGrant = approvals.slice(approvals.indexOf("if (granting.length === 0) {"), approvals.indexOf("await requirePermission(granting[0]"));
  const firstRead = approvals.search(/scoped\(branch\)|getPendingTeacherApprovalCounts\(branch\)|\.listPending/);
  const gateAt = approvals.indexOf('await requirePermission(granting[0], "reservation.manage.own")');
  check(
    "/teacher/approvals: only branches that grant reservation.manage.own are read, and only after it is required",
    /const granting = scope\.inView\.filter\(\(branch\) => ctxCan\(branch, "reservation\.manage\.own"\)\)/.test(approvals) &&
      /branchesInView\(\{ \.\.\.scope, inView: granting \}/.test(approvals) &&
      gateAt > 0 && firstRead > gateAt &&
      TEACHER_NAV.find((def) => def.href === ROUTES.teacherApprovals)?.permission === "reservation.manage.own",
  );
  check(
    "/teacher/approvals: without the permission it returns the teacher's own requests and nothing else",
    /<OwnPendingRequests teacherUserId=\{scope\.user\.id\} \/>/.test(withoutGrant) &&
      /return \(/.test(withoutGrant) &&
      !/scoped\(|prisma|listPending|ApprovalCounts/.test(withoutGrant),
  );
  const mine = await staffMember(seeded.id, "own-requests", "TEACHER");
  const theirs = await staffMember(seeded.id, "other-requests", "TEACHER");
  for (const [centerId, requestedBy] of [[seeded.id, mine.id], [seeded.id, theirs.id], [bare.id, theirs.id]]) {
    const payload = { dayOfWeek: 1, startTime: "16:00", endTime: "18:00", capacity: 10 };
    const at = new Date();
    // One waiting for the branch, one the branch changed and the teacher has still to answer.
    await prisma.changeRequest.create({ data: scopedData(centerId, { type: "NEW_CLASS" as const, requestedBy, payload }) });
    await prisma.changeRequest.create({
      data: scopedData(centerId, {
        type: "NEW_CLASS" as const,
        requestedBy,
        payload,
        status: "AWAITING_TEACHER" as const,
        counterPayload: payload,
        counterBy: seedOwner.id,
        counterAt: at,
        confirmBy: new Date(at.getTime() + 24 * 60 * 60 * 1000),
      }),
    });
  }
  const listed = await ownPendingRequests(prisma, mine.id);
  check(
    "/teacher/approvals: another teacher's request is never returned",
    listed.length === 2 && listed.every((row) => row.requestedBy === mine.id),
    JSON.stringify(listed.map((row) => [row.status, row.requestedBy === mine.id])),
  );
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} permissions check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll permissions checks passed.");
  });
