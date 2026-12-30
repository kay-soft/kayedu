// Relative imports on purpose (P1): `scripts/diagnose-nav.ts`, `seed:verify`
// and `check:permissions` compute the nav a role would see through THIS file —
// the same function the shell calls — outside the Next.js runtime, where the
// `@/` alias does not resolve. (Same discipline as lib/db/*.)
import type { TenantRole, PermissionGrants, Permission } from "../../lib/auth/permissions.ts";
import { can } from "../../lib/auth/permissions.ts";
import { ROUTES, type ShellExperience } from "../../lib/routes.ts";

/**
 * Icon names are passed as strings so the nav stays serializable across the
 * server/client boundary; the client maps them in shell-icon.tsx.
 */
export type ShellIconName =
  | "dashboard"
  | "reception"
  | "sessions"
  | "classes"
  | "students"
  | "followUp"
  | "teachers"
  | "analytics"
  | "expenses"
  | "approvals"
  | "settings"
  | "schedule"
  | "calendar"
  | "discover"
  | "centers"
  | "platform"
  | "catalog"
  | "refunds"
  | "settlements"
  | "audit"
  | "profile"
  | "assessments"
  | "assistants"
  | "workspaces"
  | "earnings"
  | "workbooks"
  | "codes"
  | "users"
  | "owners"
  | "watch"
  | "billing"
  | "announcements"
  | "limits";

export type ShellNavItem = {
  href: string;
  /** Key under the `Nav` namespace in messages/*.json. */
  labelKey: string;
  icon: ShellIconName;
  /**
   * Key under the `NavGroups` namespace. Consecutive items sharing a group sit
   * under one small heading (docs/04 §5 "Sidebar"); an item with no group is
   * drawn without one. A route a later milestone owns has no entry here at all
   * — the nav never shows a link a centre cannot use.
   */
  group?: string;
  /**
   * How many requests wait behind this item (F7) — the Approvals badge. Set by
   * the shell frames after `navForExperience`, never by the nav definition
   * itself: it is a per-request fact (and only for someone who can act on it),
   * not part of what a role may see.
   */
  pendingCount?: number;
};

/**
 * A nav item and the permission that shows it. **The page's own gate is the
 * authority** (P1, docs/02-architecture.md §6.2): an item's `permission` must
 * be exactly the action its page asserts with `requirePermission`, no more and
 * no less — an item broader than its page is a link that bounces the user
 * home, one narrower hides a page they may open. `check:permissions` reads each
 * page file and compares, so the two cannot drift apart silently.
 */
export type NavDef = ShellNavItem & { permission?: Permission };

export const CENTER_NAV: NavDef[] = [
  { href: ROUTES.centerDashboard, labelKey: "dashboard", icon: "dashboard" },
  { href: ROUTES.centerReception, labelKey: "reception", icon: "reception", permission: "reception.use", group: "frontDesk" },
  // BUG10 (D-BUG10-1): when the rooms are free — whoever sees the Sessions sees the week.
  { href: ROUTES.centerSchedule, labelKey: "schedule", icon: "schedule", permission: "session.view", group: "frontDesk" },
  { href: ROUTES.centerSessions, labelKey: "sessions", icon: "sessions", permission: "session.view", group: "frontDesk" },
  { href: ROUTES.centerApprovals, labelKey: "approvals", icon: "approvals", permission: "approvals.manage", group: "frontDesk" },
  { href: ROUTES.centerClasses, labelKey: "classes", icon: "classes", permission: "class.manage", group: "academics" },
  { href: ROUTES.centerStudents, labelKey: "students", icon: "students", permission: "student.manage", group: "academics" },
  // ADD3 (D-ADD3-1): whom to call today.
  { href: ROUTES.centerFollowUp, labelKey: "followUp", icon: "followUp", permission: "student.followUp", group: "academics" },
  { href: ROUTES.centerTeachers, labelKey: "teachers", icon: "teachers", permission: "teacher.manage", group: "academics" },
  { href: ROUTES.centerAnalytics, labelKey: "analytics", icon: "analytics", permission: "analytics.center.view", group: "money" },
  { href: ROUTES.centerExpenses, labelKey: "expenses", icon: "expenses", permission: "expense.manage", group: "money" },
  { href: ROUTES.centerRefunds, labelKey: "refunds", icon: "refunds", permission: "payment.refund", group: "money" },
  { href: ROUTES.centerSettlements, labelKey: "settlements", icon: "settlements", permission: "settlement.manage", group: "money" },
  // Y13 (D-Y13): workbooks a teacher hands over — stock, sales, the teacher's position.
  { href: ROUTES.centerWorkbooks, labelKey: "workbooks", icon: "workbooks", permission: "workbook.view", group: "money" },
  // Z7 (D-Z07 item 5): access codes — the workbook ledger's codes products,
  // on the same permission (no new matrix action, D-Z07 item 6).
  { href: ROUTES.centerCodes, labelKey: "codes", icon: "codes", permission: "workbook.view", group: "money" },
  // SEC-2c: the audit trail (SEC-07) — the page asserts `audit.view`.
  { href: ROUTES.centerAudit, labelKey: "audit", icon: "audit", permission: "audit.view", group: "money" },
  // Settings owns its own sub-navigation (users & roles lives under it).
  { href: ROUTES.centerSettings, labelKey: "settings", icon: "settings", permission: "center.settings.edit" },
];

export const TEACHER_NAV: NavDef[] = [
  { href: ROUTES.teacherDashboard, labelKey: "dashboard", icon: "dashboard" },
  { href: ROUTES.teacherSessions, labelKey: "sessions", icon: "sessions" },
  // U7: the month calendar of the teacher's own sessions.
  { href: ROUTES.teacherCalendar, labelKey: "calendar", icon: "calendar" },
  { href: ROUTES.teacherStudents, labelKey: "students", icon: "students" },
  // Y10 (D-Y10): Classes opens on "My classes" for every teacher (an ACTIVE
  // TEACHER membership is the authority, like the class page); its "My
  // requests" tab is shown only where a branch grants `changeRequest.create`.
  // (P1 had gated the item on that cell while the page was the request form.)
  { href: ROUTES.teacherClasses, labelKey: "classes", icon: "classes" },
  // Y9 (D-Y09): the centre directory, for every teacher — ask any branch open
  // to requests for a class or a session. No permission: a non-member has no
  // cell at that branch, and the action applies the branch's own rule.
  { href: ROUTES.teacherCenters, labelKey: "centers", icon: "centers" },
  // W2 (D-W30): the teacher's own exams and homework — the page asserts
  // `assessment.manage.own`, in TEACHER's baseline.
  {
    href: ROUTES.teacherAssessments,
    labelKey: "assessments",
    icon: "assessments",
    permission: "assessment.manage.own",
  },
  {
    href: ROUTES.teacherApprovals,
    labelKey: "approvals",
    icon: "approvals",
    permission: "reservation.manage.own",
  },
  // W8d (D-W29, D-W41): spec §4.2 item 1's analytics screen, delivered as
  // Earnings — every branch where the teacher holds `analytics.own.view` and
  // every workspace they own. No permission on the item: the page lists only
  // the sources the teacher may see (and explains when there are none), like
  // Assistants and Workspaces, and a workspace-only teacher has no cell at all.
  { href: ROUTES.teacherEarnings, labelKey: "earnings", icon: "earnings" },
  { href: ROUTES.teacherSettlements, labelKey: "settlements", icon: "settlements" },
  // Y13 (D-Y13 item 6): the teacher's own workbooks, read-only — the page
  // asserts `workbook.own.view` (TEACHER baseline, Owner-switchable). The
  // shell also drops the item for a teacher with no workbook in view
  // (`withoutEmptyWorkbooks`, a per-request fact like the Approvals badge).
  { href: ROUTES.teacherWorkbooks, labelKey: "workbooks", icon: "workbooks", permission: "workbook.own.view" },
  // Z7 (D-Z07): the teacher's codes products — counts and money, never a code.
  { href: ROUTES.teacherCodes, labelKey: "codes", icon: "codes", permission: "workbook.own.view" },
  // W7a (D-W36): a premium teacher's assistants and invites. No permission: the
  // page itself explains premium to a teacher without it, and every action is
  // gated on premium on the server (lib/db/assistants.ts).
  { href: ROUTES.teacherAssistants, labelKey: "assistants", icon: "assistants" },
  // W8a (D-W38): the premium teacher's PERSONAL workspaces. No permission, like
  // Assistants: the page explains premium, and ownership + premium are checked
  // on the server for every read and write (lib/db/workspaces.ts).
  { href: ROUTES.teacherWorkspaces, labelKey: "workspaces", icon: "workspaces" },
  // U9: the teacher's own photo per branch, and their classes' covers. Owning the row is the authority.
  { href: ROUTES.teacherProfile, labelKey: "profile", icon: "profile" },
];

// Y17 (D-Y17 item 1): "My classes" right after Schedule, before Discover.
const STUDENT_NAV: NavDef[] = [
  { href: ROUTES.studentSchedule, labelKey: "schedule", icon: "schedule" },
  { href: ROUTES.studentClasses, labelKey: "myClasses", icon: "classes" },
  { href: ROUTES.studentCalendar, labelKey: "calendar", icon: "calendar" },
  { href: ROUTES.studentAssessments, labelKey: "assessments", icon: "assessments" },
  // AA12 (T51, D-AA12-12): the last sessions, exams and homework, against the ones before.
  { href: ROUTES.studentPerformance, labelKey: "performance", icon: "analytics" },
  { href: ROUTES.studentDiscover, labelKey: "discover", icon: "discover" },
  { href: ROUTES.studentReservations, labelKey: "reservations", icon: "sessions" },
];

// The parent portal is a read-only mirror of the student schedule (M16, spec
// §4.5) and, since U7, its calendar — per selected child. No permission gate:
// a parent's `can()` is unconditionally false (lib/auth/permissions.ts), so
// there is nothing this nav needs to hide.
// Y17 (D-Y17 item 4): + My classes for the selected child, read-only.
const PARENT_NAV: NavDef[] = [
  { href: ROUTES.parentHome, labelKey: "schedule", icon: "schedule" },
  { href: ROUTES.parentClasses, labelKey: "myClasses", icon: "classes" },
  { href: ROUTES.parentCalendar, labelKey: "calendar", icon: "calendar" },
  // AA12 (T50, T51 — re-decides D-W11 for parents): the child's homework and exams, read-only, and Performance.
  { href: ROUTES.parentAssessments, labelKey: "assessments", icon: "assessments" },
  { href: ROUTES.parentPerformance, labelKey: "performance", icon: "analytics" },
];

const ADMIN_NAV: NavDef[] = [
  { href: ROUTES.adminCenters, labelKey: "centers", icon: "centers" },
  { href: ROUTES.adminPlatform, labelKey: "platform", icon: "platform" },
  { href: ROUTES.adminCatalog, labelKey: "catalog", icon: "catalog" },
  // W6 (D-W35): "Teachers" — premium for an account, by exact email.
  { href: ROUTES.adminTeachers, labelKey: "premium", icon: "teachers" },
  // Y19 (D-Y19): every account, every Owner, and the self-service watch.
  { href: ROUTES.adminUsers, labelKey: "users", icon: "users" },
  { href: ROUTES.adminOwners, labelKey: "owners", icon: "owners" },
  { href: ROUTES.adminWatch, labelKey: "watch", icon: "watch" },
  // Y20 (D-Y20): every platform.* row and every support-mode row.
  { href: ROUTES.adminAudit, labelKey: "audit", icon: "audit" },
  // Y21 (D-Y21): KayEdu's billing — plans, payments, who is due or overdue.
  { href: ROUTES.adminBilling, labelKey: "billing", icon: "billing" },
  // Y22 (D-Y22): KayEdu's announcements, delivered in each person's bell.
  { href: ROUTES.adminAnnouncements, labelKey: "announcements", icon: "announcements" },
  // Z11 (D-Z11): every rate limit and cap, changed here instead of in code.
  { href: ROUTES.adminLimits, labelKey: "limits", icon: "limits" },
];

/**
 * Y13 (D-Y13 item 6): drops the teacher's Workbooks item when they have no
 * workbook at any branch in view — a per-request fact applied by the shell,
 * like the Approvals badge, never part of what a role may see. Z7 (D-Z07):
 * Codes goes with it — both read the same ledger, so either shows when the
 * teacher has any product of it (a workbook or a codes product).
 */
export function withoutEmptyWorkbooks(nav: ShellNavItem[], hasWorkbooks: boolean): ShellNavItem[] {
  return hasWorkbooks
    ? nav
    : nav.filter((item) => item.href !== ROUTES.teacherWorkbooks && item.href !== ROUTES.teacherCodes);
}

/**
 * Puts a pending count on the nav item at `href` (F7). A zero or absent count
 * leaves the item untouched, so a role that cannot act — or has nothing
 * waiting — gets exactly the nav it had.
 */
export function withPendingCount(
  nav: ShellNavItem[],
  href: string,
  count: number | null | undefined,
): ShellNavItem[] {
  if (!count || count < 1) return nav;
  return nav.map((item) => (item.href === href ? { ...item, pendingCount: count } : item));
}

function visible(
  items: NavDef[],
  role: TenantRole,
  grants?: PermissionGrants,
): ShellNavItem[] {
  return items
    .filter((item) => !item.permission || can(role, item.permission, grants))
    .map((item) => ({
      href: item.href,
      labelKey: item.labelKey,
      icon: item.icon,
      group: item.group,
    }));
}

/**
 * The minimal shell of a teacher with no branch but a PERSONAL workspace (W8a,
 * D-W38 item 11): Workspaces first (their landing), then — W9 (D-W42 item 7) —
 * the Calendar and Exams & homework their workspaces feed, Earnings (W8d),
 * Assistants (W8d) and the centre directory. No permission on any item: a
 * workspace has no matrix, and each page checks ownership on the server.
 */
export const TEACHER_WORKSPACE_ONLY_NAV: ShellNavItem[] = [
  { href: ROUTES.teacherWorkspaces, labelKey: "workspaces", icon: "workspaces" },
  { href: ROUTES.teacherCalendar, labelKey: "calendar", icon: "calendar" },
  { href: ROUTES.teacherAssessments, labelKey: "assessments", icon: "assessments" },
  { href: ROUTES.teacherEarnings, labelKey: "earnings", icon: "earnings" },
  { href: ROUTES.teacherAssistants, labelKey: "assistants", icon: "assistants" },
  { href: ROUTES.teacherCenters, labelKey: "centers", icon: "centers" },
];

/**
 * The teacher nav under All branches (U7): an item shows when **any** branch
 * in view would show it — each branch's own grants, never a merged grant set —
 * in `TEACHER_NAV`'s order. A page reached this way still gates on the
 * branches that grant it (`firstGranting`), and each row on its own branch.
 */
export function teacherNavAcross(
  grantsByBranch: { role: TenantRole; grants?: PermissionGrants }[],
  options: { ownsWorkspace?: boolean } = {},
): ShellNavItem[] {
  const shown = new Set(
    grantsByBranch.flatMap(({ role, grants }) => visible(TEACHER_NAV, role, grants).map((item) => item.href)),
  );
  // W9 (D-W42 item 7): a workspace owner's exams and homework live there too,
  // whatever the branches' `assessment.manage.own` cells say.
  if (options.ownsWorkspace) shown.add(ROUTES.teacherAssessments);
  return TEACHER_NAV.filter((item) => shown.has(item.href)).map((item) => ({
    href: item.href,
    labelKey: item.labelKey,
    icon: item.icon,
    group: item.group,
  }));
}

export function navForExperience(
  experience: ShellExperience,
  role: TenantRole,
  grants?: PermissionGrants,
): ShellNavItem[] {
  switch (experience) {
    case "center":
      return visible(CENTER_NAV, role, grants);
    case "teacher":
      return visible(TEACHER_NAV, role, grants);
    case "student":
      return visible(STUDENT_NAV, role, grants);
    case "parent":
      return visible(PARENT_NAV, role, grants);
    case "admin":
      return visible(ADMIN_NAV, role, grants);
  }
}
