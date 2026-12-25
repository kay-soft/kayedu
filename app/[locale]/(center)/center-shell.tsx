import { getLocale, getTranslations } from "next-intl/server";
import { cookies } from "next/headers";

import {
  brandFromContext,
  brandFromRollup,
  shellScope,
  shellUser,
  type ShellFrame,
} from "@/components/shell/from-context";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { navForExperience, withPendingCount } from "@/components/shell/nav";
import { PauseBanner } from "@/components/shell/pause-banner";
import { SupportBanner } from "@/components/shell/support-banner";
import { branchName, orgGroupName } from "@/lib/branch-name";
import { centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { rollupExperienceKey, staffExperienceKey } from "@/lib/auth/experiences";
import { dayHoursText } from "@/lib/branch-hours-text";
import { branchHoursFor } from "@/lib/db/branch-hours";
import { currentBranchPause } from "@/lib/db/branch-pauses";
import { prisma } from "@/lib/db/client";
import { getPendingApprovalCounts } from "@/lib/auth/approval-counts";
import { ROUTES } from "@/lib/routes";
import {
  ctxCan,
  getOwnerOrgGroups,
  getUserCenterRelations,
  requireExperience,
} from "@/lib/auth/tenant";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";
import { unreadNotificationCount } from "@/lib/notifications/reach";

/**
 * The center ERP's shell (F2: shared by `(center)/layout.tsx` and Account
 * settings). Role gate: staff roles only — requireExperience() redirects
 * anyone else to their own home.
 */
export async function centerShell(): Promise<ShellFrame> {
  const ctx = await requireExperience("center");
  const locale = await getLocale();
  // Both reads are `cache()`d and share one underlying query
  // (`lib/auth/tenant.ts`); `getOwnerOrgGroups` returns [] with no extra query
  // for anyone who is not an Owner of a multi-branch organization. They feed
  // the header switcher (docs/04 §11.1) — the same set `/select-center`
  // already offers this user, resolved by the same helpers.
  // F7 — the Approvals badge: only for someone who can act on the queue, and
  // never under "Whole Management", where Approvals is a disabled item with no
  // roll-up meaning. Read fresh on every navigation (no polling, no cross-request
  // cache), and shared with the Approvals page's tabs through `cache()`.
  const showApprovalsBadge = !ctx.rollupOrganizationId && ctxCan(ctx, "approvals.manage");
  // U5: a platform admin's pause covering the branch's today — a read-only
  // banner above every page (never under "Whole Management", which is no branch).
  // AA14 (U2): the branch's hours today, under its name.
  const [relations, orgGroups, defaultCollapsed, approvalCounts, pause, unreadNotifications, experiences, hoursToday, tHours] = await Promise.all([
    getUserCenterRelations(ctx.user.id),
    getOwnerOrgGroups(ctx.user.id),
    cookies().then((store) => store.get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"),
    showApprovalsBadge ? getPendingApprovalCounts(ctx) : null,
    ctx.rollupOrganizationId ? null : currentBranchPause(prisma, ctx.center.id),
    // W1: the bell's count — the person's own notices, every branch they reach.
    unreadNotificationCount(ctx.user.id),
    // W5: the role switcher. What is current comes from the resolved context.
    shellExperiences(
      ctx.user.id,
      ctx.rollupOrganizationId ? rollupExperienceKey(ctx.rollupOrganizationId) : staffExperienceKey(ctx.center.id),
    ),
    ctx.rollupOrganizationId ? null : branchHoursFor(prisma, ctx.center.id, todayInTimezone(centreTimeZone(ctx.settings))),
    getTranslations("BranchHours"),
  ]);

  // "Whole Management": the shell names the organization, never the
  // representative branch every operational query still scopes on (docs/04
  // §11.1). `getOwnerOrgGroups` already vouched for the match in the context.
  const rollupGroup = ctx.rollupOrganizationId
    ? orgGroups.find((group) => group.organizationId === ctx.rollupOrganizationId)
    : undefined;

  const nav = withPendingCount(
    navForExperience("center", ctx.role, ctx.grants),
    ROUTES.centerApprovals,
    approvalCounts?.total,
  );

  return {
    props: {
      experience: "center",
      nav,
      brand: rollupGroup
        ? brandFromRollup(ctx, orgGroupName(rollupGroup, locale))
        : { ...brandFromContext(ctx, locale), note: hoursToday ? dayHoursText(hoursToday, tHours, locale) : undefined },
      // T6: Analytics is the only page with a roll-up meaning; every other
      // item is branch-scoped and stays visible but disabled, with a reason.
      disabledHrefs: rollupGroup
        ? nav.filter((item) => item.href !== ROUTES.centerAnalytics).map((item) => item.href)
        : undefined,
      user: shellUser(ctx.user, ctx.role, await getLocale()),
      scope: shellScope(relations, orgGroups, ctx.rollupOrganizationId ?? ctx.center.id, locale),
      experiences,
      defaultCollapsed,
      unreadNotifications,
      // Y20 (D-Y20): KayEdu in support mode — the red strip with Exit.
      banner: ctx.support ? (
        <SupportBanner branch={branchName(ctx.center, locale)} endsAt={ctx.support.endsAt} timeZone={centreTimeZone(ctx.settings)} />
      ) : undefined,
    },
    lead: pause ? <PauseBanner until={pause.endDate} /> : null,
  };
}
