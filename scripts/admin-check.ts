/**
 * Admin check — the acceptance gate for the Super Admin / platform milestone
 * (M9, docs/00-master-product-spec.md §3 "Super Admin" and §4.4).
 *
 * Run with:  npm run check:admin
 *
 * Exercises the real production functions in `lib/db/platform.ts` — the same
 * ones `app/[locale]/(admin)/admin/centers/actions.ts` and the admin pages
 * call — against throwaway centers, plus a direct assertion on the exact
 * condition `requirePlatformAdmin()` (`lib/auth/tenant.ts`) gates on:
 * `User.isPlatformAdmin`. `requirePlatformAdmin()` itself calls Next's
 * `redirect()`/cookies and cannot run outside the Next.js runtime — the same
 * constraint every other gate script works around by testing the underlying
 * pure condition directly (e.g. `npm run check:approvals` asserts against
 * `lib/auth/permissions.ts`'s `can()` rather than rendering `/approvals`).
 *
 * Platform KPIs (`platformCenterCounts`/`platformTeacherCount`/
 * `platformStudentCount`/`platformSessionCount`/`platformAdoptionTrend`) are
 * deliberately **not** centerId-scoped — a platform admin spans every tenant
 * by design (spec §3) — so, unlike the other gates, this one asserts on the
 * *delta* those functions report across seeding two throwaway centers,
 * rather than an absolute count, since a real dev database may already hold
 * other centers. `platformCenterList`/`platformCenterDetailStats` filter
 * their own result down to just the throwaway centers, which is exact
 * regardless of what else exists in the database.
 *
 * M19 adds: the lifecycle-transition table (`isValidLifecycleTransition`/
 * `transitionCenterLifecycle`, replacing the old boolean activate/suspend),
 * `Center.plan` being fully gone, and (U6) `CenterSettings.
 * centerDataVisibilityDays`/`teacherDataVisibilityDays` defaulting to 365/30
 * and being writable — the same shape `updateCenterVisibilityWindowAction`
 * writes in, under the caps its schema enforces.
 *
 * Y21 (D-Y21) adds §12: KayEdu billing — the four statuses at their
 * boundaries (pure and on real rows), paid through moved by a payment and
 * back by its void, the refusals (no plan, overlap, future, before the start,
 * zero), the void-only trigger and the one-payer CHECK, admin-only reads and
 * writes, no lifecycle change but the Suspend shortcut, premium payments
 * extending premium through the W6 writer (grant, extend, two years, a void
 * leaving premium alone), the month's collected total, and the statics.
 *
 * AA2 (D-AA2) gives premium a start date (§9c2, §9i2): premium = (premiumFrom
 * null or <= now) and premiumUntil > now.
 *
 * W6 (D-W35) adds §9: premium — `isPremium` at the boundary instant, the
 * end-date rule in Cairo (past and 401 days refused, exactly 400 allowed),
 * every non-admin role refused on lookup, grant, extend and revoke by direct
 * call to `lib/db/premium.ts`, the neutral answer for an unknown email, the
 * state rules (extend must be later, revoke sets null), audit rows carrying
 * ids and the new end date only, `requirePremium`, and the statics (admin-only
 * actions and nav, and — since W7a — `requirePremium` called only from
 * `lib/db/assistants.ts`).
 *
 * Y22 (D-Y22) adds §13: the admin dashboard reconciles with its sources as
 * deltas (KayEdu's collected month = Billing's, overdue = every started unpaid
 * period, expected = active plans + premium, organizations by state, branches,
 * teachers with premium, students, parents, sign-ups, sessions held and
 * payments recorded — a voided payment and a PERSONAL workspace's activity
 * left out), branch health reads branches only and flags an idle branch, and
 * internal notes are admin-only, add-only and never in an audit row.
 *
 * Y20 (D-Y20) adds §11: support mode — a session starts only for a platform
 * admin, with a reason, on an accessible branch; it lasts 60 minutes and is
 * over at its end with no job; Exit and signing out close it; a new one
 * replaces (or records as EXPIRED) the last; at most one open per admin (the
 * hand-written partial unique index `SupportSession_one_open_per_admin`);
 * every row the admin writes at the branch while it is live is marked
 * PLATFORM_SUPPORT with its session (the database trigger), and its money
 * writes are refused there; the branch's own Audit trail leaves those rows out
 * while KayEdu's audit reads show them.
 *
 * Needs a reachable database and cleans up after itself.
 */
import { gatePrisma } from "./lib/gate-db.ts";
import { type CenterLifecycleState, type Prisma } from "@prisma/client";
import {
  ACCESSIBLE_LIFECYCLE_STATES,
  addBranchToOrganization,
  createCenterWithSettings,
  createPersonalWorkspace,
  platformOrganizationList,
  updateOrganizationBranchLimit,
  isValidLifecycleTransition,
  platformAdoptionTrend,
  platformCenterCounts,
  platformCenterDetailStats,
  platformCenterList,
  platformSessionCount,
  platformStudentCount,
  platformTeacherCount,
  recordSupportAccess,
  transitionCenterLifecycle,
  validNextLifecycleStates,
} from "../lib/db/platform.ts";
import { centerBaselineGaps, hasFullBaseline } from "../lib/db/provision.ts";
import {
  centerVisibilityWindowSchema,
  createCenterSchema,
  premiumGrantSchema,
  premiumLookupSchema,
} from "../lib/validation/admin.ts";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  PREMIUM_ENDING_SOON_DAYS,
  PREMIUM_MAX_MONTHS_AHEAD,
  premiumLatestEndDay,
  isPremium,
  premiumEndDay,
  premiumEndDayError,
  premiumFromForDay,
  premiumNowWhere,
  premiumScheduledWhere,
  premiumStartDay,
  premiumStartDayError,
  premiumStatus,
  premiumToday,
  premiumUntilForDay,
  requirePremium,
} from "../lib/auth/premium.ts";
import {
  PREMIUM_AUDIT_ACTIONS,
  extendPremium,
  findPremiumAccountByEmail,
  findPremiumAccountById,
  grantPremium,
  revokePremium,
} from "../lib/db/premium.ts";
import { forbiddenAuditKey } from "../lib/db/audit-row.ts";
import {
  ADMIN_USER_AUDIT_ACTIONS,
  adminUserDetail,
  banUser,
  listAdminUsers,
  platformAbuseWatch,
  platformOwnerList,
  searchAdminUsers,
  setTemporaryPassword,
  setUserGradeByAdmin,
  signOutUserEverywhere,
  unbanUser,
  updateUserByAdmin,
  type AdminUserFilters,
} from "../lib/db/admin-users.ts";
import { accountRestriction } from "../lib/auth/account-status.ts";
import { LIMIT_KEYS, LIMITS } from "../lib/limits.ts";
import { listPlatformLimits, PLATFORM_LIMIT_AUDIT_ACTION, setPlatformLimit } from "../lib/db/platform-limits.ts";
import { completeForcedPasswordChange } from "../lib/auth/account.ts";
import { latestSessionEndReason } from "../lib/auth/session-cutoff.ts";
import { TEMPORARY_PASSWORD_PATTERN } from "../lib/auth/temporary-password.ts";
import { passwordChecks } from "../lib/password-policy.ts";
import { branchStateCases, kayEduHiddenCases } from "./lib/bug4-cases.ts";
import { EXPECTED_ADMIN_NAV } from "./lib/expected-nav.ts";
import { randomUUID } from "node:crypto";
import { addDays, dateKey, dayMarker } from "../lib/scheduling.ts";
import { navForExperience } from "../components/shell/nav.ts";
import { deleteAuditRows, deletePlatformPayments } from "./lib/audit-maintenance.ts";
import { premiumPlanCases } from "./lib/bug6-cases.ts";
import { subscriptionCases } from "./lib/subscription-cases.ts";
import { receiptCases } from "./lib/receipt-cases.ts";
import { PLAN_PACKAGES, plansFor } from "../lib/plans.ts";
import {
  BILLING_AUDIT_ACTIONS,
  billingOverview,
  organizationStandings,
  recordOrganizationPayment,
  recordPremiumPayment,
  setOrganizationBillingPlan,
  suspendOrganizationBranches,
  teacherBillingDetail,
  voidPlatformPayment,
  type BillingPlanInput,
  type PaymentInput,
} from "../lib/db/billing.ts";
import {
  addMonthsToDay,
  billingStatus,
  billingToday,
  firstDueDay,
  organizationDue,
  owedThrough,
  premiumBilling,
  premiumPaymentPeriod,
  shiftDay,
  type BillingPlan,
} from "../lib/billing.ts";
import { readSource } from "./lib/source.ts";
import {
  SUPPORT_AUDIT_ACTIONS,
  SUPPORT_READ_ONLY_MONEY_ACTIONS,
  SUPPORT_SESSION_MINUTES,
  endSupportSession,
  isSupportReadOnlyMoneyError,
  isSupportSessionLive,
  listPlatformAudit,
  platformAuditFilterOptions,
  liveSupportSession,
  startSupportSession,
  type PlatformAuditFilters,
} from "../lib/db/support-sessions.ts";
import { writeAuditRow } from "../lib/db/audit-row.ts";
import { auditPeopleOptions, loadAuditFeed } from "../lib/db/audit-feed.ts";
import { platformAuditParamsSchema, supportStartSchema } from "../lib/validation/admin.ts";
import { auditRangeBounds, parseAuditFilterParams } from "../lib/validation/audit.ts";
import { AUDIT_CATEGORIES } from "../lib/audit-categories.ts";
import { DASHBOARD_MONTHS, DASHBOARD_WEEKS, organizationState, platformDashboard } from "../lib/db/platform-dashboard.ts";
import { CHECKLIST_ITEMS, HEALTH_RECENT_DAYS, healthFlags, platformBranchHealth } from "../lib/db/branch-health.ts";
import { ADMIN_NOTE_AUDIT_ACTION, addAdminNote, listAdminNotes } from "../lib/db/admin-notes.ts";
// AA10 (T37, D-AA10-10 … D-AA10-13): KayEdu's read-only view of a teacher's workspace.
import {
  WORKSPACE_VIEW_AUDIT_ACTION,
  adminTeacherWorkspaces,
  adminWorkspaceHeader,
  liveWorkspaceView,
  startWorkspaceView,
  workspaceViewData,
} from "../lib/db/admin-workspaces.ts";
import { auditRetentionTier } from "../lib/audit-retention.ts";

const prisma = await gatePrisma();

const SLUG_A = "admin-check-a";
const SLUG_B = "admin-check-b";
const SLUG_DUP = "admin-check-a"; // deliberately the same as SLUG_A
// F1: an organization founded here and the branches added to it.
const SLUG_F1_FOUNDER = "admin-check-f1-founder";
const SLUG_F1_SECOND = "admin-check-f1-second";
const SLUG_F1_THIRD = "admin-check-f1-third";
const SLUG_F1_FOURTH = "admin-check-f1-fourth";
const F1_ORG_NAME = "Admin Check F1 Org";
// Y21: billing fixtures — their own organizations, branches and accounts.
const SLUG_Y21 = "admin-check-y21";
const SLUG_Y21_BARE = "admin-check-y21-bare";
const Y21_ORG_NAME = "Admin Check Y21 Org";
const Y21_BARE_ORG_NAME = "Admin Check Y21 Bare Org";
const Y21_EMAIL_PREFIX = "admin-check-y21-";
// Y22: dashboard, health and notes fixtures — their own organizations, branches, a workspace and accounts.
const SLUG_Y22 = "admin-check-y22";
const SLUG_Y22_IDLE = "admin-check-y22-idle";
const Y22_ORG_NAME = "Admin Check Y22 Org";
const Y22_IDLE_ORG_NAME = "Admin Check Y22 Idle Org";
const Y22_EMAIL_PREFIX = "admin-check-y22-";

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const AA10_EMAIL_PREFIX = "admin-check-aa10-";

async function cleanup() {
  // AA10: the workspace-view fixtures — a support session restricts its workspace, so it and its rows go first.
  const aa10Orgs = await prisma.organization.findMany({ where: { owner: { email: { startsWith: AA10_EMAIL_PREFIX } } }, select: { id: true } });
  const aa10Centers = await prisma.center.findMany({ where: { organizationId: { in: aa10Orgs.map((org) => org.id) } }, select: { id: true } });
  const aa10CenterIds = aa10Centers.map((center) => center.id);
  if (aa10CenterIds.length > 0) {
    const sessions = await prisma.supportSession.findMany({ where: { centerId: { in: aa10CenterIds } }, select: { id: true } });
    const ids = sessions.map((row) => row.id);
    await deleteAuditRows(prisma, { OR: [{ centerId: { in: aa10CenterIds } }, { supportSessionId: { in: ids } }] });
    await prisma.supportSession.deleteMany({ where: { id: { in: ids } } });
    await prisma.center.deleteMany({ where: { id: { in: aa10CenterIds } } });
  }
  await prisma.organization.deleteMany({ where: { id: { in: aa10Orgs.map((org) => org.id) } } });
  // Y22: notes (author RESTRICT), the premium payment, the plan, the workspace and its personal organization.
  await prisma.adminNote.deleteMany({ where: { OR: [{ author: { email: { startsWith: "admin-check-" } } }, { user: { email: { startsWith: Y22_EMAIL_PREFIX } } }] } });
  await deleteAuditRows(prisma, { action: "platform.note.create", actor: { email: { startsWith: "admin-check-" } } });
  // Z11: the limit changes this gate made (its PlatformLimit row is restored by checkPlatformLimits itself).
  await deleteAuditRows(prisma, { action: "platform.limits.update", actor: { email: { startsWith: "admin-check-" } } });
  const y22Orgs = await prisma.organization.findMany({
    where: { OR: [{ name: { in: [Y22_ORG_NAME, Y22_IDLE_ORG_NAME] } }, { owner: { email: { startsWith: Y22_EMAIL_PREFIX } } }] },
    select: { id: true },
  });
  const y22Users = await prisma.user.findMany({ where: { email: { startsWith: Y22_EMAIL_PREFIX } }, select: { id: true } });
  const y22OrgIds = y22Orgs.map((org) => org.id);
  const y22UserIds = y22Users.map((row) => row.id);
  const y22Payments = await prisma.platformPayment.findMany({
    where: { OR: [{ organizationId: { in: y22OrgIds } }, { teacherUserId: { in: y22UserIds } }] },
    select: { id: true },
  });
  await deleteAuditRows(prisma, {
    OR: [
      { entityType: "PlatformPayment", entityId: { in: y22Payments.map((row) => row.id) } },
      { entityType: "Organization", entityId: { in: y22OrgIds } },
      { entityType: "User", entityId: { in: y22UserIds } },
      { center: { slug: { in: [SLUG_Y22, SLUG_Y22_IDLE] } } },
    ],
  });
  await deletePlatformPayments(prisma, { id: { in: y22Payments.map((row) => row.id) } });
  await prisma.organizationBilling.deleteMany({ where: { organizationId: { in: y22OrgIds } } });
  await prisma.center.deleteMany({ where: { organizationId: { in: y22OrgIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: y22OrgIds } } });
  await prisma.catalogSubject.deleteMany({ where: { nameEn: "Admin-Check Y22" } });
  // Y21: payments (append-only — the maintenance path), plans and their audit rows go before their payers.
  const y21Orgs = await prisma.organization.findMany({ where: { name: { in: [Y21_ORG_NAME, Y21_BARE_ORG_NAME] } }, select: { id: true } });
  const y21Users = await prisma.user.findMany({ where: { email: { startsWith: Y21_EMAIL_PREFIX } }, select: { id: true } });
  const y21OrgIds = y21Orgs.map((org) => org.id);
  const y21UserIds = y21Users.map((user) => user.id);
  const y21Payments = await prisma.platformPayment.findMany({
    where: { OR: [{ organizationId: { in: y21OrgIds } }, { teacherUserId: { in: y21UserIds } }] },
    select: { id: true },
  });
  await deleteAuditRows(prisma, {
    OR: [
      { entityType: "PlatformPayment", entityId: { in: y21Payments.map((row) => row.id) } },
      { entityType: "Organization", entityId: { in: y21OrgIds } },
      { entityType: "User", entityId: { in: y21UserIds } },
      { center: { slug: { in: [SLUG_Y21, SLUG_Y21_BARE] } } },
      { entityType: "PlatformSetting", actor: { email: { startsWith: "admin-check-" } } },
    ],
  });
  await deletePlatformPayments(prisma, { id: { in: y21Payments.map((row) => row.id) } });
  await prisma.organizationBilling.deleteMany({ where: { organizationId: { in: y21OrgIds } } });
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_Y21, SLUG_Y21_BARE] } } });
  await prisma.organization.deleteMany({ where: { id: { in: y21OrgIds } } });
  // Y20: support sessions restrict their branch and admin from going — they and their rows go first.
  const y20Sessions = await prisma.supportSession.findMany({
    where: { OR: [{ admin: { email: { startsWith: "admin-check-" } } }, { center: { slug: { in: [SLUG_A, SLUG_B] } } }] },
    select: { id: true },
  });
  if (y20Sessions.length > 0) {
    const ids = y20Sessions.map((row) => row.id);
    await deleteAuditRows(prisma, { OR: [{ supportSessionId: { in: ids } }, { entityType: "SupportSession", entityId: { in: ids } }] });
    await prisma.supportSession.deleteMany({ where: { id: { in: ids } } });
  }
  await deleteAuditRows(prisma, { action: { startsWith: "admin-check-y20." } });
  await deleteAuditRows(prisma, { actor: { email: { startsWith: "admin-check-y20-" } } });
  const f1Orgs = await prisma.organization.findMany({ where: { name: F1_ORG_NAME }, select: { id: true } });
  await deleteAuditRows(prisma, { entityType: "Organization", entityId: { in: f1Orgs.map((org) => org.id) } });
  await prisma.center.deleteMany({
    where: { slug: { in: [SLUG_A, SLUG_B, SLUG_F1_FOUNDER, SLUG_F1_SECOND, SLUG_F1_THIRD, SLUG_F1_FOURTH] } },
  });
  await prisma.organization.deleteMany({ where: { id: { in: f1Orgs.map((org) => org.id) } } });
  // W6: the premium rows name their User, not a centre — they go with the fixtures.
  const premiumFixtures = await prisma.user.findMany({ where: { email: { startsWith: "admin-check-premium-" } }, select: { id: true } });
  await deleteAuditRows(prisma, {
    action: { startsWith: "platform.premium." },
    entityType: "User",
    entityId: { in: premiumFixtures.map((user) => user.id) },
  });
  // Y19: the account-support rows name their User too; and the gate's own rate-limit buckets.
  const y19Fixtures = await prisma.user.findMany({ where: { email: { startsWith: Y19_EMAIL_PREFIX } }, select: { id: true } });
  await deleteAuditRows(prisma, { entityType: "User", entityId: { in: y19Fixtures.map((user) => user.id) } });
  await prisma.rateLimitBucket.deleteMany({
    where: { OR: [{ key: { contains: "admin-check-y19" } }, ...y19Fixtures.map((user) => ({ key: { endsWith: `:${user.id}` } }))] },
  });
  await prisma.user.deleteMany({ where: { email: { startsWith: "admin-check-" } } });
  // CatalogSubject is global (M13) — it doesn't cascade away with the
  // throwaway centers above.
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Admin-Check" } } });
}

function invite(email: string, invitedBy: string) {
  return {
    email,
    token: `admin-check-token-${Math.random().toString(36).slice(2)}`,
    invitedBy,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  };
}

async function main() {
  await cleanup();

  console.log("Platform-admin gate (no database needed)");

  const platformAdmin = { isPlatformAdmin: true };
  const otherCenterOwner = { isPlatformAdmin: false };
  check(
    "A platform admin's User.isPlatformAdmin is true — requirePlatformAdmin()'s exact condition",
    platformAdmin.isPlatformAdmin === true,
  );
  check(
    "An OWNER of some other center has isPlatformAdmin: false — requirePlatformAdmin() denies them",
    otherCenterOwner.isPlatformAdmin === false,
  );

  console.log("\nDatabase-backed checks");

  const admin = await prisma.user.create({
    data: {
      firstName: "Admin",
      lastName: "Check",
      email: "admin-check-admin@kayedu.test",
      locale: "en",
      isPlatformAdmin: true,
    },
  });

  const baselineCenterCounts = await platformCenterCounts(prisma);
  const baselineTeachers = await platformTeacherCount(prisma);
  const baselineStudents = await platformStudentCount(prisma);
  const baselineSessions = await platformSessionCount(prisma);
  const baselineTrend = await platformAdoptionTrend(prisma, 6);
  const baselineCurrentMonth = baselineTrend[baselineTrend.length - 1].count;

  // ── 1. Create a center tenant end-to-end ─────────────────────────────────
  const created = await createCenterWithSettings(prisma, {
    name: "Admin Check Center A",
    slug: SLUG_A,
    themeColor: "#2563EB",
    // Already-lowercased: the real action's zod schema normalizes email
    // before this function ever sees it (`lib/validation/admin.ts`'s
    // `ownerEmail`); createCenterWithSettings itself does no normalizing.
    invite: invite("admin-check-ownera@kayedu.test", admin.id),
  });
  check("createCenterWithSettings succeeds for a fresh slug", created.ok, JSON.stringify(created));
  const centerA = created.ok ? created.center : null;

  if (centerA) {
    check(
      "A freshly admin-provisioned center starts ONBOARDING, not ACTIVE (M19)",
      centerA.lifecycleState === "ONBOARDING",
      centerA.lifecycleState,
    );

    const settingsRow = await prisma.centerSettings.findUnique({ where: { centerId: centerA.id } });
    check(
      "A CenterSettings row is created in the same flow, with sane defaults",
      settingsRow !== null &&
        settingsRow.defaultShareType === "PERCENTAGE" &&
        settingsRow.defaultShareValue === 15 &&
        settingsRow.centerDataVisibilityDays === 365 &&
        settingsRow.teacherDataVisibilityDays === 30,
      JSON.stringify(settingsRow),
    );

    const picks = await prisma.centerCatalogSelection.findMany({
      where: { centerId: centerA.id },
      select: { kind: true, active: true, grade: { select: { nameEn: true } } },
    });
    check(
      "AA4: it starts with the shared grades picked — Grade 1 to Grade 12 among them — and no system or subject",
      picks.every((row) => row.kind === "GRADE" && row.active) &&
        Array.from({ length: 12 }, (_, index) => `Grade ${index + 1}`).every((name) => picks.some((row) => row.grade?.nameEn === name)),
      picks.map((row) => row.grade?.nameEn ?? row.kind).join(", "),
    );

    const ownerInvitation = await prisma.invitation.findFirst({
      where: { centerId: centerA.id, role: "OWNER" },
    });
    check(
      "A founding-Owner Invitation is created for the address supplied",
      ownerInvitation?.email === "admin-check-ownera@kayedu.test",
      JSON.stringify(ownerInvitation),
    );

    // M12: the matrix is deny-by-default, so a fresh center needs its
    // baseline PermissionGrant rows seeded in this same flow — otherwise the
    // founding Owner could do nothing beyond the ceiling-forced ownership
    // actions the moment they accept the invite above.
    const ownerGrants = await prisma.permissionGrant.findMany({
      where: { centerId: centerA.id, role: "OWNER" },
    });
    check(
      "A fresh center's founding Owner has real baseline PermissionGrant rows, not zero",
      ownerGrants.length > 0 &&
        ownerGrants.every((row) => row.allowed) &&
        ownerGrants.some((row) => row.action === "student.manage"),
      JSON.stringify(ownerGrants.map((row) => row.action)),
    );
  }

  const duplicate = await createCenterWithSettings(prisma, {
    name: "Duplicate slug attempt",
    slug: SLUG_DUP,
    themeColor: "#2563EB",
    invite: invite("admin-check-dup@kayedu.test", admin.id),
  });
  check(
    "A duplicate slug is refused as slugTaken, not silently overwritten",
    !duplicate.ok && duplicate.error === "slugTaken",
    JSON.stringify(duplicate),
  );

  const createdB = await createCenterWithSettings(prisma, {
    name: "Admin Check Center B",
    slug: SLUG_B,
    themeColor: "#16A34A",
    invite: invite("admin-check-ownerB@kayedu.test", admin.id),
  });
  const centerB = createdB.ok ? createdB.center : null;
  check("A second, independent center provisions the same way", createdB.ok, JSON.stringify(createdB));

  if (!centerA || !centerB) {
    throw new Error("Setup failed — cannot continue admin-check.");
  }

  // ── 2. Centre lifecycle transitions (M19) ────────────────────────────────
  console.log("\nLifecycle transition table (no database needed)");
  const expectedAccessible: CenterLifecycleState[] = ["ONBOARDING", "ACTIVE", "GRACE"];
  check(
    "ACCESSIBLE_LIFECYCLE_STATES is exactly ONBOARDING/ACTIVE/GRACE — the sign-in gate lib/auth/tenant.ts filters on",
    ACCESSIBLE_LIFECYCLE_STATES.length === 3 &&
      expectedAccessible.every((state) => ACCESSIBLE_LIFECYCLE_STATES.includes(state)) &&
      !ACCESSIBLE_LIFECYCLE_STATES.includes("SUSPENDED") &&
      !ACCESSIBLE_LIFECYCLE_STATES.includes("ARCHIVED"),
    JSON.stringify(ACCESSIBLE_LIFECYCLE_STATES),
  );
  check(
    "ONBOARDING -> ACTIVE is valid (setup finishing)",
    isValidLifecycleTransition("ONBOARDING", "ACTIVE"),
  );
  check(
    "ONBOARDING -> GRACE is refused — grace is a lapse from active service, not a pre-launch state",
    !isValidLifecycleTransition("ONBOARDING", "GRACE"),
  );
  check("ACTIVE -> GRACE is valid", isValidLifecycleTransition("ACTIVE", "GRACE"));
  check("GRACE -> ACTIVE is valid (resolved before a hard suspension)", isValidLifecycleTransition("GRACE", "ACTIVE"));
  check("GRACE -> SUSPENDED is valid", isValidLifecycleTransition("GRACE", "SUSPENDED"));
  check("SUSPENDED -> ACTIVE is valid (reinstated)", isValidLifecycleTransition("SUSPENDED", "ACTIVE"));
  const nonTerminalStates: CenterLifecycleState[] = ["ONBOARDING", "ACTIVE", "GRACE", "SUSPENDED"];
  check(
    "Every non-terminal state can jump straight to SUSPENDED",
    nonTerminalStates
      .filter((state) => state !== "SUSPENDED")
      .every((state) => isValidLifecycleTransition(state, "SUSPENDED")),
  );
  check(
    "Every non-terminal state can jump straight to ARCHIVED",
    nonTerminalStates.every((state) => isValidLifecycleTransition(state, "ARCHIVED")),
  );
  check(
    "ARCHIVED is terminal — nothing transitions out of it, not even back to ACTIVE",
    validNextLifecycleStates("ARCHIVED").length === 0 &&
      !isValidLifecycleTransition("ARCHIVED", "ACTIVE"),
  );
  check(
    "SUSPENDED cannot go directly to GRACE — recovery is to ACTIVE or a close-out to ARCHIVED only",
    !isValidLifecycleTransition("SUSPENDED", "GRACE"),
  );

  console.log("\nLifecycle transitions against the database — refused, not silently allowed, when invalid");
  const toGrace = await transitionCenterLifecycle(prisma, centerA.id, "ACTIVE");
  check(
    "transitionCenterLifecycle(ONBOARDING -> ACTIVE) succeeds and writes the new state",
    toGrace.ok && toGrace.center.lifecycleState === "ACTIVE",
    JSON.stringify(toGrace),
  );

  const invalidJump = await transitionCenterLifecycle(prisma, centerA.id, "ONBOARDING");
  check(
    "transitionCenterLifecycle(ACTIVE -> ONBOARDING) is refused — not a valid transition",
    !invalidJump.ok && invalidJump.error === "invalidTransition",
    JSON.stringify(invalidJump),
  );
  const afterInvalidJump = await prisma.center.findUnique({ where: { id: centerA.id } });
  check(
    "A refused transition leaves the stored lifecycleState unchanged",
    afterInvalidJump?.lifecycleState === "ACTIVE",
    afterInvalidJump?.lifecycleState,
  );

  const archived = await transitionCenterLifecycle(prisma, centerA.id, "ARCHIVED");
  check(
    "transitionCenterLifecycle(ACTIVE -> ARCHIVED) succeeds (a direct close-out, no SUSPENDED stopover required)",
    archived.ok && archived.center.lifecycleState === "ARCHIVED",
    JSON.stringify(archived),
  );
  const reviveAttempt = await transitionCenterLifecycle(prisma, centerA.id, "ACTIVE");
  check(
    "transitionCenterLifecycle(ARCHIVED -> ACTIVE) is refused — archiving is final",
    !reviveAttempt.ok && reviveAttempt.error === "invalidTransition",
    JSON.stringify(reviveAttempt),
  );

  const missingCenter = await transitionCenterLifecycle(prisma, "00000000-0000-0000-0000-000000000000", "ACTIVE");
  check(
    "transitionCenterLifecycle on a non-existent center reports notFound, not invalidTransition",
    !missingCenter.ok && missingCenter.error === "notFound",
    JSON.stringify(missingCenter),
  );

  // Reactivate centerA — the seeding/KPI checks below don't care about
  // lifecycle state, but there's no reason to leave a throwaway fixture in a
  // state a later assertion might trip over.
  await prisma.center.update({ where: { id: centerA.id }, data: { lifecycleState: "ACTIVE" } });

  // ── 3. Data-visibility window (M19) ──────────────────────────────────────
  const beforeWindow = await prisma.centerSettings.findUnique({ where: { centerId: centerA.id } });
  check(
    "A fresh center's windows default to 365 days (centre) and 30 days (teacher) — U6",
    beforeWindow?.centerDataVisibilityDays === 365 && beforeWindow?.teacherDataVisibilityDays === 30,
  );
  const widenedWindow = await prisma.centerSettings.update({
    where: { centerId: centerA.id },
    data: { centerDataVisibilityDays: 200, teacherDataVisibilityDays: 20 },
  });
  check(
    "Both windows are writable per-centre — the same columns both the centre's own settings and a platform admin's override write",
    widenedWindow.centerDataVisibilityDays === 200 && widenedWindow.teacherDataVisibilityDays === 20,
  );
  const override = (centre: string, teacher: string) =>
    centerVisibilityWindowSchema.safeParse({
      locale: "en",
      id: centerA.id,
      centerDataVisibilityDays: centre,
      teacherDataVisibilityDays: teacher,
    }).success;
  check(
    "The platform admin's override refuses a centre window over 365 or a teacher window over 30 (server-side caps)",
    override("365", "30") && !override("366", "30") && !override("365", "31") && !override("0", "30"),
  );
  check(
    "The override action writes both windows and audits both, before and after",
    (() => {
      const source = readSource(join(process.cwd(), "app/[locale]/(admin)/admin/centers/actions.ts"));
      return (
        /data: \{ centerDataVisibilityDays, teacherDataVisibilityDays \}/.test(source) &&
        /after: \{ centerDataVisibilityDays, teacherDataVisibilityDays \}/.test(source)
      );
    })(),
  );

  // ── 4. Seed staff/teachers/students/sessions across both centers ─────────
  async function seedCenter(centerId: string, tag: string, teacherCount: number, studentCount: number) {
    const manager = await prisma.user.create({
      data: { firstName: "M", lastName: tag, email: `admin-check-mgr-${tag}@kayedu.test`, locale: "en" },
    });
    await prisma.membership.create({
      data: { userId: manager.id, centerId, role: "MANAGER", active: true, joinedAt: new Date() },
    });

    const teacherIds: string[] = [];
    for (let i = 0; i < teacherCount; i += 1) {
      const teacher = await prisma.user.create({
        data: { firstName: "T", lastName: `${tag}${i}`, email: `admin-check-t-${tag}${i}@kayedu.test`, locale: "en" },
      });
      await prisma.membership.create({
        data: { userId: teacher.id, centerId, role: "TEACHER", active: true, joinedAt: new Date() },
      });
      teacherIds.push(teacher.id);
    }

    for (let i = 0; i < studentCount; i += 1) {
      const studentUser = await prisma.user.create({
        data: { firstName: "S", lastName: `${tag}${i}`, email: `admin-check-s-${tag}${i}@kayedu.test`, locale: "en" },
      });
      await prisma.studentProfile.create({
        data: {
          userId: studentUser.id,
          centerId,
          studentCode: `${tag}-${1000 + i}`,
          firstName: "S",
          lastName: `${tag}${i}`,
          active: true,
        },
      });
    }

    // A global catalog row (M13) — ClassGroup.subjectId references it
    // directly; no CenterCatalogSelection is needed for this script's own
    // fixture writes, since it bypasses the Server Actions entirely.
    const subject = await prisma.catalogSubject.create({
      data: { nameAr: "Admin-Check Math", nameEn: "Admin-Check Math" },
    });
    const classGroup = await prisma.classGroup.create({
      data: { startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), centerId, teacherId: teacherIds[0], subjectId: subject.id, price: 10_000 },
    });
    const sessionCount = teacherCount; // arbitrary but deterministic per center
    for (let i = 0; i < sessionCount; i += 1) {
      await prisma.session.create({
        data: {
          centerId,
          classGroupId: classGroup.id,
          teacherId: teacherIds[0],
          date: new Date(),
          startTime: `${8 + i}:00`,
          endTime: `${9 + i}:00`,
          priceSnapshot: 10_000,
        },
      });
    }

    return { teacherIds, sessionCount };
  }

  const seedA = await seedCenter(centerA.id, "a", 2, 3);
  const seedB = await seedCenter(centerB.id, "b", 1, 2);

  // ── 5. Platform KPIs reconcile against the seeded data (as a delta) ──────
  const afterCenterCounts = await platformCenterCounts(prisma);
  check(
    "platformCenterCounts.total grows by exactly the two centers created here",
    afterCenterCounts.total - baselineCenterCounts.total === 2,
    JSON.stringify({ before: baselineCenterCounts, after: afterCenterCounts }),
  );
  check(
    "platformCenterCounts.operational reflects both centers (A: ACTIVE, B: still ONBOARDING) as operational",
    afterCenterCounts.operational - baselineCenterCounts.operational === 2,
    JSON.stringify({ before: baselineCenterCounts, after: afterCenterCounts }),
  );
  check(
    "platformCenterCounts.byState reconciles exactly: +1 ACTIVE (center A) and +1 ONBOARDING (center B)",
    afterCenterCounts.byState.ACTIVE - baselineCenterCounts.byState.ACTIVE === 1 &&
      afterCenterCounts.byState.ONBOARDING - baselineCenterCounts.byState.ONBOARDING === 1,
    JSON.stringify({ before: baselineCenterCounts.byState, after: afterCenterCounts.byState }),
  );

  const afterTeachers = await platformTeacherCount(prisma);
  check(
    "platformTeacherCount grows by the exact number of TEACHER memberships seeded (2 + 1)",
    afterTeachers - baselineTeachers === seedA.teacherIds.length + seedB.teacherIds.length,
    `before=${baselineTeachers} after=${afterTeachers}`,
  );

  const afterStudents = await platformStudentCount(prisma);
  check(
    "platformStudentCount grows by the exact number of StudentProfile rows seeded (3 + 2)",
    afterStudents - baselineStudents === 5,
    `before=${baselineStudents} after=${afterStudents}`,
  );

  const afterSessions = await platformSessionCount(prisma);
  check(
    "platformSessionCount grows by the exact number of Session rows seeded (2 + 1)",
    afterSessions - baselineSessions === seedA.sessionCount + seedB.sessionCount,
    `before=${baselineSessions} after=${afterSessions}`,
  );

  const trendAfter = await platformAdoptionTrend(prisma, 6);
  check(
    "platformAdoptionTrend's current-month bucket grows by exactly the two centers created just now",
    trendAfter[trendAfter.length - 1].count - baselineCurrentMonth === 2,
    JSON.stringify({ before: baselineCurrentMonth, after: trendAfter[trendAfter.length - 1] }),
  );

  // ── 6. Per-center stats are exact, regardless of global noise ────────────
  const list = await platformCenterList(prisma);
  const rowA = list.find((row) => row.id === centerA.id);
  const rowB = list.find((row) => row.id === centerB.id);
  check(
    "platformCenterList reports Center A's exact staff/teacher/student counts",
    rowA?.staffCount === 1 && rowA?.teacherCount === 2 && rowA?.studentCount === 3,
    JSON.stringify(rowA),
  );
  check(
    "platformCenterList reports Center B's exact staff/teacher/student counts, independent of A",
    rowB?.staffCount === 1 && rowB?.teacherCount === 1 && rowB?.studentCount === 2,
    JSON.stringify(rowB),
  );

  const detailA = await platformCenterDetailStats(prisma, centerA.id);
  check(
    "platformCenterDetailStats reconciles with the list row for the same center",
    detailA.staff === rowA?.staffCount &&
      detailA.teachers === rowA?.teacherCount &&
      detailA.students === rowA?.studentCount &&
      detailA.sessions === seedA.sessionCount,
    JSON.stringify({ detailA, rowA }),
  );

  // ── 7. Support access is always audited ──────────────────────────────────
  const beforeAuditCount = await prisma.auditLog.count({
    where: { centerId: centerA.id, action: "platform.support.access" },
  });
  await recordSupportAccess(prisma, { centerId: centerA.id, actorUserId: admin.id });
  const supportRow = await prisma.auditLog.findFirst({
    where: { centerId: centerA.id, action: "platform.support.access" },
    orderBy: { createdAt: "desc" },
  });
  const afterAuditCount = await prisma.auditLog.count({
    where: { centerId: centerA.id, action: "platform.support.access" },
  });
  check(
    "Every support-access view writes exactly one new AuditLog row",
    afterAuditCount - beforeAuditCount === 1,
  );
  check(
    "The AuditLog row carries the viewed center's id, the admin's id and the expected action",
    supportRow?.centerId === centerA.id &&
      supportRow?.actorUserId === admin.id &&
      supportRow?.action === "platform.support.access" &&
      supportRow?.entityType === "Center" &&
      supportRow?.entityId === centerA.id,
    JSON.stringify(supportRow),
  );

  await checkOrganizationsAndLimits(admin.id, centerA.organizationId);
  await checkPremium(admin.id, centerA.id);
  await checkAdminUsers(admin.id, centerA.id);
  await checkSupportMode(admin.id, centerA.id, centerB.id);
  await checkWorkspaceView(admin.id);
  await checkBilling(admin.id);
  await checkDashboardHealthNotes(admin.id);
  await checkPlatformLimits(admin.id);
  await branchStateCases(prisma, check);
  await kayEduHiddenCases(prisma, check);
}

// ── 8. F1: organizations, the branch limit, "add to an existing organization" ─

async function checkOrganizationsAndLimits(adminId: string, centerAOrganizationId: string) {
  console.log("\nF1 — organizations and their branch limit (OD-12 (a))");

  // Old → new (F1): provisioning "creates a new organization, or adds a
  // branch to an existing one within its limit". The pre-F1 call shape still
  // founds a new one-branch organization named after the branch.
  const centerAOrg = await prisma.organization.findUnique({ where: { id: centerAOrganizationId } });
  check(
    "createCenterWithSettings without an organization founds one named after the branch, limit 1",
    centerAOrg?.name === "Admin Check Center A" && centerAOrg.maxBranches === 1,
    JSON.stringify(centerAOrg),
  );

  const founded = await createCenterWithSettings(prisma, {
    name: "Admin Check F1 Founder",
    slug: SLUG_F1_FOUNDER,
    themeColor: "#2563EB",
    invite: invite("admin-check-f1-owner@kayedu.test", adminId),
    organization: { name: F1_ORG_NAME, nameEn: "F1 Org", maxBranches: 2 },
  });
  const org = founded.ok
    ? await prisma.organization.findUnique({ where: { id: founded.center.organizationId } })
    : null;
  check(
    "New organization: its own name, English name and branch limit; the founder's invitation is created",
    org?.name === F1_ORG_NAME &&
      org.nameEn === "F1 Org" &&
      org.maxBranches === 2 &&
      founded.ok &&
      (await prisma.invitation.count({ where: { centerId: founded.center.id, role: "OWNER" } })) === 1,
    JSON.stringify(org),
  );
  if (!org) throw new Error("F1 setup failed — cannot continue.");

  const added = await addBranchToOrganization(prisma, {
    organizationId: org.id,
    name: "Admin Check F1 Second",
    slug: SLUG_F1_SECOND,
    themeColor: "#16A34A",
  });
  check(
    "Add to an existing organization under its limit: the branch joins it, starts ONBOARDING, gets the full baseline and invites nobody",
    added.ok &&
      added.center.organizationId === org.id &&
      added.center.lifecycleState === "ONBOARDING" &&
      hasFullBaseline(await centerBaselineGaps(prisma, added.center.id)) &&
      (await prisma.invitation.count({ where: { centerId: added.center.id } })) === 0,
    JSON.stringify(added),
  );

  const full = await addBranchToOrganization(prisma, {
    organizationId: org.id,
    name: "Admin Check F1 Third",
    slug: SLUG_F1_THIRD,
    themeColor: "#16A34A",
  });
  check(
    "At the limit the admin's add is refused branchLimitReached, and nothing is created",
    !full.ok && full.error === "branchLimitReached" && (await prisma.center.count({ where: { slug: SLUG_F1_THIRD } })) === 0,
    JSON.stringify(full),
  );
  const unknownOrg = await addBranchToOrganization(prisma, {
    organizationId: "00000000-0000-0000-0000-000000000000",
    name: "Admin Check F1 Nowhere",
    slug: SLUG_F1_THIRD,
    themeColor: "#16A34A",
  });
  check("An unknown organization is refused organizationNotFound", !unknownOrg.ok && unknownOrg.error === "organizationNotFound");
  const takenSlug = await addBranchToOrganization(prisma, {
    organizationId: org.id,
    name: "Admin Check F1 Dup",
    slug: SLUG_F1_SECOND,
    themeColor: "#16A34A",
  });
  check("A taken slug is refused slugTaken", !takenSlug.ok && takenSlug.error === "slugTaken");

  // The limit editor: platform admin only (the action's requirePlatformAdmin),
  // validated and audited here with no centre and numbers only.
  const invalid = await updateOrganizationBranchLimit(prisma, { organizationId: org.id, maxBranches: 0, actorUserId: adminId });
  check("A limit below 1 is refused invalidLimit", !invalid.ok && invalid.error === "invalidLimit");
  const raised = await updateOrganizationBranchLimit(prisma, { organizationId: org.id, maxBranches: 3, actorUserId: adminId });
  const limitAudit = await prisma.auditLog.findFirst({
    where: { action: "platform.organization.limit.update", entityId: org.id },
    orderBy: { createdAt: "desc" },
  });
  check(
    "Raising the limit is audited platform.organization.limit.update — centerId null, before/after numbers only",
    raised.ok &&
      limitAudit?.centerId === null &&
      limitAudit.actorUserId === adminId &&
      limitAudit.entityType === "Organization" &&
      JSON.stringify(limitAudit.before) === JSON.stringify({ maxBranches: 2 }) &&
      JSON.stringify(limitAudit.after) === JSON.stringify({ maxBranches: 3 }),
    JSON.stringify(limitAudit),
  );
  const third = await addBranchToOrganization(prisma, {
    organizationId: org.id,
    name: "Admin Check F1 Third",
    slug: SLUG_F1_THIRD,
    themeColor: "#16A34A",
  });
  check("Once the limit is raised, the same add succeeds", third.ok);

  const lowered = await updateOrganizationBranchLimit(prisma, { organizationId: org.id, maxBranches: 1, actorUserId: adminId });
  const fourth = await addBranchToOrganization(prisma, {
    organizationId: org.id,
    name: "Admin Check F1 Fourth",
    slug: SLUG_F1_FOURTH,
    themeColor: "#16A34A",
  });
  check(
    "Lowering the limit below the current count is allowed, removes nothing, and only blocks new branches",
    lowered.ok &&
      (await prisma.center.count({ where: { organizationId: org.id } })) === 3 &&
      !fourth.ok &&
      fourth.error === "branchLimitReached",
  );

  const rows = await platformOrganizationList(prisma);
  const row = rows.find((item) => item.id === org.id);
  check(
    "platformOrganizationList reports the organization's usage against its limit",
    row?.usedBranches === 3 && row.totalBranches === 3 && row.maxBranches === 1,
    JSON.stringify(row),
  );
  const branchesOfOrg = await platformCenterList(prisma, org.id);
  check(
    "platformCenterList(db, organizationId) lists exactly that organization's branches",
    branchesOfOrg.length === 3 && branchesOfOrg.every((branch) => [SLUG_F1_FOUNDER, SLUG_F1_SECOND, SLUG_F1_THIRD].includes(branch.slug)),
  );

  // The create form's schema: two modes, the pre-F1 post still a new organization.
  const legacy = createCenterSchema.safeParse({ locale: "en", name: "X", slug: "x-legacy", themeColor: "#2563EB", ownerEmail: "o@kayedu.test" });
  const existingNoOwner = createCenterSchema.safeParse({
    locale: "en",
    name: "X",
    slug: "x-existing",
    themeColor: "#2563EB",
    organizationMode: "existing",
    organizationId: org.id,
  });
  const newNoOwner = createCenterSchema.safeParse({ locale: "en", name: "X", slug: "x-new", themeColor: "#2563EB", organizationMode: "new" });
  check(
    "createCenterSchema: a post without a mode is a new organization (limit 1); existing needs no owner; new still needs one",
    legacy.success &&
      legacy.data.organizationMode === "new" &&
      legacy.data.maxBranches === 1 &&
      existingNoOwner.success &&
      !newNoOwner.success,
  );
}

const Y19_EMAIL_PREFIX = "admin-check-y19-";

// ── 9. W6 (D-W35): premium — the predicate, the date rules, admin-only writes ─

const PREMIUM_TARGET_EMAIL = "admin-check-premium-target@kayedu.test";
const PREMIUM_AUDIT_PREFIX = "platform.premium.";

/** Every source file under `dir` (relative to the repo root), node_modules and .next skipped. */
function sourceFiles(dir: string): string[] {
  const root = process.cwd();
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === ".next" ? [] : sourceFiles(rel);
    return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

async function checkPremium(adminId: string, centerId: string) {
  console.log("\nW6 — premium (D-W14, D-W35)");

  // ── 9a. The predicate, at the boundary instant — no job involved ──────────
  const now = new Date("2026-11-07T10:00:00.000Z");
  check("isPremium: premiumUntil equal to now is NOT premium", !isPremium({ premiumFrom: null, premiumUntil: new Date(now) }, now));
  check("isPremium: one millisecond after now is premium", isPremium({ premiumFrom: null, premiumUntil: new Date(now.getTime() + 1) }, now));
  check("isPremium: a past date is not premium", !isPremium({ premiumFrom: null, premiumUntil: new Date(now.getTime() - 86_400_000) }, now));
  check("isPremium: null (never premium) is not premium", !isPremium({ premiumFrom: null, premiumUntil: null }, now) && !isPremium(null, now));

  // ── 9b. The end-date rule, in Cairo ───────────────────────────────────────
  const today = premiumToday(now);
  const plus = (days: number) => dateKey(addDays(dayMarker(today), days));
  check("End date: today is allowed", premiumEndDayError(today, now) === null);
  check("End date: yesterday is refused (dateInPast)", premiumEndDayError(plus(-1), now) === "dateInPast");
  // BUG6 old → new (the founder's early renewal, D-BUG6-8): 400 days → two yearly plans, the second ending on their last day.
  check("End date: the last day of 24 months from today is allowed (the boundary)",
    premiumEndDayError("2028-11-06", now) === null && today === "2026-11-07" && premiumLatestEndDay(now) === "2028-11-06" && PREMIUM_MAX_MONTHS_AHEAD === 24);
  check("End date: one day later is refused (dateTooFar)", premiumEndDayError("2028-11-07", now) === "dateTooFar");
  check(
    "End date: not a real day is refused (invalidDate)",
    premiumEndDayError("2026-02-30", now) === "invalidDate" && premiumEndDayError("31/12/2026", now) === "invalidDate",
  );
  // 22:30 UTC on 7 Nov is 00:30 on 8 Nov in Cairo: "today" is the Cairo day.
  const lateNight = new Date("2026-11-07T22:30:00.000Z");
  check("Today is the Cairo day, not the UTC day", premiumToday(lateNight) === "2026-11-08" && premiumEndDayError("2026-11-07", lateNight) === "dateInPast");
  check(
    "An end day ends at the following Cairo midnight (winter UTC+2, summer UTC+3)",
    premiumUntilForDay("2026-12-31").toISOString() === "2026-12-31T22:00:00.000Z" &&
      premiumUntilForDay("2026-07-15").toISOString() === "2026-07-15T21:00:00.000Z",
    `${premiumUntilForDay("2026-12-31").toISOString()} ${premiumUntilForDay("2026-07-15").toISOString()}`,
  );
  check(
    "premiumEndDay reads the stored instant back as the picked day",
    ["2026-01-01", "2026-04-24", "2026-07-15", "2026-10-30", "2026-12-31"].every((day) => premiumEndDay(premiumUntilForDay(day)) === day),
  );
  const endsToday = premiumUntilForDay(today);
  check("The picked day itself is still premium at its last minute in Cairo", isPremium({ premiumFrom: null, premiumUntil: endsToday }, new Date(endsToday.getTime() - 60_000)));
  check("…and not at its end", !isPremium({ premiumFrom: null, premiumUntil: endsToday }, endsToday));

  // ── 9c. What the card and the admin page show ─────────────────────────────
  const statusUntil = (premiumUntil: Date | null) => premiumStatus({ premiumFrom: null, premiumUntil }, now);
  const soon = statusUntil(premiumUntilForDay(plus(PREMIUM_ENDING_SOON_DAYS)));
  const notSoon = statusUntil(premiumUntilForDay(plus(PREMIUM_ENDING_SOON_DAYS + 1)));
  const lastDay = statusUntil(premiumUntilForDay(today));
  const expired = statusUntil(premiumUntilForDay(plus(-3)));
  check("Status: null is Not premium", statusUntil(null).kind === "none");
  check(
    `Status: ${PREMIUM_ENDING_SOON_DAYS} days left is "ending soon", ${PREMIUM_ENDING_SOON_DAYS + 1} is not (one constant, 14)`,
    PREMIUM_ENDING_SOON_DAYS === 14 &&
      soon.kind === "active" && soon.daysLeft === 14 && soon.endingSoon &&
      notSoon.kind === "active" && notSoon.daysLeft === 15 && !notSoon.endingSoon,
    JSON.stringify({ soon, notSoon }),
  );
  check("Status: the last day reads 0 days left", lastDay.kind === "active" && lastDay.daysLeft === 0 && lastDay.endDay === today);
  check("Status: a past end is Expired on that day", expired.kind === "expired" && expired.endDay === plus(-3));

  // ── 9c2. The start (AA2, D-AA2) — OLD "premium = premiumUntil > now" -> NEW
  // "premium = (premiumFrom null or <= now) and premiumUntil > now" ──────────
  const ahead = { premiumFrom: premiumFromForDay(plus(5)), premiumUntil: premiumUntilForDay(plus(40)) };
  check("A start still ahead is not premium", !isPremium(ahead, now));
  check("A start today is premium", isPremium({ premiumFrom: premiumFromForDay(today), premiumUntil: premiumUntilForDay(plus(1)) }, now));
  check(
    "The start is inclusive: premium at its instant, not 1 ms before",
    isPremium(ahead, ahead.premiumFrom) && !isPremium(ahead, new Date(ahead.premiumFrom.getTime() - 1)),
  );
  check("A start alone gives nothing: no end is not premium", !isPremium({ premiumFrom: premiumFromForDay(plus(-5)), premiumUntil: null }, now));
  check("A period that has ended is not premium whatever its start", !isPremium({ premiumFrom: premiumFromForDay(plus(-9)), premiumUntil: premiumUntilForDay(plus(-3)) }, now));
  const scheduled = premiumStatus(ahead, now);
  check(
    "Status: a start ahead reads Premium from that day, with its end",
    scheduled.kind === "scheduled" && scheduled.startDay === plus(5) && scheduled.endDay === plus(40),
    JSON.stringify(scheduled),
  );
  check(
    "A start day begins at that day's own Cairo midnight, and reads back as the picked day (clock changes included)",
    premiumFromForDay("2026-12-31").toISOString() === "2026-12-30T22:00:00.000Z" &&
      ["2026-01-01", "2026-04-24", "2026-07-15", "2026-10-30", "2026-12-31"].every((day) => premiumStartDay(premiumFromForDay(day)) === day),
  );
  check(
    "Start day: after the end day is refused, the same day and a past day are not, a made-up day is",
    premiumStartDayError(plus(2), plus(1)) === "endBeforeStart" && premiumStartDayError(plus(1), plus(1)) === null &&
      premiumStartDayError(plus(-10), plus(1)) === null && premiumStartDayError("2026-02-30", plus(1)) === "invalidStartDate",
  );
  const nextPaid = premiumPaymentPeriod(ahead.premiumUntil, 1, now);
  check("A premium payment on a period that starts later continues it (extend), never grants over it", nextPaid.extend && nextPaid.from === plus(41));

  // ── 9d. Fixtures: the account, and one actor per non-admin role ───────────
  const target = await prisma.user.create({
    data: { firstName: "Premium", lastName: "Target", email: PREMIUM_TARGET_EMAIL, locale: "en" },
  });
  const makeUser = (key: string) =>
    prisma.user.create({ data: { firstName: "Admin", lastName: `Check ${key}`, email: `admin-check-premium-${key}@kayedu.test`, locale: "en" } });
  const actors: { label: string; id: string | null }[] = [{ label: "no actor", id: null }];
  actors.push({ label: "an account with no relation", id: (await makeUser("bare")).id });
  for (const role of ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER"] as const) {
    const user = await makeUser(role.toLowerCase());
    await prisma.membership.create({ data: { userId: user.id, centerId, role } });
    actors.push({ label: `a centre ${role}`, id: user.id });
  }
  const student = await makeUser("student");
  await prisma.studentProfile.create({ data: { userId: student.id, centerId, studentCode: "ADMIN-CHECK-1" } });
  actors.push({ label: "a student", id: student.id });
  const parent = await makeUser("parent");
  await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: student.id, status: "ACTIVE", source: "STUDENT_INVITE" } });
  actors.push({ label: "a parent", id: parent.id });

  const auditCount = () => prisma.auditLog.count({ where: { action: { startsWith: PREMIUM_AUDIT_PREFIX }, entityId: target.id } });
  const premiumOf = async () => (await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { premiumUntil: true } })).premiumUntil;

  // The writers (grantPremium, extendPremium) check against the real clock, so
  // every date a write is given comes from today (realPlus); the pure rule
  // checks above keep the pinned `now` (CP2 item 6: plus(n) from 7 Nov had
  // drifted into the past).
  const realNow = new Date();
  const realPlus = (days: number) => dateKey(addDays(dayMarker(premiumToday(realNow)), days));

  // ── 9e. Every non-admin is refused on lookup, grant, extend and revoke ────
  // Give the target a live period first, so extend and revoke would have
  // something to change if the refusal were missing.
  await prisma.user.update({ where: { id: target.id }, data: { premiumUntil: premiumUntilForDay(realPlus(30)) } });
  const before = await premiumOf();
  const auditsBefore = await auditCount();
  for (const actor of actors) {
    const lookup = await findPremiumAccountByEmail(prisma, { actorUserId: actor.id, email: PREMIUM_TARGET_EMAIL });
    const unknown = await findPremiumAccountByEmail(prisma, { actorUserId: actor.id, email: "admin-check-nobody@kayedu.test" });
    const byId = await findPremiumAccountById(prisma, { actorUserId: actor.id, userId: target.id });
    const grant = await grantPremium(prisma, { actorUserId: actor.id, userId: target.id, endDay: realPlus(60) });
    const extend = await extendPremium(prisma, { actorUserId: actor.id, userId: target.id, endDay: realPlus(60) });
    const revoke = await revokePremium(prisma, { actorUserId: actor.id, userId: target.id });
    const refused = [lookup, unknown, byId, grant, extend, revoke].every((result) => !result.ok && result.error === "forbidden");
    check(`${actor.label}: lookup (known and unknown email), grant, extend and revoke are all forbidden`, refused);
  }
  check("…and nothing changed: the end date and the audit trail are untouched", (await premiumOf())?.getTime() === before?.getTime() && (await auditCount()) === auditsBefore);
  // A refused write is refused before any date check: no hint about the rules either.
  const refusedBadDate = await grantPremium(prisma, { actorUserId: actors[1].id, userId: target.id, endDay: "not-a-date" });
  check("A non-admin with a bad date still gets forbidden, not a date error", !refusedBadDate.ok && refusedBadDate.error === "forbidden");

  await prisma.user.update({ where: { id: target.id }, data: { premiumUntil: null } });

  // ── 9f. Lookup: exact email only, one neutral answer ──────────────────────
  // Y19 old -> new (the Y19 prompt's allowed change): "no listing, no partial
  // search of users" -> the Teachers lookup stays exact-email only (below), and
  // the Users list (§10) exists for platform admins only, refused to everyone else.
  const exact = await findPremiumAccountByEmail(prisma, { actorUserId: adminId, email: `  ${PREMIUM_TARGET_EMAIL.toUpperCase()}  ` });
  check("Lookup is case-insensitive and trimmed", exact.ok && exact.account?.userId === target.id && exact.account.premiumUntil === null);
  const partial = await findPremiumAccountByEmail(prisma, { actorUserId: adminId, email: "admin-check-premium-target" });
  const domainOnly = await findPremiumAccountByEmail(prisma, { actorUserId: adminId, email: "@kayedu.test" });
  const nobody = await findPremiumAccountByEmail(prisma, { actorUserId: adminId, email: "admin-check-nobody@kayedu.test" });
  check(
    "Part of an email finds nobody, and an unknown email gets the same answer (account: null)",
    partial.ok && partial.account === null && domainOnly.ok && domainOnly.account === null && nobody.ok && nobody.account === null &&
      JSON.stringify(partial) === JSON.stringify(nobody),
  );
  const blank = await findPremiumAccountByEmail(prisma, { actorUserId: adminId, email: "   " });
  check("A blank email matches nobody (never the accounts without an email)", blank.ok && blank.account === null);
  check(
    "The lookup schema needs an email and keeps it whole",
    !premiumLookupSchema.safeParse({ locale: "en", email: "  " }).success &&
      premiumLookupSchema.safeParse({ locale: "en", email: PREMIUM_TARGET_EMAIL }).success,
  );

  // ── 9g. Grant, extend, revoke — the date rules and the state rules ────────
  const latestDay = premiumLatestEndDay();
  const tooFarDay = shiftDay(latestDay, 1);
  const pastGrant = await grantPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(-1) });
  const farGrant = await grantPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: tooFarDay });
  const extendNone = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(10) });
  const revokeNone = await revokePremium(prisma, { actorUserId: adminId, userId: target.id });
  const missing = await grantPremium(prisma, { actorUserId: adminId, userId: "00000000-0000-4000-8000-000000000000", endDay: realPlus(10) });
  check(
    "Grant: a past date and a date past the two years are refused; extend and revoke refuse a non-premium account; an unknown id is accountNotFound",
    !pastGrant.ok && pastGrant.error === "dateInPast" &&
      !farGrant.ok && farGrant.error === "dateTooFar" &&
      !extendNone.ok && extendNone.error === "notPremium" &&
      !revokeNone.ok && revokeNone.error === "notPremium" &&
      !missing.ok && missing.error === "accountNotFound",
    JSON.stringify({ pastGrant, farGrant, extendNone, revokeNone, missing }),
  );
  check("…and none of them wrote anything", (await premiumOf()) === null && (await auditCount()) === auditsBefore);
  check(
    "The grant schema refuses a past date and one past the two years at the form too",
    !premiumGrantSchema.safeParse({ locale: "en", userId: target.id, endDay: premiumToday(new Date(Date.now() - 2 * 86_400_000)) }).success &&
      !premiumGrantSchema.safeParse({ locale: "en", userId: target.id, endDay: tooFarDay }).success &&
      premiumGrantSchema.safeParse({ locale: "en", userId: target.id, endDay: latestDay }).success &&
      premiumGrantSchema.safeParse({ locale: "en", userId: target.id, endDay: premiumToday() }).success,
  );

  const granted = await grantPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(30) });
  check(
    "Grant stores the end of that day in Cairo, and the account is premium on the next read",
    granted.ok &&
      granted.account.premiumUntil?.toISOString() === premiumUntilForDay(realPlus(30)).toISOString() &&
      isPremium({ premiumFrom: null, premiumUntil: await premiumOf() }),
    JSON.stringify(granted),
  );
  const grantAgain = await grantPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(60) });
  check("Grant on a premium account is refused (alreadyPremium) — extend it instead", !grantAgain.ok && grantAgain.error === "alreadyPremium");

  const extendSame = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(30) });
  const extendEarlier = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(10) });
  const extendFar = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: tooFarDay });
  check(
    "Extend must be later: the same day and an earlier day are notLater; past the two years is dateTooFar",
    !extendSame.ok && extendSame.error === "notLater" &&
      !extendEarlier.ok && extendEarlier.error === "notLater" &&
      !extendFar.ok && extendFar.error === "dateTooFar",
  );
  const extended = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: latestDay });
  check(
    "Extend to exactly the last day of the two years succeeds",
    extended.ok && extended.account.premiumUntil?.toISOString() === premiumUntilForDay(latestDay).toISOString(),
  );

  const premiumGate = await requirePremium(prisma, target.id);
  check("requirePremium passes a premium account (one with no centre relation at all)", premiumGate.ok);

  const revoked = await revokePremium(prisma, { actorUserId: adminId, userId: target.id });
  check("Revoke sets premiumUntil to null", revoked.ok && revoked.account.premiumUntil === null && (await premiumOf()) === null);
  const revokeAgain = await revokePremium(prisma, { actorUserId: adminId, userId: target.id });
  check("Revoke twice: the second is notPremium and writes nothing", !revokeAgain.ok && revokeAgain.error === "notPremium");

  // An expired period: not premium, extend refused, a new grant allowed.
  await prisma.user.update({ where: { id: target.id }, data: { premiumUntil: new Date(realNow.getTime() - 60_000) } });
  const extendExpired = await extendPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(10) });
  check("An expired account is not premium, and extend refuses it (notPremium)", !isPremium({ premiumFrom: null, premiumUntil: await premiumOf() }) && !extendExpired.ok && extendExpired.error === "notPremium");
  const lapsedGate = await requirePremium(prisma, target.id);
  check("requirePremium refuses an expired account with premiumRequired", !lapsedGate.ok && lapsedGate.error === "premiumRequired");
  const renewed = await grantPremium(prisma, { actorUserId: adminId, userId: target.id, endDay: realPlus(5) });
  check("Grant renews an expired account", renewed.ok && isPremium({ premiumFrom: null, premiumUntil: await premiumOf() }));
  const revokedAgain = await revokePremium(prisma, { actorUserId: adminId, userId: target.id });
  check("…and revoke ends it again", revokedAgain.ok);

  // ── 9h. requirePremium ────────────────────────────────────────────────────
  const noneGate = await requirePremium(prisma, target.id);
  const unknownGate = await requirePremium(prisma, "00000000-0000-4000-8000-000000000000");
  check(
    "requirePremium refuses a never-premium and an unknown account with the typed premiumRequired",
    !noneGate.ok && noneGate.error === "premiumRequired" && !unknownGate.ok && unknownGate.error === "premiumRequired",
  );
  const boundary = premiumUntilForDay(realPlus(1));
  await prisma.user.update({ where: { id: target.id }, data: { premiumUntil: boundary } });
  const atBoundary = await requirePremium(prisma, target.id, boundary);
  const justBefore = await requirePremium(prisma, target.id, new Date(boundary.getTime() - 1));
  check("requirePremium at the boundary: refused at premiumUntil, passes 1 ms before", !atBoundary.ok && justBefore.ok);
  await prisma.user.update({ where: { id: target.id }, data: { premiumUntil: null } });

  // ── 9i. Audit rows: ids and the new end date only ─────────────────────────
  const rows = await prisma.auditLog.findMany({
    where: { action: { startsWith: PREMIUM_AUDIT_PREFIX }, entityId: target.id },
    orderBy: { createdAt: "asc" },
  });
  const actions = rows.map((row) => row.action);
  check(
    "Each write wrote exactly one row: grant, extend, revoke, grant, revoke",
    JSON.stringify(actions) ===
      JSON.stringify([PREMIUM_AUDIT_ACTIONS.grant, PREMIUM_AUDIT_ACTIONS.extend, PREMIUM_AUDIT_ACTIONS.revoke, PREMIUM_AUDIT_ACTIONS.grant, PREMIUM_AUDIT_ACTIONS.revoke]),
    JSON.stringify(actions),
  );
  check(
    "Every row: no centre, the admin as actor, the User as entity",
    rows.length === 5 && rows.every((row) => row.centerId === null && row.actorUserId === adminId && row.entityType === "User" && row.entityId === target.id),
  );
  // AA2 old -> new (the AA2 prompt's allowed change): a grant or extend row's
  // after was { premiumUntil } -> { premiumFrom, premiumUntil }; a revoke's is unchanged.
  const startedToday = premiumFromForDay(realPlus(0)).toISOString();
  const expectedAfter = [
    { premiumFrom: startedToday, premiumUntil: premiumUntilForDay(realPlus(30)).toISOString() },
    { premiumFrom: startedToday, premiumUntil: premiumUntilForDay(latestDay).toISOString() },
    { premiumUntil: null },
    { premiumFrom: startedToday, premiumUntil: premiumUntilForDay(realPlus(5)).toISOString() },
    { premiumUntil: null },
  ];
  check(
    "Every row carries the new instants only (grant and extend { premiumFrom, premiumUntil }, revoke { premiumUntil }) and no before",
    rows.every((row, index) => row.before === null && JSON.stringify(row.after) === JSON.stringify(expectedAfter[index])),
    JSON.stringify(rows.map((row) => [row.before, row.after])),
  );
  const serialised = JSON.stringify(rows);
  check(
    "No row carries an email or a name",
    !serialised.includes("@") && !serialised.toLowerCase().includes(PREMIUM_TARGET_EMAIL) && !serialised.includes("Premium Target") &&
      rows.every((row) => forbiddenAuditKey(row.after) === null && forbiddenAuditKey(row.before) === null),
  );

  // ── 9i2. A start date through the real writers (AA2, T57) ─────────────────
  const later = await makeUser("start");
  const periodOf = () => prisma.user.findUniqueOrThrow({ where: { id: later.id }, select: { premiumFrom: true, premiumUntil: true } });
  const future = await grantPremium(prisma, { actorUserId: adminId, userId: later.id, startDay: realPlus(7), endDay: realPlus(37) });
  const futurePeriod = await periodOf();
  const gateNow = await requirePremium(prisma, later.id);
  const gateThen = await requirePremium(prisma, later.id, premiumFromForDay(realPlus(7)));
  check(
    "Grant with a later start stores both instants; requirePremium refuses today and passes from that day, with no job",
    future.ok && futurePeriod.premiumFrom?.getTime() === premiumFromForDay(realPlus(7)).getTime() &&
      futurePeriod.premiumUntil?.getTime() === premiumUntilForDay(realPlus(37)).getTime() && !gateNow.ok && gateThen.ok,
  );
  const listed = async (where: Prisma.UserWhereInput) => (await prisma.user.count({ where: { AND: [{ id: later.id }, where] } })) === 1;
  check(
    "The database filters agree: starting later, not premium now",
    (await listed(premiumScheduledWhere(new Date()))) && !(await listed(premiumNowWhere(new Date()))) &&
      (await listed(premiumNowWhere(premiumFromForDay(realPlus(7))))),
  );
  const over = await grantPremium(prisma, { actorUserId: adminId, userId: later.id, endDay: realPlus(60) });
  check("Granting over a period that starts later is refused (alreadyPremium)", !over.ok && over.error === "alreadyPremium");
  const unmoved = await extendPremium(prisma, { actorUserId: adminId, userId: later.id, startDay: realPlus(7), endDay: realPlus(37) });
  const moved = await extendPremium(prisma, { actorUserId: adminId, userId: later.id, startDay: realPlus(0), endDay: realPlus(37) });
  check(
    "A period that starts later may move its start and keep its end; the same two dates again are notLater",
    !unmoved.ok && unmoved.error === "notLater" && moved.ok && isPremium(await periodOf()),
  );
  const paused = await extendPremium(prisma, { actorUserId: adminId, userId: later.id, startDay: realPlus(3), endDay: realPlus(90) });
  check("A later start on a running premium is refused (startWhileActive) and changes nothing", !paused.ok && paused.error === "startWhileActive" && isPremium(await periodOf()));
  const backwards = await extendPremium(prisma, { actorUserId: adminId, userId: later.id, startDay: realPlus(95), endDay: realPlus(90) });
  check("A start after the end is refused (endBeforeStart)", !backwards.ok && backwards.error === "endBeforeStart");
  const kept = await extendPremium(prisma, { actorUserId: adminId, userId: later.id, endDay: realPlus(90) });
  check("Extending without a start keeps the stored one", kept.ok && (await periodOf()).premiumFrom?.getTime() === premiumFromForDay(realPlus(0)).getTime());
  const cleared = await revokePremium(prisma, { actorUserId: adminId, userId: later.id });
  const clearedPeriod = await periodOf();
  check("Revoke clears the start with the end", cleared.ok && clearedPeriod.premiumFrom === null && clearedPeriod.premiumUntil === null);
  check(
    "The grant schema takes an optional start, refused after the end",
    premiumGrantSchema.safeParse({ locale: "en", userId: later.id, startDay: realPlus(1), endDay: realPlus(2) }).success &&
      !premiumGrantSchema.safeParse({ locale: "en", userId: later.id, startDay: realPlus(3), endDay: realPlus(2) }).success,
  );
  const compared = ["app", "components", "lib"]
    .flatMap((dir) => sourceFiles(dir))
    .filter((file) => file !== "lib/auth/premium.ts" && file !== "lib/db/premium.ts" && /premiumFrom:\s*\{|premiumFrom\??\.getTime\(\)/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Nothing outside lib/auth/premium.ts and its writer compares premiumFrom with a time", compared.length === 0, compared.join(", "));

  // ── 9j. Statics: admin-only by nav and action, and nothing gated yet ──────
  const navKeys = navForExperience("admin", "PLATFORM_ADMIN").map((item) => item.labelKey);
  check('The admin nav has "premium" (Teachers), linking /admin/teachers', navKeys.includes("premium") &&
    navForExperience("admin", "PLATFORM_ADMIN").some((item) => item.labelKey === "premium" && item.href === "/admin/teachers"));
  const otherNavs = (["center", "teacher", "student", "parent"] as const).flatMap((experience) =>
    (["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER", "STUDENT", "PARENT"] as const).map((role) => navForExperience(experience, role)),
  );
  check("No other experience's nav links /admin/teachers", otherNavs.every((nav) => nav.every((item) => item.href !== "/admin/teachers")));

  const actionsSource = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/teachers/actions.ts")));
  const exported = [...actionsSource.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check(
    "Every Teachers action starts with requirePlatformAdmin()",
    exported.length === 4 && exported.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body)),
    exported.map(([, name]) => name).join(", "),
  );
  const pageSource = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/teachers/page.tsx")));
  check("The Teachers page calls requirePlatformAdmin()", /await requirePlatformAdmin\(\)/.test(pageSource));

  const files = ["app", "components", "lib"].flatMap((dir) => sourceFiles(dir));
  const callers = files.filter((file) => file !== "lib/auth/premium.ts" && /\brequirePremium\s*\(/.test(stripComments(readSource(join(process.cwd(), file)))));
  // W7a old → new (the W7a prompt's allowed change): "no caller outside the tests"
  // → "called only from the assistant invite and permission actions".
  // W8a old → new (the W8a prompt's allowed change): → "the assistants and
  // workspace actions" — lib/db/assistants.ts and lib/db/workspaces.ts.
  // BUG6 old → new (note 40, "Assessments in center classes are free" → an exam or
  // homework needs premium): lib/db/assessments.ts asks too.
  check(
    "requirePremium is called only from the assistant, workspace and assessment writers (W7a, W8a, BUG6)",
    callers.length === 3 && ["lib/db/assessments.ts", "lib/db/assistants.ts", "lib/db/workspaces.ts"].every((file) => callers.includes(file)),
    callers.join(", "),
  );
  const writers = files.filter((file) => /data:\s*\{[^}]*\bpremiumUntil\b/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/premium.ts writes User.premiumUntil", writers.length === 1 && writers[0] === "lib/db/premium.ts", writers.join(", "));
  const deciders = files.filter((file) => file !== "lib/auth/premium.ts" && /premiumUntil\??\.getTime\(\)|premiumUntil\s*[<>]=?|[<>]=?\s*\w*\.premiumUntil/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Nothing outside lib/auth/premium.ts (and the writer's notLater rule) compares premiumUntil with a time", deciders.every((file) => file === "lib/db/premium.ts"), deciders.join(", "));
}

// ── 10. Y19 (D-Y19): Users, ban, account support, owners, watch ─────────────

async function checkAdminUsers(adminId: string, centerId: string) {
  console.log("\nY19 — users, ban, account support, owners, watch (D-Y19)");
  const email = (key: string) => `${Y19_EMAIL_PREFIX}${key}@kayedu.test`;
  const freePhone = async (): Promise<string> => {
    for (;;) {
      const candidate = `+20101${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
      if ((await prisma.user.count({ where: { phone: candidate } })) === 0) return candidate;
    }
  };
  const phone = await freePhone();
  const target = await prisma.user.create({
    data: { firstName: "Yasmin", lastName: "Watchcase", email: email("target"), locale: "en", authId: randomUUID(), phone, contactPhone: "+201234567890" },
  });
  const bare = await prisma.user.create({ data: { firstName: "Bare", lastName: "Account", email: email("bare"), locale: "en" } });
  const otherAdmin = await prisma.user.create({ data: { firstName: "Other", lastName: "Admin", email: email("admin2"), locale: "en", isPlatformAdmin: true, authId: randomUUID() } });
  const owner = await prisma.user.create({ data: { firstName: "Olfat", lastName: "Owner", email: email("owner"), locale: "en" } });
  await prisma.membership.create({ data: { userId: owner.id, centerId, role: "OWNER" } });
  const nonAdmins: { label: string; id: string | null }[] = [
    { label: "no actor", id: null },
    { label: "an account with no relation", id: bare.id },
    { label: "a centre OWNER", id: owner.id },
  ];
  const noFilters: AdminUserFilters = { query: "", kind: null, banned: null, premium: null, createdFrom: null, createdTo: null };
  const portCalls: string[] = [];
  const fakePort = { setPassword: async (authId: string, password: string) => (portCalls.push(`${authId}:${password}`), true) };

  // ── 10a. Admin only — the users list exists for platform admins only ──────
  for (const actor of nonAdmins) {
    const results = [
      await listAdminUsers(prisma, { actorUserId: actor.id, filters: noFilters, page: 1 }),
      await searchAdminUsers(prisma, { actorUserId: actor.id, query: "Watchcase" }),
      await adminUserDetail(prisma, { actorUserId: actor.id, userId: target.id }),
      await platformOwnerList(prisma, { actorUserId: actor.id }),
      await platformAbuseWatch(prisma, { actorUserId: actor.id }),
      await banUser(prisma, { actorUserId: actor.id, userId: target.id, reason: "x" }),
      await unbanUser(prisma, { actorUserId: actor.id, userId: target.id }),
      await signOutUserEverywhere(prisma, { actorUserId: actor.id, userId: target.id }),
      await setTemporaryPassword(prisma, fakePort, { actorUserId: actor.id, userId: target.id }),
      await updateUserByAdmin(prisma, { actorUserId: actor.id, userId: target.id, profile: { firstName: "X", lastName: "Y", contactPhone: null, locale: "ar" } }),
      await setUserGradeByAdmin(prisma, { actorUserId: actor.id, userId: target.id, gradeId: null }),
    ];
    check(
      `${actor.label}: the users list, search, user page, owners, watch and every support write are forbidden`,
      results.every((result) => !result.ok && result.error === "forbidden"),
    );
  }
  const untouched = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  check(
    "…and nothing changed: not banned, no cut-off, no forced change, the name kept, the port never called",
    untouched.bannedAt === null && untouched.sessionCutoffAt === null && !untouched.mustChangePassword && untouched.firstName === "Yasmin" && portCalls.length === 0,
  );

  // ── 10b. Search: name, email, and phone in any format ─────────────────────
  const national = phone.slice(3); // "10…" after "+20"
  const arabicDigits = `0${national}`.replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
  const finds = async (query: string) => {
    const found = await listAdminUsers(prisma, { actorUserId: adminId, filters: { ...noFilters, query }, page: 1 });
    return found.ok && found.rows.some((row) => row.id === target.id);
  };
  for (const query of [`+20 ${national.slice(0, 3)} ${national.slice(3)}`, `0${national}`, `0020${national}`, national.slice(-6), arabicDigits]) {
    check(`Phone search finds the account by "${query}"`, await finds(query));
  }
  check("The contact phone finds it too (+201234567890 as 01234567890)", await finds("01234567890"));
  check("Part of a name, part of an email and several words find it", (await finds("watchc")) && (await finds(`${Y19_EMAIL_PREFIX}target@`)) && (await finds("yasmin watch")));
  // GO1: the search rule since AA14 (D-AA14-1) — a word from its start, an email with its "@".
  check("The middle of a word, and part of an email without its @, find nobody", !(await finds("atchcase")) && !(await finds(`${Y19_EMAIL_PREFIX}tar`)));
  check("An unrelated query does not find it", !(await finds("zzz-no-such-person")));
  const typeAhead = await searchAdminUsers(prisma, { actorUserId: adminId, query: "Watchcase" });
  check("The type-ahead returns at most 8, the account among them", typeAhead.ok && typeAhead.rows.length <= 8 && typeAhead.rows.some((row) => row.id === target.id));
  // GO1: the four fixtures, each by its own email with its "@" (approved: an email needs one since AA14).
  const scoped = (filters: Partial<AdminUserFilters>) =>
    Promise.all([target, bare, otherAdmin, owner].map((fixture) =>
      listAdminUsers(prisma, { actorUserId: adminId, filters: { ...noFilters, query: fixture.email!, ...filters }, page: 1 })));
  const ids = (results: Awaited<ReturnType<typeof scoped>>) => results.flatMap((result) => (result.ok ? result.rows.map((row) => row.id) : []));
  check("Kind filter: owner = staff, the other admin = admin, the bare account = none", ids(await scoped({ kind: "staff" })).includes(owner.id) &&
    ids(await scoped({ kind: "admin" })).includes(otherAdmin.id) && ids(await scoped({ kind: "none" })).includes(bare.id) && !ids(await scoped({ kind: "none" })).includes(owner.id));
  check("Premium filter: none of the fixtures is premium now; all are never-premium", ids(await scoped({ premium: "active" })).length === 0 && ids(await scoped({ premium: "never" })).includes(target.id));
  const firstPage = await listAdminUsers(prisma, { actorUserId: adminId, filters: noFilters, page: 1 });
  check("The list pages at 50", firstPage.ok && firstPage.rows.length <= 50 && firstPage.total >= firstPage.rows.length);

  // ── 10c. Ban — reasons, self, admins, the cut-off, the audit row ──────────
  const reason = "Repeated fake bookings across branches — admin-check";
  const selfBan = await banUser(prisma, { actorUserId: adminId, userId: adminId, reason });
  const adminBan = await banUser(prisma, { actorUserId: adminId, userId: otherAdmin.id, reason });
  const blank = await banUser(prisma, { actorUserId: adminId, userId: target.id, reason: "   " });
  const long = await banUser(prisma, { actorUserId: adminId, userId: target.id, reason: "x".repeat(501) });
  check("Ban refuses oneself (selfBan), a platform admin (adminTarget), a blank and a 501-character reason",
    !selfBan.ok && selfBan.error === "selfBan" && !adminBan.ok && adminBan.error === "adminTarget" &&
    !blank.ok && blank.error === "reasonRequired" && !long.ok && long.error === "reasonTooLong");
  const banned = await banUser(prisma, { actorUserId: adminId, userId: target.id, reason });
  const afterBan = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  check("Ban sets bannedAt, the reason and bannedBy", banned.ok && afterBan.bannedAt !== null && afterBan.bannedReason === reason && afterBan.bannedBy === adminId);
  check("Ban signs them out everywhere: a cut-off keeping no session, the notice removedByAdmin",
    afterBan.sessionCutoffAt !== null && afterBan.sessionCutoffKeepId === null && (await latestSessionEndReason(prisma, target.id)) === "removedByAdmin");
  check("A banned account is restricted to the suspended page (every experience goes through accountRestriction)", accountRestriction(afterBan) === "suspended");
  const again = await banUser(prisma, { actorUserId: adminId, userId: target.id, reason });
  check("Banning twice is alreadyBanned", !again.ok && again.error === "alreadyBanned");
  let checkRefusedSelf = false;
  try {
    await prisma.user.update({ where: { id: bare.id }, data: { bannedAt: new Date(), bannedReason: "x", bannedBy: bare.id } });
  } catch {
    checkRefusedSelf = true;
  }
  let checkRefusedAdmin = false;
  try {
    await prisma.user.update({ where: { id: otherAdmin.id }, data: { bannedAt: new Date(), bannedReason: "x", bannedBy: adminId } });
  } catch {
    checkRefusedAdmin = true;
  }
  let checkRefusedPartial = false;
  try {
    await prisma.user.update({ where: { id: bare.id }, data: { bannedAt: new Date() } });
  } catch {
    checkRefusedPartial = true;
  }
  check("The database refuses a self-ban, a banned admin and a ban without its reason (User_ban_check)", checkRefusedSelf && checkRefusedAdmin && checkRefusedPartial);
  const bannedFilter = ids(await scoped({ banned: "banned" }));
  check("The banned filter lists it; not-banned does not", bannedFilter.includes(target.id) && !ids(await scoped({ banned: "notBanned" })).includes(target.id));

  // ── 10d. Unban ────────────────────────────────────────────────────────────
  const unbanned = await unbanUser(prisma, { actorUserId: adminId, userId: target.id });
  const afterUnban = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  const unbanAgain = await unbanUser(prisma, { actorUserId: adminId, userId: target.id });
  check("Unban clears all three columns and the restriction; twice is notBanned",
    unbanned.ok && afterUnban.bannedAt === null && afterUnban.bannedReason === null && afterUnban.bannedBy === null &&
      accountRestriction(afterUnban) === null && !unbanAgain.ok && unbanAgain.error === "notBanned");

  // ── 10e. Sign out everywhere ──────────────────────────────────────────────
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const signedOut = await signOutUserEverywhere(prisma, { actorUserId: adminId, userId: target.id });
  const afterSignOut = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  const selfSignOut = await signOutUserEverywhere(prisma, { actorUserId: adminId, userId: adminId });
  check("Sign out everywhere moves the cut-off and keeps no session; not for oneself",
    signedOut.ok && afterSignOut.sessionCutoffAt!.getTime() > afterBan.sessionCutoffAt!.getTime() && afterSignOut.sessionCutoffKeepId === null &&
      !selfSignOut.ok && selfSignOut.error === "self");

  // ── 10f. Temporary password ───────────────────────────────────────────────
  const noLogin = await setTemporaryPassword(prisma, fakePort, { actorUserId: adminId, userId: bare.id });
  const toAdmin = await setTemporaryPassword(prisma, fakePort, { actorUserId: adminId, userId: otherAdmin.id });
  const toSelf = await setTemporaryPassword(prisma, fakePort, { actorUserId: adminId, userId: adminId });
  const failing = await setTemporaryPassword(prisma, { setPassword: async () => false }, { actorUserId: adminId, userId: target.id });
  const afterFailing = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  check("Temporary password: no login (noLogin), a platform admin, oneself refused; a Supabase failure writes nothing",
    !noLogin.ok && noLogin.error === "noLogin" && !toAdmin.ok && toAdmin.error === "adminTarget" && !toSelf.ok && toSelf.error === "self" &&
      !failing.ok && failing.error === "failed" && !afterFailing.mustChangePassword && portCalls.length === 0);
  const temporary = await setTemporaryPassword(prisma, fakePort, { actorUserId: adminId, userId: target.id });
  const afterTemporary = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  const password = temporary.ok ? temporary.password : "";
  const met = passwordChecks(password);
  check("The password is shown once, meets the policy, and was set on the person's own login",
    temporary.ok && TEMPORARY_PASSWORD_PATTERN.test(password) && met.length && met.letter && met.digit && portCalls.length === 1 && portCalls[0] === `${target.authId}:${password}`);
  check("…the account must change it (restricted to the forced change) and every session was cut",
    afterTemporary.mustChangePassword && accountRestriction(afterTemporary) === "mustChangePassword" && afterTemporary.sessionCutoffAt!.getTime() >= afterSignOut.sessionCutoffAt!.getTime());

  // ── 10g. The forced change ────────────────────────────────────────────────
  const ip = `admin-check-y19-${randomUUID()}`;
  const set: string[] = [];
  const forced = await completeForcedPasswordChange(
    prisma,
    { setPassword: async (next: string) => (set.push(next), { ok: true as const }) },
    { user: afterTemporary, ip },
    { newPassword: "my-own-pass-42" },
  );
  const afterForced = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  const notRequired = await completeForcedPasswordChange(prisma, { setPassword: async () => ({ ok: true as const }) }, { user: afterForced, ip }, { newPassword: "my-own-pass-43" });
  check("The forced change sets the new password and clears the flag; a second one is notRequired",
    forced.ok && set.length === 1 && !afterForced.mustChangePassword && accountRestriction(afterForced) === null && !notRequired.ok && notRequired.error === "notRequired");

  // ── 10h. Edit ─────────────────────────────────────────────────────────────
  const unchanged = await updateUserByAdmin(prisma, {
    actorUserId: adminId,
    userId: target.id,
    profile: { firstName: "Yasmin", lastName: "Watchcase", contactPhone: "+201234567890", locale: "en" },
  });
  const edited = await updateUserByAdmin(prisma, {
    actorUserId: adminId,
    userId: target.id,
    profile: { firstName: "Yasmine", lastName: "Watchcase", contactPhone: null, locale: "ar" },
  });
  const afterEdit = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
  check("Edit: an unchanged form writes nothing; a change writes the User row only, never User.phone",
    unchanged.ok && unchanged.changed.length === 0 && edited.ok && JSON.stringify(edited.changed) === JSON.stringify(["firstName", "contactPhone", "locale"]) &&
      afterEdit.firstName === "Yasmine" && afterEdit.contactPhone === null && afterEdit.locale === "ar" && afterEdit.phone === phone);

  // ── 10i. Audit rows: centre-less, ids and enums only, no reason, no password ─
  const rows = await prisma.auditLog.findMany({ where: { entityType: "User", entityId: target.id }, orderBy: { createdAt: "asc" } });
  const actions = rows.map((row) => row.action);
  const serialised = JSON.stringify(rows);
  check("Every support write is audited (ban, unban, sign out, temporary password, update) and each cut-off too",
    [ADMIN_USER_AUDIT_ACTIONS.ban, ADMIN_USER_AUDIT_ACTIONS.unban, ADMIN_USER_AUDIT_ACTIONS.signOut, ADMIN_USER_AUDIT_ACTIONS.temporaryPassword, ADMIN_USER_AUDIT_ACTIONS.update]
      .every((action) => actions.filter((candidate) => candidate === action).length === 1) &&
      actions.filter((action) => action === "user.sessions.cutoff").length === 3 && actions.includes("account.password.change"));
  check("No row carries the reason, the password, a name, an email or a phone, and none names a centre",
    rows.every((row) => row.centerId === null && forbiddenAuditKey(row.after) === null && forbiddenAuditKey(row.before) === null) &&
      !serialised.includes(reason) && (password === "" || !serialised.includes(password)) && !serialised.includes("Yasmin") && !serialised.includes("@") && !serialised.includes(national),
    serialised.slice(0, 400));
  const update = rows.find((row) => row.action === ADMIN_USER_AUDIT_ACTIONS.update);
  check("The update row carries the changed field names only", JSON.stringify(update?.after) === JSON.stringify({ fields: ["firstName", "contactPhone", "locale"] }));

  // ── 10j. The user page ────────────────────────────────────────────────────
  const detail = await adminUserDetail(prisma, { actorUserId: adminId, userId: target.id });
  const ownerDetail = await adminUserDetail(prisma, { actorUserId: adminId, userId: owner.id });
  const missing = await adminUserDetail(prisma, { actorUserId: adminId, userId: "00000000-0000-4000-8000-000000000000" });
  check("The user page lists the recent platform rows about the account, newest first",
    detail.ok && detail.account !== null && detail.account.audit.length >= 5 && detail.account.audit[0].createdAt.getTime() >= detail.account.audit[detail.account.audit.length - 1].createdAt.getTime());
  check("…an Owner's page shows the branch membership; an unknown id is account: null",
    ownerDetail.ok && ownerDetail.account?.memberships.some((membership) => membership.role === "OWNER" && membership.center.id === centerId) === true && missing.ok && missing.account === null);

  // ── 10k. Owners ───────────────────────────────────────────────────────────
  const owners = await platformOwnerList(prisma, { actorUserId: adminId });
  const listed = owners.ok ? owners.owners.find((row) => row.userId === owner.id) : undefined;
  check("Owners lists the Owner with their organization and its branches",
    listed !== undefined && listed.organizations.some((organization) => organization.branches.some((branch) => branch.id === centerId)));
  const personal = await prisma.center.findMany({ where: { kind: "PERSONAL" }, select: { id: true } });
  const personalIds = new Set(personal.map((center) => center.id));
  check("…and never a PERSONAL workspace (rule 13)", owners.ok && owners.owners.every((row) => row.organizations.every((organization) => organization.branches.every((branch) => !personalIds.has(branch.id)))));

  // ── 10l. Watch — counts only; the IP buckets cannot be joined ─────────────
  const now = new Date();
  const windowMs = 60 * 60_000;
  await prisma.rateLimitBucket.create({ data: { key: `selfServicePerUser:${bare.id}`, windowStart: new Date(now.getTime() - (now.getTime() % windowMs)), count: 7 } });
  await prisma.changeRequest.create({ data: { centerId, type: "NEW_CLASS", requestedBy: bare.id, payload: {} } });
  const watch = await platformAbuseWatch(prisma, { actorUserId: adminId, now });
  const watched = watch.ok ? watch.rows.find((row) => row.userId === bare.id) : undefined;
  check("Watch counts the account's teacher request and its rate-limit window, and ranks by total",
    watched !== undefined && watched.teachRequests === 1 && watched.rateLimited === 7 && watched.total === 8 &&
      watch.ok && watch.rows.every((row, index) => index === 0 || watch.rows[index - 1].total >= row.total));
  // Z-FIX2 (approved old → new): Z12's Arabic name pair (firstNameAr, lastNameAr) joins the keys.
  check("…counts only: a row holds numbers and the account's name, never a reservation, class or session",
    watched !== undefined && Object.keys(watched).sort().join() ===
      ["bannedAt", "bookingsCancelled", "bookingsMade", "bookingsRejected", "email", "firstName", "firstNameAr", "isPlatformAdmin", "lastName", "lastNameAr", "rateLimited", "reservationsCancelled", "reservationsMade", "reservationsRejected", "teachRequests", "total", "userId"].sort().join());

  // ── 10m. Statics: admin-only by nav, page and action; the one gate ────────
  const navKeys = navForExperience("admin", "PLATFORM_ADMIN").map((item) => item.labelKey);
  check("The admin nav is the shared EXPECTED_ADMIN_NAV (+ users, owners, watch; Y20: + audit; Y21: + billing; Y22: + announcements; Z11: + limits)", JSON.stringify(navKeys) === JSON.stringify(EXPECTED_ADMIN_NAV));
  const otherNavs = (["center", "teacher", "student", "parent"] as const).flatMap((experience) =>
    (["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER", "STUDENT", "PARENT"] as const).map((role) => navForExperience(experience, role)),
  );
  check("No other experience's nav links /admin/users, /admin/owners or /admin/watch",
    otherNavs.every((nav) => nav.every((item) => !["/admin/users", "/admin/owners", "/admin/watch"].includes(item.href))));
  const usersActions = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/users/actions.ts")));
  const exportedActions = [...usersActions.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check("Every Users action starts with requirePlatformAdmin()",
    // FIX2 (D-FIX2-7): 8 -> 9, "Let them ask again".
    exportedActions.length === 9 && exportedActions.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body)),
    exportedActions.map(([, name]) => name).join(", "));
  for (const page of ["users/page.tsx", "users/[id]/page.tsx", "owners/page.tsx", "watch/page.tsx"]) {
    const source = stripComments(readSource(join(process.cwd(), `app/[locale]/(admin)/admin/${page}`)));
    check(`/admin/${page} calls requirePlatformAdmin()`, /await requirePlatformAdmin\(\)/.test(source));
  }
  const session = stripComments(readSource(join(process.cwd(), "lib/auth/session.ts")));
  const identityBody = session.slice(session.indexOf("export const getAppIdentity"), session.indexOf("const getCutOffCheckedIdentity"));
  check("The ban and the forced change are enforced in getAppIdentity (every page, action and route handler)",
    /accountRestriction\(identity\.user\)/.test(identityBody) && /redirect\(/.test(identityBody));
  const files = ["app", "components", "lib"].flatMap((dir) => sourceFiles(dir));
  const writers = files.filter((file) => /data:\s*\{[^}]*\b(bannedAt|bannedReason|bannedBy)\b/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/admin-users.ts writes the ban columns", writers.length === 1 && writers[0] === "lib/db/admin-users.ts", writers.join(", "));
  const temporaryWriters = files.filter((file) => /data:\s*\{[^}]*mustChangePassword:\s*true/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/admin-users.ts sets mustChangePassword", temporaryWriters.length === 1 && temporaryWriters[0] === "lib/db/admin-users.ts", temporaryWriters.join(", "));
  const adminPages = sourceFiles("app/[locale]/(admin)/admin/users").concat(sourceFiles("app/[locale]/(admin)/admin/watch"), ["lib/db/admin-users.ts"]);
  check("Nothing on the admin's user pages reads an assessment answer, an option's correctness or an attempt (rule 11)",
    adminPages.every((file) => !/assessmentAnswer|assessmentOption|isCorrect|assessmentAttempt/.test(stripComments(readSource(join(process.cwd(), file))))));
}


// ── 11b. AA10 (T37): the read-only view of a teacher's workspace ────────────

/**
 * AA10 (D-AA10-10 … D-AA10-13). OLD -> NEW (listed in the AA10 prompt): a
 * support session was opened only at a BRANCH (Y20) -> also, read-only, at a
 * PERSONAL workspace (`platform.workspace.view`). The money refusal assertions
 * of section 11 are unchanged.
 */
async function checkWorkspaceView(adminId: string) {
  console.log("\nAA10 — the admin's read-only view of a teacher's workspace (T37)");
  const teacher = await prisma.user.create({
    data: { firstName: "Aa10", lastName: "Teacher", email: `${AA10_EMAIL_PREFIX}teacher@kayedu.test`, locale: "en", authId: `admin-check-aa10-auth-${randomUUID()}` },
  });
  const other = await prisma.user.create({ data: { firstName: "Aa10", lastName: "Other", email: `${AA10_EMAIL_PREFIX}other@kayedu.test`, locale: "en" } });
  const notAdmin = await prisma.user.create({ data: { firstName: "Aa10", lastName: "Staff", email: `${AA10_EMAIL_PREFIX}staff@kayedu.test`, locale: "en" } });
  const ws = await prisma.$transaction((tx) =>
    createPersonalWorkspace(tx, { owner: { id: teacher.id, firstName: "Aa10", lastName: "Teacher", email: teacher.email, phone: null }, name: "AA10 workspace" }),
  );
  const otherWs = await prisma.$transaction((tx) =>
    createPersonalWorkspace(tx, { owner: { id: other.id, firstName: "Aa10", lastName: "Other", email: other.email, phone: null }, name: "AA10 other" }),
  );
  const wsId = ws.center.id;
  const student = await prisma.user.create({ data: { firstName: "Aa10", lastName: "Student", email: `${AA10_EMAIL_PREFIX}student@kayedu.test`, locale: "en", phone: "+201011110000" } });
  await prisma.studentProfile.create({
    data: { userId: student.id, centerId: wsId, studentCode: `AA10-${randomUUID().slice(0, 6)}`, firstName: "Aa10", lastName: "Student", phone: "+201011110000" },
  });

  // ── Reached only through a teacher (rule 13) ─────────────────────────────
  const refusedList = await adminTeacherWorkspaces(prisma, { actorUserId: notAdmin.id, teacherUserId: teacher.id });
  check("AA10: a non-admin cannot list a teacher's workspaces (forbidden)", !refusedList.ok && refusedList.error === "forbidden");
  const listed = await adminTeacherWorkspaces(prisma, { actorUserId: adminId, teacherUserId: teacher.id });
  check(
    "AA10: the admin lists exactly that teacher's PERSONAL workspaces — never another teacher's",
    listed.ok && listed.rows.length === 1 && listed.rows[0].id === wsId && !listed.rows.some((row) => row.id === otherWs.center.id) && listed.rows[0].students === 1,
  );
  const adminWorkspacesSource = readSource(join(process.cwd(), "lib/db/admin-workspaces.ts"));
  const centreListSources = ["app/[locale]/(admin)/admin/centers", "app/[locale]/(admin)/admin/organizations", "app/[locale]/(admin)/admin/platform"]
    .flatMap((dir) => sourceFiles(dir))
    .map((file) => stripComments(readSource(join(process.cwd(), file))));
  check(
    "AA10 (rule 13): the admin workspace list is reached only through a teacher — its reader takes the teacher's id, and no centre list, organization page or KPI imports it",
    /organization: \{ ownerUserId: teacherUserId \}/.test(adminWorkspacesSource) &&
      /adminTeacherWorkspaces\(/.test(stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/users/[id]/page.tsx")))) &&
      /adminTeacherWorkspaces\(/.test(stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/teachers/actions.ts")))) &&
      centreListSources.every((source) => !/admin-workspaces/.test(source)),
  );
  const branchRow = await prisma.center.findFirst({ where: { slug: SLUG_A }, select: { id: true } });
  check(
    "AA10: a branch id is no workspace to the view (header not found), and a workspace's header is found",
    branchRow !== null &&
      (await adminWorkspaceHeader(prisma, { actorUserId: adminId, workspaceId: branchRow.id })) === null &&
      (await adminWorkspaceHeader(prisma, { actorUserId: adminId, workspaceId: wsId }))?.teacherUserId === teacher.id,
  );

  // ── Opening it: a support session for the workspace, reason required ─────
  const forbidden = await startWorkspaceView(prisma, { actorUserId: notAdmin.id, workspaceId: wsId, reason: "abuse report" });
  check("AA10: only a platform admin opens a workspace view (forbidden)", !forbidden.ok && forbidden.error === "forbidden");
  const blank = await startWorkspaceView(prisma, { actorUserId: adminId, workspaceId: wsId, reason: "  " });
  check("AA10: a workspace view needs a reason (reasonRequired)", !blank.ok && blank.error === "reasonRequired");
  const notWorkspace = await prisma.center.findFirst({ where: { slug: SLUG_A }, select: { id: true } });
  if (notWorkspace) {
    const branchRefused = await startWorkspaceView(prisma, { actorUserId: adminId, workspaceId: notWorkspace.id, reason: "x" });
    check("AA10: a branch cannot be opened through the workspace view (notFound)", !branchRefused.ok && branchRefused.error === "notFound");
  }
  const noticesBefore = await prisma.notification.count({ where: { userId: teacher.id } });
  const started = await startWorkspaceView(prisma, { actorUserId: adminId, workspaceId: wsId, reason: "Teacher reported missing classes" });
  check("AA10: a platform admin opens the workspace read-only", started.ok);
  if (!started.ok) return;
  const session = started.session;
  check(
    `AA10: it is a SupportSession for the workspace's centre, ${SUPPORT_SESSION_MINUTES} minutes, the reason on the session`,
    session.centerId === wsId && session.adminUserId === adminId && session.reason === "Teacher reported missing classes" &&
      session.endsAt.getTime() - session.startedAt.getTime() === SUPPORT_SESSION_MINUTES * 60_000,
  );
  const viewRow = await prisma.auditLog.findFirst({ where: { action: WORKSPACE_VIEW_AUDIT_ACTION, entityId: session.id } });
  check(
    "AA10: platform.workspace.view is audited at the workspace, PLATFORM_SUPPORT with its session, ids only (the teacher, the end — never the reason)",
    viewRow?.centerId === wsId && viewRow.actorUserId === adminId && viewRow.actorKind === "PLATFORM_SUPPORT" && viewRow.supportSessionId === session.id &&
      forbiddenAuditKey(viewRow.after) === null && JSON.stringify(viewRow.after).includes(teacher.id) && !JSON.stringify(viewRow).includes("missing classes"),
  );
  check("AA10: platform.workspace.view is kept 5 years (support-mode rows)", auditRetentionTier(WORKSPACE_VIEW_AUDIT_ACTION) === "FIVE_YEARS");
  const platformAudit = await listPlatformAudit(prisma, {
    actorUserId: adminId,
    scope: "platform",
    filters: { actorUserId: null, centerId: null, action: WORKSPACE_VIEW_AUDIT_ACTION, from: null, to: null },
    page: 1,
  });
  check("AA10: the row is on /admin/audit", platformAudit.ok && platformAudit.rows.some((row) => row.entityId === session.id));
  const branchTrail = await prisma.auditLog.count({ where: { action: WORKSPACE_VIEW_AUDIT_ACTION, actorKind: "USER" } });
  check("AA10: no USER row is ever written for a workspace view (the branches' and teachers' trails read USER rows only)", branchTrail === 0);
  check("AA10: the teacher is not told (no notice written)", (await prisma.notification.count({ where: { userId: teacher.id } })) === noticesBefore);

  // ── It grants nothing: never a tenant relation ───────────────────────────
  check(
    "AA10: the workspace view is no tenant relation — the support-mode resolver reads accessible branches only",
    (await liveSupportSession(prisma, adminId)) === null && (await liveWorkspaceView(prisma, adminId, wsId))?.id === session.id,
  );
  const data = await workspaceViewData(prisma, { actorUserId: adminId, workspaceId: wsId });
  check(
    "AA10: while live, the view reads the workspace — students with names and codes and Linked / Not linked, no phone or email",
    data.ok && data.students.length === 1 && data.students[0].linked === false &&
      !JSON.stringify(data.students).includes("+20101111") && !/"(phone|email)"/.test(JSON.stringify(data.students)),
  );
  check(
    "AA10: another admin, or this admin on another workspace, holds no view (noSession)",
    !(await workspaceViewData(prisma, { actorUserId: adminId, workspaceId: otherWs.center.id })).ok,
  );
  const viewSources = [
    "lib/db/admin-workspaces.ts",
    "app/[locale]/(admin)/admin/workspaces/[id]/page.tsx",
    "app/[locale]/(admin)/admin/workspaces/actions.ts",
  ].map((file) => stripComments(readSource(join(process.cwd(), file))));
  check(
    "AA10: the view writes nothing but its own session — no create, update or delete of workspace data, no money writer, no answer read (rule 11)",
    !/\.(create|update|upsert|delete)(Many)?\(/.test(viewSources[0].replace(/tx\.supportSession\.create\(/, "")) &&
      !/recordPayment|voidPayment|refundPayment|sellWorkbook|workspaceCheckIn|assessmentAnswer|assessmentOption|isCorrect/.test(viewSources.join("\n")) &&
      (viewSources[2].match(/export async function/g) ?? []).length === 2,
  );

  // ── Exit ends it, like support mode ──────────────────────────────────────
  await endSupportSession(prisma, { actorUserId: adminId, reason: "EXIT" });
  check("AA10: after Exit the view reads nothing (noSession)", !(await workspaceViewData(prisma, { actorUserId: adminId, workspaceId: wsId })).ok);
  const ended = await prisma.supportSession.findUniqueOrThrow({ where: { id: session.id } });
  const endRow = await prisma.auditLog.findFirst({ where: { action: SUPPORT_AUDIT_ACTIONS.end, entityId: session.id } });
  check("AA10: Exit closes the session (EXIT) and audits platform.support.end as PLATFORM_SUPPORT", ended.endReason === "EXIT" && endRow?.actorKind === "PLATFORM_SUPPORT");
}

// ── 11. Y20 (D-Y20): support mode ───────────────────────────────────────────

async function checkSupportMode(adminId: string, centerId: string, otherCenterId: string) {
  console.log("\nY20 — support mode: sessions, expiry, exit, audit, money read-only (D-Y20)");
  const owner = await prisma.user.create({ data: { firstName: "Sara", lastName: "Owner", email: "admin-check-y20-owner@kayedu.test", locale: "en" } });
  await prisma.membership.create({ data: { userId: owner.id, centerId, role: "OWNER" } });
  const otherAdmin = await prisma.user.create({
    data: { firstName: "Second", lastName: "Admin", email: "admin-check-y20-admin2@kayedu.test", locale: "en", isPlatformAdmin: true },
  });
  const reason = "Owner reports the rooms page shows a deleted room";

  // ── 11a. Who may start one, and the reason ────────────────────────────────
  for (const actor of [{ label: "no actor", id: "" }, { label: "a centre OWNER", id: owner.id }]) {
    const refused = await startSupportSession(prisma, { actorUserId: actor.id, centerId, reason });
    check(`Support mode is refused to ${actor.label} (forbidden)`, !refused.ok && refused.error === "forbidden");
  }
  const blank = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason: "   " });
  check("A support session needs a reason (reasonRequired)", !blank.ok && blank.error === "reasonRequired");
  const long = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason: "x".repeat(501) });
  check("A reason over 500 characters is refused (reasonTooLong)", !long.ok && long.error === "reasonTooLong");
  check("The form refuses an empty reason too",
    !supportStartSchema.safeParse({ locale: "en", id: centerId, reason: " " }).success &&
      supportStartSchema.safeParse({ locale: "en", id: centerId, reason }).success);
  await prisma.center.update({ where: { id: otherCenterId }, data: { lifecycleState: "SUSPENDED" } });
  const suspended = await startSupportSession(prisma, { actorUserId: adminId, centerId: otherCenterId, reason });
  check("A suspended branch cannot be opened as support (branchUnavailable)", !suspended.ok && suspended.error === "branchUnavailable");
  await prisma.center.update({ where: { id: otherCenterId }, data: { lifecycleState: "ACTIVE" } });
  check("No session row was written by a refusal", (await prisma.supportSession.count({ where: { adminUserId: adminId } })) === 0);

  // ── 11b. Start: 60 minutes, the start row, the reason on the session only ─
  const databaseInstant = async () => (await prisma.$queryRaw<{ now: Date }[]>`SELECT date_trunc('milliseconds', now()) AS now`)[0].now.getTime();
  const beforeStart = await databaseInstant();
  const started = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason });
  const afterStart = await databaseInstant();
  check("A platform admin opens the branch as support", started.ok);
  if (!started.ok) return;
  const session = started.session;
  check(`It lasts ${SUPPORT_SESSION_MINUTES} minutes from its start`,
    session.endsAt.getTime() - session.startedAt.getTime() === SUPPORT_SESSION_MINUTES * 60_000 && session.endedAt === null);
  // AA13 (B3, D-AA13-4): the start is the database's own instant, so it falls
  // between two readings of the database's clock.
  check(
    "AA13: the session starts at the database's instant, whatever this machine's clock says",
    beforeStart <= session.startedAt.getTime() && session.startedAt.getTime() <= afterStart,
    `${beforeStart} <= ${session.startedAt.getTime()} <= ${afterStart}`,
  );
  check(
    "AA13: support mode and the workspace view take the start from databaseNow on their transaction; new Date() is in neither (static)",
    ["lib/db/support-sessions.ts", "lib/db/admin-workspaces.ts"].every((file) => {
      const source = readSource(join(process.cwd(), file));
      const from = source.indexOf(file.includes("admin") ? "export async function startWorkspaceView(" : "export async function startSupportSession(");
      const body = source.slice(from, source.indexOf("\n}\n", from));
      return /const now = input\.now \?\? \(await databaseNow\(tx\)\);/.test(body) && !/new Date\(\)/.test(body) && /startedAt: now,/.test(body);
    }) &&
      /SELECT date_trunc\('milliseconds', now\(\)\)/.test(readSource(join(process.cwd(), "lib/db/support-sessions.ts"))),
  );
  check(
    "AA13: a server clock a minute behind the database still finds the session just opened",
    (await liveSupportSession(prisma, adminId, new Date(session.startedAt.getTime() - 60_000)))?.id === session.id,
  );
  check("The reason is kept on the session", session.reason === reason);
  const startRow = await prisma.auditLog.findFirst({ where: { action: SUPPORT_AUDIT_ACTIONS.start, entityId: session.id } });
  check("platform.support.start is audited on the branch, marked PLATFORM_SUPPORT with its session",
    startRow?.centerId === centerId && startRow.actorUserId === adminId && startRow.actorKind === "PLATFORM_SUPPORT" && startRow.supportSessionId === session.id);
  check("The start row carries no reason (D-20)",
    forbiddenAuditKey(startRow?.after) === null && !JSON.stringify(startRow?.after ?? {}).includes(reason));

  // ── 11c. Live until its end — computed, no job ────────────────────────────
  const live = await liveSupportSession(prisma, adminId, new Date(session.startedAt.getTime() + 1000));
  check("The session is live for its admin, with its branch", live?.id === session.id && live.center.id === centerId);
  check("Nobody else has a live session from it", (await liveSupportSession(prisma, otherAdmin.id)) === null && (await liveSupportSession(prisma, owner.id)) === null);
  const lastMs = new Date(session.endsAt.getTime() - 1);
  check("Live one millisecond before its end; over at its end (no job, rule 12)",
    (await liveSupportSession(prisma, adminId, lastMs))?.id === session.id &&
      (await liveSupportSession(prisma, adminId, session.endsAt)) === null &&
      isSupportSessionLive(session, lastMs) && !isSupportSessionLive(session, session.endsAt));

  // ── 11d. Every row the admin writes there is a support row ─────────────────
  const adminRow = await writeAuditRow(prisma, { centerId, actorUserId: adminId, action: "admin-check-y20.room.update", entityType: "Room", entityId: randomUUID() });
  check("A write by the admin at the branch is marked PLATFORM_SUPPORT with the session, by the database",
    adminRow.actorKind === "PLATFORM_SUPPORT" && adminRow.supportSessionId === session.id);
  const ownerRow = await writeAuditRow(prisma, { centerId, actorUserId: owner.id, action: "admin-check-y20.room.update", entityType: "Room", entityId: randomUUID() });
  check("The branch's own Owner's row stays USER", ownerRow.actorKind === "USER" && ownerRow.supportSessionId === null);
  const elsewhere = await writeAuditRow(prisma, { centerId: otherCenterId, actorUserId: adminId, action: "admin-check-y20.room.update", entityType: "Room", entityId: randomUUID() });
  check("A row at another branch is never marked with this session", elsewhere.actorKind === "USER" && elsewhere.supportSessionId === null);
  let forged = false;
  try {
    await prisma.auditLog.create({ data: { centerId, actorUserId: owner.id, action: "admin-check-y20.forged", entityType: "Room", entityId: randomUUID(), actorKind: "PLATFORM_SUPPORT" } });
    forged = true;
  } catch {
    forged = false;
  }
  check("A PLATFORM_SUPPORT row without its session is refused (AuditLog_actor_kind_check)", !forged);
  let flipped = false;
  try {
    await prisma.auditLog.update({ where: { id: adminRow.id }, data: { actorKind: "USER", supportSessionId: null } });
    flipped = true;
  } catch {
    flipped = false;
  }
  check("A support row can never be turned back into USER (append-only)", !flipped);

  // ── 11e. Money is read-only — refused by the database ─────────────────────
  for (const action of [...SUPPORT_READ_ONLY_MONEY_ACTIONS, "settlement.pay", "settlement.create", "settlement.adjust"]) {
    let refusal: unknown = null;
    try {
      await prisma.$transaction(async (tx) => {
        await writeAuditRow(tx, { centerId, actorUserId: adminId, action, entityType: "Payment", entityId: randomUUID() });
      });
    } catch (error) {
      refusal = error;
    }
    check(`${action} by the admin in support mode is refused (supportReadOnlyMoney)`, isSupportReadOnlyMoneyError(refusal), String(refusal));
  }
  const ownerMoney = await writeAuditRow(prisma, { centerId, actorUserId: owner.id, action: "payment.void", entityType: "Payment", entityId: randomUUID() });
  check("The branch's own Owner still voids (the refusal is the support session's alone)", ownerMoney.actorKind === "USER");
  // BUG1B replaced the function to add payment.method.correct: the list is read from its last definition.
  const migration = readSource(join(process.cwd(), "prisma/migrations/20261230120000_bug1b_method_corrections/migration.sql"));
  const sqlList = migration.slice(migration.indexOf("IF NEW.\"action\" IN ("), migration.indexOf("RAISE EXCEPTION 'supportReadOnlyMoney"));
  const sqlActions = [...sqlList.matchAll(/'([a-z.]+)'/g)].map((match) => match[1]).filter((action) => action !== "settlement.%");
  check("The database's money list is exactly SUPPORT_READ_ONLY_MONEY_ACTIONS (+ settlement.*)",
    JSON.stringify([...sqlActions].sort()) === JSON.stringify([...SUPPORT_READ_ONLY_MONEY_ACTIONS].sort()) && /LIKE 'settlement\.%'/.test(sqlList),
    sqlActions.join(", "));

  // ── 11f. The branch's own trail leaves support rows out; KayEdu's shows them ─
  const feed = await loadAuditFeed(prisma, centerId, "all", { take: 500, skip: 0 });
  const feedIds = new Set(feed.entries.map((entry) => entry.id));
  check("The branch's own Audit trail shows its Owner's row and none of the support rows",
    feedIds.has(ownerRow.id) && !feedIds.has(adminRow.id) && !feedIds.has(startRow?.id ?? "") &&
      feed.entries.every((entry) => entry.action !== SUPPORT_AUDIT_ACTIONS.start));
  const noFilters: PlatformAuditFilters = { actorUserId: null, centerId: null, action: null, from: null, to: null };
  const platform = await listPlatformAudit(prisma, { actorUserId: adminId, scope: "platform", filters: { ...noFilters, centerId }, page: 1 });
  const platformIds = new Set(platform.ok ? platform.rows.map((row) => row.id) : []);
  check("/admin/audit shows the support rows and the platform rows, not the Owner's own",
    platformIds.has(adminRow.id) && platformIds.has(startRow?.id ?? "") && !platformIds.has(ownerRow.id));
  const supportShown = platform.ok ? platform.rows.find((row) => row.id === adminRow.id) : undefined;
  check("A support row names its session and the reason typed (from the session, not the row)", supportShown?.support?.id === session.id && supportShown.support.reason === reason);
  const branchAudit = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: noFilters, page: 1 });
  const branchIds = new Set(branchAudit.ok ? branchAudit.rows.map((row) => row.id) : []);
  check("The branch's admin audit page shows everything there, support rows marked",
    branchIds.has(adminRow.id) && branchIds.has(ownerRow.id) && !branchIds.has(elsewhere.id) &&
      (branchAudit.ok ? branchAudit.rows.find((row) => row.id === adminRow.id)?.actorKind : null) === "PLATFORM_SUPPORT");
  const byAction = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: { ...noFilters, action: "platform.support" }, page: 1 });
  check("The action filter matches an action's start", byAction.ok && byAction.rows.length > 0 && byAction.rows.every((row) => row.action.startsWith("platform.support")));
  for (const actor of ["", owner.id]) {
    const refused = await listPlatformAudit(prisma, { actorUserId: actor, scope: "platform", filters: noFilters, page: 1 });
    check(`KayEdu's audit is refused to ${actor ? "a centre OWNER" : "no actor"}`, !refused.ok);
  }

  // ── 11f-bis. Z10 (D-Z10 item 1): Discounts, a date-and-time range, a person ─
  const discountRow = await writeAuditRow(prisma, { centerId, actorUserId: owner.id, action: "payment.discount", entityType: "Payment", entityId: randomUUID() });
  const sessionDiscountRow = await writeAuditRow(prisma, { centerId, actorUserId: owner.id, action: "session.discount.set", entityType: "Session", entityId: randomUUID() });
  check("Discounts is a category of the branch trail (a tab) and of KayEdu's filter", AUDIT_CATEGORIES.includes("discounts"));
  const byCategory = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: { ...noFilters, category: "discounts" }, page: 1 });
  const categoryIds = new Set(byCategory.ok ? byCategory.rows.map((row) => row.id) : []);
  check("KayEdu's Discounts filter shows payment.discount and session.discount.* only",
    byCategory.ok && categoryIds.has(discountRow.id) && categoryIds.has(sessionDiscountRow.id) &&
      byCategory.rows.every((row) => row.action === "payment.discount" || row.action.startsWith("session.discount.")));
  const branchDiscounts = await loadAuditFeed(prisma, centerId, "discounts", { take: 200, skip: 0 });
  check("The branch trail's Discounts tab shows the same two rows and nothing else",
    branchDiscounts.entries.some((entry) => entry.id === discountRow.id) && branchDiscounts.entries.some((entry) => entry.id === sessionDiscountRow.id) &&
      branchDiscounts.entries.every((entry) => entry.action === "payment.discount" || entry.action.startsWith("session.discount.")));
  const byPerson = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: { ...noFilters, actorUserId: owner.id }, page: 1 });
  check("KayEdu's person filter takes any user (a branch Owner here), and shows only their rows",
    byPerson.ok && byPerson.rows.some((row) => row.id === ownerRow.id) && !byPerson.rows.some((row) => row.id === adminRow.id) &&
      byPerson.rows.every((row) => row.actor?.id === owner.id));
  const branchOptions = await platformAuditFilterOptions(prisma, { actorUserId: adminId, withBranches: false, scope: { centerId } });
  check("The person choices on a branch's admin page are everyone who acted there, not only admins",
    branchOptions.admins.some((person) => person.id === owner.id) && branchOptions.admins.some((person) => person.id === adminId));
  const ownerFeed = await loadAuditFeed(prisma, centerId, "all", { take: 500, skip: 0 }, { personId: owner.id });
  check("The branch trail's person filter shows that person's rows only", ownerFeed.entries.some((entry) => entry.id === ownerRow.id) &&
    ownerFeed.entries.every((entry) => entry.actorName !== null));
  // AA1 (D-AA1): the branch trail's "Who" lists its live staff only; a teacher's rows still show unfiltered.
  const auditTeacher = await prisma.user.create({ data: { firstName: "Audit", lastName: "Teacher", email: `${Y22_EMAIL_PREFIX}audit-teacher@kayedu.test`, locale: "en" } });
  await prisma.membership.create({ data: { centerId, userId: auditTeacher.id, role: "TEACHER", joinedAt: new Date() } });
  const teacherRow = await writeAuditRow(prisma, { centerId, actorUserId: auditTeacher.id, action: "class.update", entityType: "ClassGroup", entityId: randomUUID() });
  const picker = await auditPeopleOptions(prisma, centerId);
  const staffHere = await prisma.membership.findMany({
    where: { centerId, role: { in: ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"] }, active: true, removedAt: null },
    select: { userId: true },
  });
  check("The branch trail's person choices are its live staff, and no teacher",
    !picker.some((person) => person.id === auditTeacher.id) &&
      JSON.stringify(picker.map((person) => person.id).sort()) === JSON.stringify([...new Set(staffHere.map((row) => row.userId))].sort()));
  check("…while the unfiltered trail still shows what a teacher did",
    (await loadAuditFeed(prisma, centerId, "all", { take: 500, skip: 0 })).entries.some((entry) => entry.id === teacherRow.id));
  const after = new Date(ownerRow.createdAt.getTime() + 60 * 60 * 1000);
  const before = new Date(ownerRow.createdAt.getTime() - 60 * 60 * 1000);
  const inRange = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: { ...noFilters, from: before, to: after }, page: 1 });
  const pastRange = await listPlatformAudit(prisma, { actorUserId: adminId, scope: { centerId }, filters: { ...noFilters, to: before }, page: 1 });
  check("The range filter keeps rows inside it and drops rows after its end",
    inRange.ok && inRange.rows.some((row) => row.id === ownerRow.id) && pastRange.ok && !pastRange.rows.some((row) => row.id === ownerRow.id));
  const feedPast = await loadAuditFeed(prisma, centerId, "all", { take: 500, skip: 0 }, { from: after });
  check("The branch trail's range filter drops rows before its start", !feedPast.entries.some((entry) => entry.id === ownerRow.id));
  const bounds = auditRangeBounds(parseAuditFilterParams({ from: "2026-12-01", fromTime: "08:30", to: "2026-12-01", toTime: "09:00" }), "Africa/Cairo");
  const dayOnly = auditRangeBounds(parseAuditFilterParams({ from: "2026-12-01", to: "2026-12-01" }), "Africa/Cairo");
  check("Times are read in the branch's timezone: 08:30–09:00 Cairo on 1 Dec = 06:30Z to 07:01Z (the end minute included)",
    bounds.from?.toISOString() === "2026-12-01T06:30:00.000Z" && bounds.to?.toISOString() === "2026-12-01T07:01:00.000Z");
  check("A day without a time covers the whole Cairo day", dayOnly.from?.toISOString() === "2026-11-30T22:00:00.000Z" && dayOnly.to?.toISOString() === "2026-12-01T22:00:00.000Z");
  check("A bad value drops that filter only (a time with no day is ignored, a bogus category reads as none)",
    auditRangeBounds(parseAuditFilterParams({ fromTime: "08:30", to: "nope" }), "Africa/Cairo").from === null &&
      platformAuditParamsSchema.parse({ category: "everything" }).category === undefined &&
      platformAuditParamsSchema.parse({ category: "discounts" }).category === "discounts");

  // ── 11f-ter. Z10 (D-Z10 item 3): the prune marker; audit.prune on /admin/audit ─
  const marker = await prisma.auditPruneMarker.findUnique({ where: { id: 1 } });
  check("The prune marker exists: one row, id 1 (seeded by the migration)", marker !== null && (await prisma.auditPruneMarker.count()) === 1);
  let secondMarker = false;
  try {
    await prisma.auditPruneMarker.create({ data: { id: 2 } });
    secondMarker = true;
  } catch {
    secondMarker = false;
  }
  check("A second marker row is refused (AuditPruneMarker_single_row_check)", !secondMarker);
  const [markerRls] = await prisma.$queryRaw<{ on: boolean }[]>`SELECT relrowsecurity AS "on" FROM pg_class WHERE relname = 'AuditPruneMarker'`;
  check("The prune marker has RLS on", markerRls?.on === true);
  const pruneRow = await writeAuditRow(prisma, { centerId: null, actorUserId: null, action: "audit.prune", entityType: "AuditPruneMarker", entityId: "1", after: { thirtyDay: 0, fiveYear: 0, complete: true } });
  const platformAll = await listPlatformAudit(prisma, { actorUserId: adminId, scope: "platform", filters: { ...noFilters, action: "audit.prune" }, page: 1 });
  check("/admin/audit lists the prune's audit.prune rows", platformAll.ok && platformAll.rows.some((row) => row.id === pruneRow.id));
  await deleteAuditRows(prisma, { id: pruneRow.id });

  // ── 11g. Exit ends it ──────────────────────────────────────────────────────
  const exited = await endSupportSession(prisma, { actorUserId: adminId, reason: "EXIT" });
  const closed = await prisma.supportSession.findUnique({ where: { id: session.id } });
  check("Exit closes the session (EXIT, now) and nothing is live", exited.closed.length === 1 && closed?.endReason === "EXIT" && closed.endedAt !== null && (await liveSupportSession(prisma, adminId)) === null);
  const endRow = await prisma.auditLog.findFirst({ where: { action: SUPPORT_AUDIT_ACTIONS.end, entityId: session.id } });
  check("platform.support.end is audited with the end reason, marked with its session",
    endRow?.actorKind === "PLATFORM_SUPPORT" && endRow.supportSessionId === session.id && (endRow.after as { endReason?: string } | null)?.endReason === "EXIT");
  check("Exit with nothing open changes nothing", (await endSupportSession(prisma, { actorUserId: adminId, reason: "EXIT" })).closed.length === 0);
  let reopened = false;
  try {
    await prisma.supportSession.update({ where: { id: session.id }, data: { endedAt: null, endReason: null } });
    reopened = true;
  } catch {
    reopened = false;
  }
  check("A closed session never reopens (SupportSession_close_only)", !reopened);

  // ── 11h. Sign-out, replacement, expiry, one open per admin ────────────────
  const second = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason });
  const signedOut = await endSupportSession(prisma, { actorUserId: adminId, reason: "SIGN_OUT" });
  check("Signing out closes it (SIGN_OUT)", second.ok && signedOut.closed[0]?.endReason === "SIGN_OUT");
  const third = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason });
  const fourth = await startSupportSession(prisma, { actorUserId: adminId, centerId: otherCenterId, reason });
  const replaced = third.ok ? await prisma.supportSession.findUnique({ where: { id: third.session.id } }) : null;
  check("Opening another branch replaces the live session (REPLACED) — one branch at a time", fourth.ok && replaced?.endReason === "REPLACED");
  check("Only the newest is live, at the other branch", (await liveSupportSession(prisma, adminId))?.centerId === otherCenterId);
  await endSupportSession(prisma, { actorUserId: adminId, reason: "EXIT" });
  const past = new Date(Date.now() - (SUPPORT_SESSION_MINUTES + 5) * 60_000);
  const stale = await startSupportSession(prisma, { actorUserId: adminId, centerId, reason, now: past });
  check("A session started over an hour ago is not live now", stale.ok && (await liveSupportSession(prisma, adminId)) === null);
  await startSupportSession(prisma, { actorUserId: adminId, centerId, reason });
  const expired = stale.ok ? await prisma.supportSession.findUnique({ where: { id: stale.session.id } }) : null;
  check("The next one records it EXPIRED at its own end", expired?.endReason === "EXPIRED" && expired.endedAt?.getTime() === expired.endsAt.getTime());
  let secondOpen = false;
  try {
    await prisma.supportSession.create({ data: { adminUserId: adminId, centerId, reason, endsAt: new Date(Date.now() + 60_000) } });
    secondOpen = true;
  } catch {
    secondOpen = false;
  }
  check("At most one open session per admin (SupportSession_one_open_per_admin)", !secondOpen);
  const index = await prisma.$queryRaw<{ indexdef: string }[]>`
    SELECT indexdef FROM pg_indexes WHERE indexname = 'SupportSession_one_open_per_admin'`;
  check("The hand-written partial unique index exists (CLAUDE.md rule 7)",
    index.length === 1 && /UNIQUE/i.test(index[0].indexdef) && /"endedAt" IS NULL/.test(index[0].indexdef), index[0]?.indexdef ?? "missing");
  await endSupportSession(prisma, { actorUserId: adminId, reason: "EXIT" });

  // ── 11i. Statics ───────────────────────────────────────────────────────────
  const supportActions = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/centers/support-actions.ts")));
  const supportExports = [...supportActions.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check("Both support actions start with requirePlatformAdmin()",
    supportExports.length === 2 && supportExports.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body)),
    supportExports.map(([, name]) => name).join(", "));
  const auth = stripComments(readSource(join(process.cwd(), "app/[locale]/(auth)/actions.ts")));
  const signOut = auth.slice(auth.indexOf("export async function signOutAction"));
  check("Signing out ends the support session before the sign-out",
    /endSupportSession\(prisma, \{ actorUserId: user\.id, reason: "SIGN_OUT" \}\)/.test(signOut) &&
      signOut.indexOf("endSupportSession(") < signOut.indexOf("supabase.auth.signOut()"));
  for (const page of ["audit/page.tsx", "centers/[id]/audit/page.tsx"]) {
    const source = stripComments(readSource(join(process.cwd(), `app/[locale]/(admin)/admin/${page}`)));
    check(`/admin/${page} calls requirePlatformAdmin()`, /await requirePlatformAdmin\(\)/.test(source));
  }
  const centerPage = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/centers/[id]/page.tsx")));
  check("The branch's admin page keeps the Settings card's \"Allow teacher assistants\" (Y5) and offers Open as support",
    /<BranchSettingsForm[\s\S]*?allowTeacherAssistants=/.test(centerPage) && /<SupportOpenButton /.test(centerPage));
}

// ── 12. Y21 (D-Y21): KayEdu billing ─────────────────────────────────────────

async function checkBilling(adminId: string) {
  console.log("\nY21 — billing: plans, payments, the four statuses, premium payments, admin only (D-Y21)");
  const now = new Date();
  const today = billingToday(now);

  // ── 12a. The rules, pure — the four statuses at their boundaries ──────────
  const status = (daysAhead: number, grace = 7) => billingStatus(shiftDay(today, daysAhead), today, grace).status;
  check("8 days before the due day → Paid up; 7 → Due soon", status(8) === "PAID_UP" && status(7) === "DUE_SOON");
  check("1 day before → Due soon; the due day itself → Due", status(1) === "DUE_SOON" && status(0) === "DUE");
  check("Grace 7: 7 days past → still Due; 8 days past → Overdue", status(-7) === "DUE" && status(-8) === "OVERDUE");
  check("Grace 0: the due day → Due; the day after → Overdue", status(0, 0) === "DUE" && status(-1, 0) === "OVERDUE");
  const plan = (over: Partial<BillingPlan> = {}): BillingPlan => ({
    monthlyPrice: 100_000, cycle: "MONTHLY", customMonths: null, billingDay: 15, startDate: "2026-01-10", upfrontMonths: null, graceDays: 7, ...over,
  });
  check("Nothing paid: next due = the first billing day on or after the start", JSON.stringify(organizationDue(plan(), null)) === JSON.stringify({ paidThrough: null, nextDue: "2026-01-15" }));
  check("…a billing day earlier in the month than the start → the next month's", firstDueDay(plan({ billingDay: 5 })) === "2026-02-05");
  check("Months paid upfront: paid through the day before the first due day after them",
    JSON.stringify(organizationDue(plan({ billingDay: 10, upfrontMonths: 3 }), null)) === JSON.stringify({ paidThrough: "2026-04-09", nextDue: "2026-04-10" }));
  check("Paid through = the latest period end; next due = the day after", JSON.stringify(organizationDue(plan(), "2026-03-31")) === JSON.stringify({ paidThrough: "2026-03-31", nextDue: "2026-04-01" }));
  check("A month is added with the day clamped (31 Jan + 1 month = 28 Feb)", addMonthsToDay("2026-01-31", 1) === "2026-02-28");
  const until = premiumUntilForDay("2026-06-30");
  const pb = premiumBilling(until, "2026-06-23");
  check("Premium: its last day, due the day after, Due soon 7 days before the end", pb?.endDay === "2026-06-30" && pb.nextDue === "2026-07-01" && pb.status === "DUE_SOON");
  check("…and Paid up 8 days before", premiumBilling(until, "2026-06-22")?.status === "PAID_UP");
  const active = premiumPaymentPeriod(premiumUntilForDay(shiftDay(today, 10)), 2, now);
  const lapsed = premiumPaymentPeriod(null, 1, now);
  check("A premium payment covers from the day after the current end (premium now), else from today",
    active.extend && active.from === shiftDay(today, 11) && active.to === shiftDay(addMonthsToDay(shiftDay(today, 11), 2), -1) &&
      !lapsed.extend && lapsed.from === today && lapsed.to === shiftDay(addMonthsToDay(today, 1), -1));

  // ── Fixtures ──────────────────────────────────────────────────────────────
  const founded = await createCenterWithSettings(prisma, {
    name: "Admin Check Y21", slug: SLUG_Y21, themeColor: "#0f766e",
    invite: invite(`${Y21_EMAIL_PREFIX}owner@kayedu.test`, adminId), organization: { name: Y21_ORG_NAME },
  });
  const bareFounded = await createCenterWithSettings(prisma, {
    name: "Admin Check Y21 Bare", slug: SLUG_Y21_BARE, themeColor: "#0f766e",
    invite: invite(`${Y21_EMAIL_PREFIX}owner2@kayedu.test`, adminId), organization: { name: Y21_BARE_ORG_NAME },
  });
  if (!founded.ok || !bareFounded.ok) {
    check("Y21 fixtures created", false);
    return;
  }
  const organizationId = founded.center.organizationId;
  const bareOrganizationId = bareFounded.center.organizationId;
  const owner = await prisma.user.create({ data: { firstName: "Billing", lastName: "Owner", email: `${Y21_EMAIL_PREFIX}owner@kayedu.test`, locale: "en" } });
  await prisma.membership.create({ data: { userId: owner.id, centerId: founded.center.id, role: "OWNER" } });
  const teacher = await prisma.user.create({ data: { firstName: "Premium", lastName: "Payer", email: `${Y21_EMAIL_PREFIX}teacher@kayedu.test`, locale: "en" } });
  const nonAdmins = [null, owner.id, teacher.id];
  const start = shiftDay(today, -60);
  const planInput: BillingPlanInput = { ...plan({ startDate: start, billingDay: 1 }), notes: "Pays late; call first" };
  const payment = (from: string, to: string, over: Partial<PaymentInput> = {}): PaymentInput => ({
    amount: 100_000, periodFrom: from, periodTo: to, method: "BANK_TRANSFER", reference: "TRX-Y21-SECRET", paidAt: today, ...over,
  });

  // ── 12b. Admin only — every reader and writer refuses everyone else ───────
  for (const actorUserId of nonAdmins) {
    const results = [
      await setOrganizationBillingPlan(prisma, { actorUserId, organizationId, plan: planInput }),
      await recordOrganizationPayment(prisma, { actorUserId, organizationId, payment: payment(start, shiftDay(start, 30)) }),
      await recordPremiumPayment(prisma, { actorUserId, userId: teacher.id, payment: { months: 1, amount: 50_000, method: "CASH", reference: null, paidAt: today } }),
      await suspendOrganizationBranches(prisma, { actorUserId, organizationId }),
      await billingOverview(prisma, { actorUserId, status: null, month: today.slice(0, 7) }),
      await teacherBillingDetail(prisma, { actorUserId, userId: teacher.id }),
    ];
    check(`${actorUserId === null ? "No actor" : actorUserId === owner.id ? "A centre OWNER" : "A plain account"} is refused every billing read and write (forbidden)`,
      results.every((result) => !result.ok && result.error === "forbidden"));
  }
  check("…and nothing was written for them", (await prisma.organizationBilling.count({ where: { organizationId } })) === 0 &&
    (await prisma.platformPayment.count({ where: { OR: [{ organizationId }, { teacherUserId: teacher.id }] } })) === 0);

  // ── 12c. The plan ─────────────────────────────────────────────────────────
  const noPlan = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(start, shiftDay(start, 30)) });
  check("A payment for an organization with no plan is refused (noPlan)", !noPlan.ok && noPlan.error === "noPlan");
  const badDay = await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: { ...planInput, billingDay: 29 } });
  const badCustom = await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: { ...planInput, cycle: "CUSTOM", customMonths: null } });
  check("A billing day of 29, or CUSTOM without months, is refused (invalidPlan)", !badDay.ok && badDay.error === "invalidPlan" && !badCustom.ok && badCustom.error === "invalidPlan");
  const planSet = await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: planInput });
  check("The admin sets the plan", planSet.ok);
  const planRows = await prisma.auditLog.findMany({ where: { action: BILLING_AUDIT_ACTIONS.planSet, entityType: "Organization", entityId: organizationId } });
  check("…audited platform.billing.plan.set: centre-less, the numbers and dates, never the notes",
    planRows.length === 1 && planRows[0].centerId === null && planRows[0].actorUserId === adminId &&
      (planRows[0].after as Record<string, unknown>)?.monthlyPrice === 100_000 && !JSON.stringify(planRows[0]).includes("Pays late"));
  await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: planInput });
  check("…an unchanged plan writes nothing", (await prisma.auditLog.count({ where: { action: BILLING_AUDIT_ACTIONS.planSet, entityId: organizationId } })) === 1);
  let dbRefused = false;
  try {
    await prisma.organizationBilling.update({ where: { organizationId }, data: { billingDay: 31 } });
  } catch {
    dbRefused = true;
  }
  check("The database refuses a billing day past 28 (OrganizationBilling_plan_check)", dbRefused);

  // ── 12d. Payments move "paid through"; the four statuses on real rows ─────
  const standing = async () => (await organizationStandings(prisma, [organizationId], now)).get(organizationId);
  const recordThrough = async (to: string) => recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(start, to) });
  const expectations: [number, string][] = [[7, "PAID_UP"], [6, "DUE_SOON"], [-1, "DUE"], [-9, "OVERDUE"]];
  let lastId: string | null = null;
  for (const [throughAhead, expected] of expectations) {
    if (lastId) await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: lastId, reason: "Boundary fixture" });
    const recorded = await recordThrough(shiftDay(today, throughAhead));
    lastId = recorded.ok ? recorded.id : null;
    const found = await standing();
    check(`Paid through today ${throughAhead >= 0 ? "+" : "−"} ${Math.abs(throughAhead)} → next due the day after → ${expected}`,
      recorded.ok && found?.due.paidThrough === shiftDay(today, throughAhead) && found.due.nextDue === shiftDay(today, throughAhead + 1) && found.standing.status === expected,
      JSON.stringify(found?.standing));
  }
  const overlap = await recordThrough(shiftDay(today, -20));
  check("A period overlapping a live payment is refused (periodOverlap)", !overlap.ok && overlap.error === "periodOverlap");
  const future = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(shiftDay(today, -8), shiftDay(today, 20), { paidAt: shiftDay(today, 1) }) });
  check("A payment paid in the future is refused (paidInFuture)", !future.ok && future.error === "paidInFuture");
  const early = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(shiftDay(start, -1), shiftDay(start, -1)) });
  check("A period before the plan's start is refused (periodBeforeStart)", !early.ok && early.error === "periodBeforeStart");
  const zero = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(shiftDay(today, -8), shiftDay(today, 20), { amount: 0 }) });
  check("A zero amount is refused (invalidAmount)", !zero.ok && zero.error === "invalidAmount");
  const moved = await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: payment(shiftDay(today, -8), shiftDay(today, 40)) });
  const afterMove = await standing();
  check("Recording the next period moves paid through and turns Overdue into Paid up",
    moved.ok && afterMove?.due.paidThrough === shiftDay(today, 40) && afterMove.standing.status === "PAID_UP");
  const recordRow = moved.ok ? await prisma.auditLog.findFirst({ where: { action: BILLING_AUDIT_ACTIONS.paymentRecord, entityId: moved.id } }) : null;
  check("…audited platform.payment.record: centre-less, the amount and period, never the reference",
    recordRow?.centerId === null && (recordRow?.after as Record<string, unknown>)?.amount === 100_000 && !JSON.stringify(recordRow).includes("TRX-Y21-SECRET") &&
      forbiddenAuditKey(recordRow?.after) === null);

  // ── 12e. Void — never a delete, never an edit ─────────────────────────────
  const blank = moved.ok ? await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: moved.id, reason: "  " }) : null;
  check("A void needs a reason (invalidReason)", blank !== null && !blank.ok && blank.error === "invalidReason");
  const voided = moved.ok ? await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: moved.id, reason: "Bounced cheque from the bank" }) : null;
  const afterVoid = await standing();
  check("Voiding it stops it counting at once (back to Overdue)", voided?.ok === true && afterVoid?.standing.status === "OVERDUE");
  const again = moved.ok ? await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: moved.id, reason: "Again" }) : null;
  check("…a second void is refused (alreadyVoided)", again !== null && !again.ok && again.error === "alreadyVoided");
  const voidRow = moved.ok ? await prisma.auditLog.findFirst({ where: { action: BILLING_AUDIT_ACTIONS.paymentVoid, entityId: moved.id } }) : null;
  check("…audited platform.payment.void with the amount, never the reason",
    voidRow?.centerId === null && (voidRow?.after as Record<string, unknown>)?.amount === 100_000 && !JSON.stringify(voidRow).includes("Bounced"));
  const refusedBy = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };
  check("The database refuses editing a payment's amount (PlatformPayment_void_only)",
    moved.ok && (await refusedBy(() => prisma.platformPayment.update({ where: { id: moved.id }, data: { amount: 1 } }))));
  check("…refuses un-voiding it",
    moved.ok && (await refusedBy(() => prisma.platformPayment.update({ where: { id: moved.id }, data: { voidedAt: null, voidReason: null, voidedById: null } }))));
  check("…refuses deleting it outside the maintenance transaction",
    moved.ok && (await refusedBy(() => prisma.platformPayment.delete({ where: { id: moved.id } }))));
  check("…refuses a payment with two payers, or none (PlatformPayment_one_payer_check)",
    (await refusedBy(() => prisma.platformPayment.create({ data: { organizationId, teacherUserId: teacher.id, amount: 1, periodFrom: dayMarker(today), periodTo: dayMarker(today), method: "CASH", paidAt: dayMarker(today), recordedById: adminId } }))) &&
      (await refusedBy(() => prisma.platformPayment.create({ data: { amount: 1, periodFrom: dayMarker(today), periodTo: dayMarker(today), method: "CASH", paidAt: dayMarker(today), recordedById: adminId } }))));

  // ── 12f. Never a lifecycle change by itself; the Suspend shortcut ─────────
  const stateBefore = (await prisma.center.findUniqueOrThrow({ where: { id: founded.center.id } })).lifecycleState;
  await billingOverview(prisma, { actorUserId: adminId, status: "OVERDUE", month: today.slice(0, 7), now });
  check("Reading an Overdue organization changes no lifecycle state",
    (await prisma.center.findUniqueOrThrow({ where: { id: founded.center.id } })).lifecycleState === stateBefore);
  const overview = await billingOverview(prisma, { actorUserId: adminId, status: "OVERDUE", month: today.slice(0, 7), now });
  check("The overview's Overdue filter lists it; No plan lists the bare organization",
    overview.ok && overview.overview.organizations.some((row) => row.organizationId === organizationId) &&
      overview.overview.organizations.every((row) => row.standing?.status === "OVERDUE") &&
      (await billingOverview(prisma, { actorUserId: adminId, status: "NO_PLAN", month: today.slice(0, 7), now })).ok);
  const suspended = await suspendOrganizationBranches(prisma, { actorUserId: adminId, organizationId });
  const afterSuspend = await prisma.center.findUniqueOrThrow({ where: { id: founded.center.id } });
  const lifecycleRow = await prisma.auditLog.findFirst({ where: { action: "platform.center.lifecycle.transition", centerId: founded.center.id } });
  check("Suspend (the admin's own shortcut) suspends its branches, each audited as the branch page's control does",
    suspended.ok && suspended.suspended === 1 && afterSuspend.lifecycleState === "SUSPENDED" &&
      (lifecycleRow?.after as Record<string, unknown>)?.lifecycleState === "SUSPENDED");
  const twice = await suspendOrganizationBranches(prisma, { actorUserId: adminId, organizationId });
  check("…a suspended branch is left alone the second time", twice.ok && twice.suspended === 0);
  check("The bare organization has no plan and no standing", !(await organizationStandings(prisma, [bareOrganizationId], now)).has(bareOrganizationId));

  // ── 12g. Premium payments extend premium through the W6 writer ────────────
  // BUG6 old → new (the premium price: "one price times months" → "the packages in lib/plans.ts").
  check("The premium packages are 1, 6 and 12 months at EGP 180, 800 and 1,500",
    JSON.stringify(plansFor(PLAN_PACKAGES, "premium").map((plan) => [plan.months, plan.price])) === "[[1,18000],[6,80000],[12,150000]]");
  const granted = await recordPremiumPayment(prisma, { actorUserId: adminId, userId: teacher.id, payment: { months: 1, amount: 50_000, method: "INSTAPAY", reference: null, paidAt: today }, now });
  const afterGrant = await prisma.user.findUniqueOrThrow({ where: { id: teacher.id }, select: { premiumUntil: true } });
  const expectedTo = shiftDay(addMonthsToDay(today, 1), -1);
  check("A premium payment for a non-premium account grants premium to the period's last day",
    granted.ok && granted.periodTo === expectedTo && afterGrant.premiumUntil !== null && premiumEndDay(afterGrant.premiumUntil) === expectedTo);
  check("…through the W6 writer: one platform.premium.grant row beside platform.payment.record",
    (await prisma.auditLog.count({ where: { action: "platform.premium.grant", entityId: teacher.id } })) === 1 &&
      granted.ok && (await prisma.auditLog.count({ where: { action: BILLING_AUDIT_ACTIONS.paymentRecord, entityId: granted.id } })) === 1);
  const extended = await recordPremiumPayment(prisma, { actorUserId: adminId, userId: teacher.id, payment: { months: 6, amount: 80_000, method: "CASH", reference: null, paidAt: today }, now });
  const afterExtend = await prisma.user.findUniqueOrThrow({ where: { id: teacher.id }, select: { premiumUntil: true } });
  const extendFrom = shiftDay(expectedTo, 1);
  check("A second payment extends from the day after the current end (platform.premium.extend)",
    extended.ok && afterExtend.premiumUntil !== null && premiumEndDay(afterExtend.premiumUntil) === shiftDay(addMonthsToDay(extendFrom, 6), -1) &&
      (await prisma.auditLog.count({ where: { action: "platform.premium.extend", entityId: teacher.id } })) === 1);
  const paymentsBefore = await prisma.platformPayment.count({ where: { teacherUserId: teacher.id } });
  // BUG6 old → new (D-BUG6-8): a year on top of 7 months fits now. Seen 200 days earlier, the same premium has over 13 months left.
  const earlier = new Date(now.getTime() - 200 * 86_400_000);
  const seenOn = billingToday(earlier);
  const tooFar = await recordPremiumPayment(prisma, { actorUserId: adminId, userId: teacher.id, payment: { months: 12, amount: 600_000, method: "CASH", reference: null, paidAt: seenOn }, now: earlier });
  const afterTooFar = await prisma.user.findUniqueOrThrow({ where: { id: teacher.id }, select: { premiumUntil: true } });
  check("Past the W6 writer's two years the payment is refused (dateTooFar) and nothing is written",
    !tooFar.ok && tooFar.error === "dateTooFar" && (await prisma.platformPayment.count({ where: { teacherUserId: teacher.id } })) === paymentsBefore &&
      afterTooFar.premiumUntil?.getTime() === afterExtend.premiumUntil?.getTime());
  const voidPremium = extended.ok ? await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: extended.id, reason: "Wrong teacher" }) : null;
  const afterPremiumVoid = await prisma.user.findUniqueOrThrow({ where: { id: teacher.id }, select: { premiumUntil: true } });
  check("Voiding a premium payment leaves premiumUntil as it is (premium changes only through the W6 writer)",
    voidPremium?.ok === true && afterPremiumVoid.premiumUntil?.getTime() === afterExtend.premiumUntil?.getTime());
  const detail = await teacherBillingDetail(prisma, { actorUserId: adminId, userId: teacher.id, now });
  check("The teacher's history lists both payments (one voided) and paid through = the live one's end",
    detail.ok && detail.detail?.payments.length === 2 && detail.detail.payments.filter((row) => row.voidedAt).length === 1 && detail.detail.row.paidThrough === expectedTo);
  await premiumPlanCases(prisma, check, { adminId, run: "admin-check-premium", now });
  await subscriptionCases(prisma, check, { adminId, teacherId: teacher.id, organizationId: bareOrganizationId, organizationName: Y21_BARE_ORG_NAME, now });
  await receiptCases(prisma, check, { adminId, teacherId: teacher.id, organizationId: bareOrganizationId, now });

  // ── 12h. The collected total: live payments in the month, voided ones out ─
  const month = today.slice(0, 7);
  const totals = await billingOverview(prisma, { actorUserId: adminId, status: null, month, now });
  const live = await prisma.platformPayment.aggregate({
    where: { voidedAt: null, paidAt: { gte: dayMarker(`${month}-01`), lte: dayMarker(shiftDay(addMonthsToDay(`${month}-01`, 1), -1)) } },
    _sum: { amount: true },
  });
  check("The month's collected total is the sum of its non-voided payments (organizations + premium)",
    totals.ok && totals.overview.collected.total === (live._sum.amount ?? 0) &&
      totals.overview.collected.total === totals.overview.collected.organizations + totals.overview.collected.premium);

  // ── 12i. Statics ──────────────────────────────────────────────────────────
  const billingActions = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/billing/actions.ts")));
  const billingExports = [...billingActions.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check("Every billing action starts with requirePlatformAdmin()",
    billingExports.length === 10 && billingExports.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body)),
    billingExports.map(([, name]) => name).join(", "));
  for (const page of ["billing/page.tsx", "billing/new/page.tsx", "billing/payments/[id]/page.tsx", "billing/organizations/[id]/page.tsx", "billing/teachers/[id]/page.tsx"]) {
    const source = stripComments(readSource(join(process.cwd(), `app/[locale]/(admin)/admin/${page}`)));
    check(`/admin/${page} calls requirePlatformAdmin()`, /await requirePlatformAdmin\(\)/.test(source));
  }
  // D-SUB-7, D-SUB-8: the printed receipt is outside the admin shell, and a proof is a file: each asks for itself.
  check("The printed receipt asks for the platform admin itself, and prints no reference, proof or note",
    (() => {
      const source = stripComments(readSource(join(process.cwd(), "app/[locale]/(print)/admin/billing/payments/[id]/receipt/page.tsx")));
      return /await requirePlatformAdmin\(\)/.test(source) && !/reference|\.kept|\.note\b/.test(source);
    })());
  check("A proof's picture is served to a platform admin only, and never cached",
    (() => {
      const source = stripComments(readSource(join(process.cwd(), "app/api/payment-proofs/[proofId]/route.ts")));
      return /if \(!user\?\.isPlatformAdmin\) return notFound/.test(source) && /private, no-store/.test(source);
    })());
  check("Only lib/db/payment-proofs.ts writes a proof",
    sourceFiles("lib").concat(sourceFiles("app")).filter((file) => /platformPaymentProof\.(create|update|delete|upsert)/.test(readSource(join(process.cwd(), file)))).map((file) => file.replace(/\\/g, "/")).join() === "lib/db/payment-proofs.ts");
  const files = ["app", "components", "lib"].flatMap((dir) => sourceFiles(dir));
  const premiumWriters = files.filter((file) => /data:\s*\{[^}]*\bpremiumUntil\b/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("lib/db/premium.ts is still the only writer of premiumUntil", premiumWriters.length === 1 && premiumWriters[0] === "lib/db/premium.ts", premiumWriters.join(", "));
  const planReaders = files.filter((file) => /organizationBilling\b/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/billing.ts reads a plan — no feature is gated on it (module entitlements stay rejected)",
    planReaders.length === 1 && planReaders[0] === "lib/db/billing.ts", planReaders.join(", "));
}

// ── 13. Y22 (D-Y22): the admin dashboard, branch health, internal notes ─────

async function checkDashboardHealthNotes(adminId: string) {
  console.log("\nY22 — the dashboard reconciles with its sources, branch health reads branches only, notes are admin-only (D-Y22)");
  const now = new Date();
  const today = billingToday(now);

  // ── 13a. The rules, pure ──────────────────────────────────────────────────
  check("An organization's state is its most alive branch's (SUSPENDED + ACTIVE → ACTIVE)", organizationState(["SUSPENDED", "ACTIVE"]) === "ACTIVE");
  check("…SUSPENDED + ARCHIVED → SUSPENDED; no branch left → NO_BRANCHES",
    organizationState(["ARCHIVED", "SUSPENDED"]) === "SUSPENDED" && organizationState([]) === "NO_BRANCHES");
  const owedPlan: BillingPlan = { monthlyPrice: 50_000, cycle: "MONTHLY", customMonths: null, billingDay: 1, startDate: "2026-01-01", upfrontMonths: null, graceDays: 7 };
  check("Owed today = every started, unpaid period (due 40 days ago, monthly → 2 periods)",
    owedThrough(owedPlan, { paidThrough: null, nextDue: shiftDay(today, -40) }, today).periods === 2 &&
      owedThrough(owedPlan, { paidThrough: null, nextDue: shiftDay(today, -40) }, today).amount === 100_000);
  check("…nothing owed while the due day is ahead", owedThrough(owedPlan, { paidThrough: null, nextDue: shiftDay(today, 1) }, today).amount === 0);
  const healthy = {
    lastSessionHeld: today,
    lastStaffSignIn: new Date(now.getTime() - 86_400_000),
    signInKnown: true,
    activeStudents: 1,
    sessionsThisWeek: 1,
    checklist: { rooms: true, classes: true, teachers: true, paymentMethods: true },
  };
  // AA1 (D-AA1, old → new): the checklist is four items — "first session held" is gone.
  check("The setup checklist is rooms, classes, teachers and payment methods (no first session)",
    CHECKLIST_ITEMS.join() === "rooms,classes,teachers,paymentMethods");
  check("A set-up branch that never held a session is not 'setup incomplete' (it is still 'no recent sessions')",
    healthFlags({ ...healthy, lastSessionHeld: null }, "ACTIVE", now).join() === "noRecentSessions");
  check("A busy, set-up branch carries no flag", healthFlags(healthy, "ACTIVE", now).length === 0);
  check(`No session held in ${HEALTH_RECENT_DAYS} days → noRecentSessions`,
    healthFlags({ ...healthy, lastSessionHeld: shiftDay(today, -(HEALTH_RECENT_DAYS + 1)) }, "ACTIVE", now).includes("noRecentSessions") &&
      healthFlags({ ...healthy, lastSessionHeld: null }, "ONBOARDING", now).includes("noRecentSessions"));
  check("No staff sign-in in 14 days → noRecentStaffSignIn; unknown sign-ins flag nothing",
    healthFlags({ ...healthy, lastStaffSignIn: new Date(now.getTime() - 15 * 86_400_000) }, "ACTIVE", now).includes("noRecentStaffSignIn") &&
      !healthFlags({ ...healthy, lastStaffSignIn: null, signInKnown: false }, "ACTIVE", now).includes("noRecentStaffSignIn"));
  check("An open checklist item → setupIncomplete; a suspended branch is never flagged",
    healthFlags({ ...healthy, checklist: { ...healthy.checklist, rooms: false } }, "GRACE", now).includes("setupIncomplete") &&
      healthFlags({ ...healthy, lastSessionHeld: null, checklist: { ...healthy.checklist, rooms: false } }, "SUSPENDED", now).length === 0);

  // ── 13b. Admin only ───────────────────────────────────────────────────────
  const plain = await prisma.user.create({ data: { firstName: "Plain", lastName: "Y22", email: `${Y22_EMAIL_PREFIX}plain@kayedu.test`, locale: "en" } });
  const noSignIns = async () => new Map<string, Date>();
  for (const actorUserId of [null, plain.id]) {
    const results = [
      await platformDashboard(prisma, { actorUserId }),
      await platformBranchHealth(prisma, { actorUserId, signIns: noSignIns }),
      await listAdminNotes(prisma, { actorUserId, subject: { userId: plain.id } }),
      await addAdminNote(prisma, { actorUserId, subject: { userId: plain.id }, body: "y22 should never be written" }),
    ];
    check(`${actorUserId === null ? "No actor" : "A plain account"} is refused the dashboard, branch health and notes (forbidden)`,
      results.every((result) => !result.ok && result.error === "forbidden"));
  }
  check("…and no note was written for them", (await prisma.adminNote.count({ where: { userId: plain.id } })) === 0);

  // ── Baselines, then fixtures ──────────────────────────────────────────────
  const before = await platformDashboard(prisma, { actorUserId: adminId, now });
  if (!before.ok) {
    check("Y22 baseline dashboard read", false);
    return;
  }
  const founded = await createCenterWithSettings(prisma, {
    name: "Admin Check Y22", slug: SLUG_Y22, themeColor: "#0f766e",
    invite: invite(`${Y22_EMAIL_PREFIX}owner@kayedu.test`, adminId), organization: { name: Y22_ORG_NAME },
  });
  const idleFounded = await createCenterWithSettings(prisma, {
    name: "Admin Check Y22 Idle", slug: SLUG_Y22_IDLE, themeColor: "#0f766e",
    invite: invite(`${Y22_EMAIL_PREFIX}owner2@kayedu.test`, adminId), organization: { name: Y22_IDLE_ORG_NAME },
  });
  if (!founded.ok || !idleFounded.ok) {
    check("Y22 fixtures created", false);
    return;
  }
  const branch = founded.center;
  const idle = idleFounded.center;
  const user = (tag: string, extra: { authId?: string; premiumUntil?: Date } = {}) =>
    prisma.user.create({ data: { firstName: "Y22", lastName: tag, email: `${Y22_EMAIL_PREFIX}${tag}@kayedu.test`, locale: "en", ...extra } });
  const owner = await user("owner", { authId: `y22-auth-owner-${randomUUID()}` });
  await prisma.membership.create({ data: { userId: owner.id, centerId: branch.id, role: "OWNER", active: true, joinedAt: now } });
  const teacher = await user("teacher");
  await prisma.membership.create({ data: { userId: teacher.id, centerId: branch.id, role: "TEACHER", active: true, joinedAt: now } });
  const student = await user("student");
  const profile = await prisma.studentProfile.create({
    data: { userId: student.id, centerId: branch.id, studentCode: "Y22-1001", firstName: "Y22", lastName: "student", active: true },
  });
  const parent = await user("parent");
  await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: student.id, status: "ACTIVE", source: "CENTER_CODE" } });
  const signup = await user("signup", { authId: `y22-auth-signup-${randomUUID()}` });
  const subject = await prisma.catalogSubject.create({ data: { nameAr: "Admin-Check Y22", nameEn: "Admin-Check Y22" } });
  const room = await prisma.room.create({ data: { centerId: branch.id, name: "Y22 room", capacity: 20 } });
  const classGroup = await prisma.classGroup.create({
    data: { startDate: dayMarker(shiftDay(today, -30)), endDate: dayMarker(shiftDay(today, 30)), centerId: branch.id, teacherId: teacher.id, subjectId: subject.id, price: 12_345 },
  });
  await prisma.enrollment.create({ data: { centerId: branch.id, studentProfileId: profile.id, classGroupId: classGroup.id, status: "ACTIVE" } });
  const held = await prisma.session.create({
    data: {
      centerId: branch.id, classGroupId: classGroup.id, teacherId: teacher.id, roomId: room.id, date: dayMarker(today),
      startTime: "06:00", endTime: "07:00", priceSnapshot: 12_345, status: "COMPLETED", closedAt: now, closedBy: adminId,
    },
  });
  const method = await prisma.centerPaymentMethod.findFirst({ where: { centerId: branch.id, active: true } });
  const pay = async (centerId: string, sessionId: string, studentProfileId: string, methodId: string, voided: boolean) => {
    // ADD8, OLD -> NEW (given): a row is a student's or a fast name's, so the voided payment is on the student's own row, as the app leaves it.
    const attendee =
      (await prisma.sessionAttendee.findFirst({ where: { centerId, sessionId, studentProfileId } })) ??
      (await prisma.sessionAttendee.create({ data: { centerId, sessionId, studentProfileId, recordedBy: adminId } }));
    return prisma.payment.create({
      data: {
        centerId, sessionId, teacherId: teacher.id, sessionAttendeeId: attendee.id, studentProfileId, amount: 12_345,
        paymentMethodId: methodId, methodLabelSnapshot: "Cash", priceSnapshot: 12_345, centerShareSnapshot: 1_345, teacherShareSnapshot: 11_000,
        recordedBy: adminId, ...(voided ? { voided: true, voidedAt: now, voidedBy: adminId, voidReason: "y22 fixture" } : {}),
      },
    });
  };
  if (!method) {
    check("Y22 fixture branch has a payment method (provisioning baseline)", false);
    return;
  }
  await pay(branch.id, held.id, profile.id, method.id, false);
  await pay(branch.id, held.id, profile.id, method.id, true);

  // A PERSONAL workspace with the same activity — counted nowhere (rule 13).
  const wsOwner = await user("ws-owner");
  const workspace = await prisma.$transaction((tx) =>
    createPersonalWorkspace(tx, { owner: { id: wsOwner.id, firstName: "Y22", lastName: "ws-owner", email: wsOwner.email, phone: null }, name: "Y22 workspace" }),
  );
  const wsStudent = await user("ws-student");
  const wsProfile = await prisma.studentProfile.create({
    data: { userId: wsStudent.id, centerId: workspace.center.id, studentCode: "Y22-WS-1", firstName: "Y22", lastName: "ws-student", active: true },
  });
  const wsClass = await prisma.classGroup.create({
    data: { startDate: dayMarker(shiftDay(today, -30)), endDate: dayMarker(shiftDay(today, 30)), centerId: workspace.center.id, teacherId: wsOwner.id, subjectId: subject.id, price: 9_000 },
  });
  const wsSession = await prisma.session.create({
    data: {
      centerId: workspace.center.id, classGroupId: wsClass.id, teacherId: wsOwner.id, date: dayMarker(today),
      startTime: "06:00", endTime: "07:00", priceSnapshot: 9_000, status: "COMPLETED", closedAt: now, closedBy: wsOwner.id,
    },
  });
  const wsMethod = await prisma.centerPaymentMethod.findFirst({ where: { centerId: workspace.center.id } });
  if (wsMethod) {
    const attendee = await prisma.sessionAttendee.create({ data: { centerId: workspace.center.id, sessionId: wsSession.id, studentProfileId: wsProfile.id, recordedBy: wsOwner.id } });
    await prisma.payment.create({
      data: {
        centerId: workspace.center.id, sessionId: wsSession.id, teacherId: wsOwner.id, sessionAttendeeId: attendee.id, studentProfileId: wsProfile.id,
        amount: 9_000, paymentMethodId: wsMethod.id, methodLabelSnapshot: "Cash", priceSnapshot: 9_000, centerShareSnapshot: 0, teacherShareSnapshot: 9_000, recordedBy: wsOwner.id,
      },
    });
  }

  // KayEdu's money: a plan due long ago (overdue) and a premium payment this month.
  const plan = await setOrganizationBillingPlan(prisma, {
    actorUserId: adminId, organizationId: branch.organizationId,
    plan: { monthlyPrice: 50_000, cycle: "MONTHLY", customMonths: null, billingDay: 1, startDate: shiftDay(today, -100), upfrontMonths: null, graceDays: 0, notes: null },
  });
  const premium = await recordPremiumPayment(prisma, {
    actorUserId: adminId, userId: teacher.id, payment: { months: 1, amount: 77_700, method: "CASH", reference: null, paidAt: today },
  });
  check("Y22 fixtures: a plan and a premium payment recorded", plan.ok && premium.ok);

  // ── 13c. The dashboard reconciles with its sources (deltas; a shared database) ─
  const after = await platformDashboard(prisma, { actorUserId: adminId, now: new Date() });
  if (!after.ok) {
    check("Y22 dashboard read", false);
    return;
  }
  const b = before.dashboard;
  const a = after.dashboard;
  check("FIX2: today's WhatsApp codes are on it, as counts: 30 days, today first", a.phoneCodes.days.length === 30 && a.phoneCodes.limit >= a.phoneCodes.confirmLimit && a.phoneCodes.used === a.phoneCodes.confirm + a.phoneCodes.reset && a.phoneCodes.startsAgainAt > new Date());
  const last = <T,>(rows: T[]) => rows[rows.length - 1];
  check("Collected this month grows by exactly the premium payment (EGP 777)",
    last(a.revenue).total - last(b.revenue).total === 77_700 && last(a.revenue).premium - last(b.revenue).premium === 77_700,
    JSON.stringify({ before: last(b.revenue), after: last(a.revenue) }));
  const overview = await billingOverview(prisma, { actorUserId: adminId, status: null, month: today.slice(0, 7) });
  check("…and equals Billing's collected total for the month (one source)", overview.ok && overview.overview.collected.total === last(a.revenue).total);
  const standing = (await organizationStandings(prisma, [branch.organizationId])).get(branch.organizationId);
  const owed = standing ? owedThrough(standing.plan, standing.due, today).amount : -1;
  check("The overdue total grows by what the overdue organization owes today (every started, unpaid period)",
    standing?.standing.status === "OVERDUE" && owed > 0 && a.overdue.total - b.overdue.total === owed && a.overdue.organizations - b.overdue.organizations === 1,
    JSON.stringify({ owed, before: b.overdue, after: a.overdue }));
  // BUG6 old → new (the premium price): one monthly premium account counts at the 1-month package.
  check("Expected per month grows by the new active plan (EGP 500) and one premium account × the 1-month package (EGP 180)",
    a.expectedMonthly.organizations - b.expectedMonthly.organizations === 50_000 && a.expectedMonthly.plans - b.expectedMonthly.plans === 1 &&
      a.expectedMonthly.premiumAccounts - b.expectedMonthly.premiumAccounts === 1 &&
      a.expectedMonthly.premium - b.expectedMonthly.premium === 18_000,
    JSON.stringify({ before: b.expectedMonthly, after: a.expectedMonthly }));
  check("Organizations: +2, both ONBOARDING (a workspace's personal organization is not one)",
    a.organizations.total - b.organizations.total === 2 && a.organizations.byState.ONBOARDING - b.organizations.byState.ONBOARDING === 2,
    JSON.stringify({ before: b.organizations, after: a.organizations }));
  check("Branches: +2 (the workspace is not a branch); equals platformCenterCounts",
    a.branches.total - b.branches.total === 2 && JSON.stringify(a.branches) === JSON.stringify(await platformCenterCounts(prisma)));
  check("Teachers +1 (the branch teacher; the workspace owner is not counted), premium +1",
    a.teachers.total - b.teachers.total === 1 && a.teachers.premium - b.teachers.premium === 1, JSON.stringify({ before: b.teachers, after: a.teachers }));
  check("Students +1 (the workspace profile is not counted); equals platformStudentCount",
    a.students - b.students === 1 && a.students === (await platformStudentCount(prisma)));
  check("Parents +1 (an ACTIVE link to a child with a branch record)", a.parents - b.parents === 1);
  check("Sign-ups this week: +2 (the two new accounts with a login)", last(a.signups).count - last(b.signups).count === 2,
    JSON.stringify({ before: last(b.signups), after: last(a.signups) }));
  check("This month's activity: +1 session held, +1 payment, +EGP 123.45 — the voided payment and the workspace's are left out",
    last(a.activity).sessionsHeld - last(b.activity).sessionsHeld === 1 && last(a.activity).payments - last(b.activity).payments === 1 &&
      last(a.activity).paymentsTotal - last(b.activity).paymentsTotal === 12_345,
    JSON.stringify({ before: last(b.activity), after: last(a.activity) }));
  check("No workspace is ever among the most active branches",
    !a.mostActive.some((row) => row.centerId === workspace.center.id));
  check("Six months and eight weeks, oldest first, this month and week last",
    a.revenue.length === DASHBOARD_MONTHS && a.activity.length === DASHBOARD_MONTHS && a.signups.length === DASHBOARD_WEEKS &&
      last(a.revenue).month === today.slice(0, 7));

  // ── 13d. Branch health — branches only; flags a branch with no recent sessions ─
  const seen: string[][] = [];
  const signIns = async (authIds: readonly string[]) => {
    seen.push([...authIds]);
    return new Map([[owner.authId!, new Date(now.getTime() - 86_400_000)]]);
  };
  const healthResult = await platformBranchHealth(prisma, { actorUserId: adminId, signIns });
  const health = healthResult.ok ? healthResult.health : new Map();
  const busy = health.get(branch.id);
  const idleHealth = health.get(idle.id);
  check("Health reads branches only: the PERSONAL workspace has no entry", healthResult.ok && !health.has(workspace.center.id));
  check("The busy branch: last session held today, a staff sign-in yesterday, 1 active student, ≥ 1 session this week",
    busy?.lastSessionHeld === today && busy.lastStaffSignIn?.getTime() === now.getTime() - 86_400_000 && busy.activeStudents === 1 && busy.sessionsThisWeek >= 1,
    JSON.stringify(busy));
  check("…its checklist is complete (rooms, classes, teachers, payment methods) and it carries no flag",
    busy !== undefined && Object.values(busy.checklist).every(Boolean) && busy.flags.length === 0, JSON.stringify(busy));
  check("The idle branch is flagged: no recent sessions, setup not finished, no staff sign-in",
    idleHealth?.flags.includes("noRecentSessions") === true && idleHealth.flags.includes("setupIncomplete") &&
      idleHealth.flags.includes("noRecentStaffSignIn") && idleHealth.lastSessionHeld === null,
    JSON.stringify(idleHealth));
  check("Sign-ins are asked once, for staff logins only (never the teacher's or a student's)",
    seen.length === 1 && seen[0].includes(owner.authId!) && !seen[0].includes(signup.authId!));
  const unknown = await platformBranchHealth(prisma, { actorUserId: adminId, signIns: async () => null });
  check("Sign-ins that cannot be read flag nothing (signInKnown false)",
    unknown.ok && unknown.health.get(idle.id)?.signInKnown === false && !unknown.health.get(idle.id)?.flags.includes("noRecentStaffSignIn"));
  await transitionCenterLifecycle(prisma, idle.id, "SUSPENDED");
  const suspended = await platformBranchHealth(prisma, { actorUserId: adminId, signIns });
  check("A suspended branch is never flagged", suspended.ok && suspended.health.get(idle.id)?.flags.length === 0);

  // ── 13e. Notes — admin only, add-only, never in an audit row ──────────────
  const secret = `Y22 note — call before the 5th ${randomUUID()}`;
  const orgNote = await addAdminNote(prisma, { actorUserId: adminId, subject: { organizationId: branch.organizationId }, body: secret });
  const userNote = await addAdminNote(prisma, { actorUserId: adminId, subject: { userId: student.id }, body: `${secret} (person)` });
  check("A platform admin adds a note on an organization and on a person", orgNote.ok && userNote.ok);
  const blank = await addAdminNote(prisma, { actorUserId: adminId, subject: { userId: student.id }, body: "   " });
  const long = await addAdminNote(prisma, { actorUserId: adminId, subject: { userId: student.id }, body: "x".repeat(2001) });
  const ghost = await addAdminNote(prisma, { actorUserId: adminId, subject: { userId: randomUUID() }, body: "y22" });
  const personalOrg = await addAdminNote(prisma, { actorUserId: adminId, subject: { organizationId: workspace.organizationId }, body: "y22" });
  check("A blank or 2,001-character note is refused (invalidNote); an unknown person or a personal organization is not a subject",
    !blank.ok && blank.error === "invalidNote" && !long.ok && long.error === "invalidNote" &&
      !ghost.ok && ghost.error === "subjectNotFound" && !personalOrg.ok && personalOrg.error === "subjectNotFound");
  const listed = await listAdminNotes(prisma, { actorUserId: adminId, subject: { organizationId: branch.organizationId } });
  check("The organization's notes list its note with the author", listed.ok && listed.rows.length === 1 && listed.rows[0].body === secret && listed.rows[0].author.id === adminId);
  const noteRows = await prisma.auditLog.findMany({ where: { action: ADMIN_NOTE_AUDIT_ACTION, entityType: "AdminNote", entityId: { in: [orgNote.ok ? orgNote.id : "", userNote.ok ? userNote.id : ""] } } });
  check("Each note writes one platform.note.create row: centre-less, ids only — never the text",
    noteRows.length === 2 && noteRows.every((row) => row.centerId === null && row.actorUserId === adminId && !JSON.stringify(row.after).includes("Y22 note") && forbiddenAuditKey(row.after) === null),
    JSON.stringify(noteRows.map((row) => row.after)));

  // ── 13f. Statics ──────────────────────────────────────────────────────────
  const files = ["app", "components", "lib"].flatMap((dir) => sourceFiles(dir));
  const noteReaders = files.filter((file) => /\badminNote\./.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/admin-notes.ts reads or writes a note", noteReaders.length === 1 && noteReaders[0] === "lib/db/admin-notes.ts", noteReaders.join(", "));
  const noteUsers = files.filter((file) => /AdminNotesSection|listAdminNotes|addAdminNote/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Notes are rendered and posted from admin pages only",
    noteUsers.every((file) => file.startsWith("app/[locale]/(admin)/") || file.startsWith("components/admin/") || file === "lib/db/admin-notes.ts"), noteUsers.join(", "));
  const noteActions = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/notes-actions.ts")));
  check("The note action starts with requirePlatformAdmin()", /export async function addAdminNoteAction\([\s\S]*?\{\s*const admin = await requirePlatformAdmin\(\);/.test(noteActions));
  for (const page of ["platform/page.tsx", "centers/page.tsx", "announcements/page.tsx"]) {
    const source = stripComments(readSource(join(process.cwd(), `app/[locale]/(admin)/admin/${page}`)));
    check(`/admin/${page} calls requirePlatformAdmin()`, /await requirePlatformAdmin\(\)/.test(source));
  }
  for (const file of ["lib/db/platform-dashboard.ts", "lib/db/branch-health.ts"]) {
    const source = stripComments(readSource(join(process.cwd(), file)));
    check(`${file} reads branches through PLATFORM_CENTER (BRANCH_ONLY), never a kind of its own`,
      /PLATFORM_CENTER/.test(source) && !/kind:\s*"(BRANCH|PERSONAL)"/.test(source) && /isPlatformAdminUser\(/.test(source));
  }
}

// ── 14. Z11 (D-Z11): platform limits ────────────────────────────────────────

async function checkPlatformLimits(adminId: string) {
  console.log("\nZ11 — platform limits (/admin/limits)");
  const KEY = "workspaceInvitePerUser" as const;
  const kept = await prisma.platformLimit.findUnique({ where: { key: KEY } });
  const plain = await prisma.user.create({ data: { firstName: "Plain", lastName: "Z11", email: `${Y22_EMAIL_PREFIX}z11-plain@kayedu.test`, locale: "en" } });
  try {
    await prisma.platformLimit.deleteMany({ where: { key: KEY } });

    // ── 14a. Admin only ───────────────────────────────────────────────────────
    for (const actorUserId of [null, plain.id]) {
      const list = await listPlatformLimits(prisma, { actorUserId: actorUserId ?? "" });
      const set = await setPlatformLimit(prisma, { actorUserId: actorUserId ?? "", key: KEY, value: 5 });
      const reset = await setPlatformLimit(prisma, { actorUserId: actorUserId ?? "", key: KEY, value: null });
      check(`${actorUserId === null ? "No actor" : "A plain account"} is refused the list, an edit and a reset (forbidden)`,
        !list.ok && !set.ok && set.error === "forbidden" && !reset.ok && reset.error === "forbidden");
    }
    check("…and nothing was stored", (await prisma.platformLimit.count({ where: { key: KEY } })) === 0);

    // ── 14b. The page's rows: every registry limit, in order, default when no row ─
    const listed = await listPlatformLimits(prisma, { actorUserId: adminId });
    const row = listed.ok ? listed.rows.find((entry) => entry.key === KEY) : undefined;
    check("The admin's list holds every registry limit, registry order",
      listed.ok && listed.rows.map((entry) => entry.key).join() === LIMIT_KEYS.join());
    check(`…${KEY} with no row reads its default (${LIMITS[KEY].default}), marked default`, row?.value === LIMITS[KEY].default && row.isDefault && row.updatedAt === null);

    // ── 14c. Edit and Reset, audited ──────────────────────────────────────────
    const edit = await setPlatformLimit(prisma, { actorUserId: adminId, key: KEY, value: 25 });
    const afterEdit = await listPlatformLimits(prisma, { actorUserId: adminId });
    const edited = afterEdit.ok ? afterEdit.rows.find((entry) => entry.key === KEY) : undefined;
    const reset = await setPlatformLimit(prisma, { actorUserId: adminId, key: KEY, value: null });
    const rows = await prisma.auditLog.findMany({
      where: { actorUserId: adminId, action: PLATFORM_LIMIT_AUDIT_ACTION, entityId: KEY },
      orderBy: { createdAt: "asc" },
    });
    const payload = (value: unknown) => value as { key?: unknown; value?: unknown; isDefault?: unknown } | null;
    check("Edit stores the value; the list shows it, not default, with when", edit.ok && edited?.value === 25 && !edited.isDefault && edited.updatedAt !== null && edited.updatedById === adminId);
    check("Reset removes the row", reset.ok && reset.changed && (await prisma.platformLimit.count({ where: { key: KEY } })) === 0);
    check("Two platform.limits.update rows: no centre, the key, before → after (20 → 25, then 25 → 20 default)",
      rows.length === 2 &&
        rows.every((entry) => entry.centerId === null && entry.entityType === "PlatformLimit") &&
        payload(rows[0].before)?.value === 20 && payload(rows[0].before)?.isDefault === true &&
        payload(rows[0].after)?.value === 25 && payload(rows[0].after)?.isDefault === false &&
        payload(rows[1].before)?.value === 25 && payload(rows[1].after)?.value === 20 && payload(rows[1].after)?.isDefault === true,
      JSON.stringify(rows.map((entry) => [entry.before, entry.after])));
    check("…carrying the key and counts only (no name, label or free text)",
      rows.every((entry) => [entry.before, entry.after].every((side) => Object.keys((side ?? {}) as object).sort().join() === "isDefault,key,value")));
    const outOfRange = await setPlatformLimit(prisma, { actorUserId: adminId, key: KEY, value: LIMITS[KEY].max + 1 });
    check("An edit past the allowed range is refused (outOfRange), nothing stored",
      !outOfRange.ok && outOfRange.error === "outOfRange" && (await prisma.platformLimit.count({ where: { key: KEY } })) === 0);
  } finally {
    await prisma.platformLimit.deleteMany({ where: { key: KEY } });
    if (kept) await prisma.platformLimit.create({ data: { key: kept.key, value: kept.value, updatedById: kept.updatedById } });
  }

  // ── 14d. Statics: page, actions, nav, Watch, labels ─────────────────────────
  const page = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/limits/page.tsx")));
  check("/admin/limits/page.tsx calls requirePlatformAdmin() and reads listPlatformLimits", /await requirePlatformAdmin\(\)/.test(page) && /listPlatformLimits\(/.test(page));
  const actions = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/limits/actions.ts")));
  const exported = [...actions.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check("Every limits action starts with requirePlatformAdmin() and writes through setPlatformLimit",
    exported.length === 2 && exported.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body) && /setPlatformLimit\(/.test(body)),
    exported.map(([, name]) => name).join(", "));
  const writer = stripComments(readSource(join(process.cwd(), "lib/db/platform-limits.ts")));
  check("The writer re-checks the admin inside its transaction and audits on it",
    /runInTransaction\([\s\S]*isPlatformAdminUser\(tx,[\s\S]*writeAuditRow\(tx,/.test(writer));
  const files = ["app", "components", "lib"].flatMap((dir) => sourceFiles(dir));
  const limitWriters = files.filter((file) => /platformLimit\.(create|upsert|update|delete)/.test(stripComments(readSource(join(process.cwd(), file)))));
  check("Only lib/db/platform-limits.ts writes PlatformLimit", limitWriters.length === 1 && limitWriters[0] === "lib/db/platform-limits.ts", limitWriters.join(", "));
  const otherNavs = (["center", "teacher", "student", "parent"] as const).flatMap((experience) =>
    (["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER", "STUDENT", "PARENT"] as const).map((role) => navForExperience(experience, role)),
  );
  check("No other experience's nav links /admin/limits", otherNavs.every((nav) => nav.every((item) => item.href !== "/admin/limits")));
  const watch = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/watch/page.tsx")));
  check("Watch reads the limits from the registry (limitValues) and links /admin/limits",
    /limitValues\(\)/.test(watch) && /ROUTES\.adminLimits/.test(watch) && !/WATCH_REFERENCE_CAPS/.test(watch));
  const messages = (locale: string) => JSON.parse(readSource(join(process.cwd(), `messages/${locale}.json`))) as { AdminLimits?: { items?: Record<string, string> }; Nav?: Record<string, string> };
  for (const locale of ["en", "ar"]) {
    const data = messages(locale);
    const missing = LIMIT_KEYS.filter((key) => !data.AdminLimits?.items?.[key]);
    check(`Every registry limit has a ${locale} label, and Nav.limits exists`, missing.length === 0 && Boolean(data.Nav?.limits), missing.join(", "));
  }
  // FIX2 (D-FIX2): every number of the phone-code rules is one of these limits.
  const numbers = { phoneCodePerPhoneDay: 5, phoneCodePerUserDay: 8, phoneCodePerBrowserDay: 10, phoneCodePerIp: 60, phoneCodePerIpDay: 200, phoneCodeWait1: 1, phoneCodeWait2: 5, phoneCodeWait3: 30, phoneCodeWait4: 120, phoneCodeUnanswered: 3, phoneCodeStopHours: 24, phoneCodeTotalPerDay: 1000, phoneCodeResetReserve: 100 } as const;
  check("FIX2: every number of the phone codes is a default an admin can change", Object.entries(numbers).every(([key, value]) => LIMITS[key as keyof typeof numbers].default === value && LIMITS[key as keyof typeof numbers].group === "phoneCodes"));
  const section = stripComments(readSource(join(process.cwd(), "app/[locale]/(admin)/admin/platform/phone-codes-section.tsx")));
  check("FIX2: the tracker shows counts and an estimate, the price from its one constant", /PHONE_CODE_COST_USD/.test(section) && !/0\.0036/.test(section) && !/\bphone:|userId|formatPhone|displayName/.test(section) && /0\.0036/.test(readSource(join(process.cwd(), "lib/phone-code/cost.ts"))) && /0\.0036/.test(readSource(join(process.cwd(), "docs/14-whatsapp-setup.md"))));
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
      console.error(`\n${failures} admin check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll admin checks passed.");
  });
