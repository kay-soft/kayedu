import { getOwnerOrgGroups, getTenantContext, getUserCenterRelations } from "@/lib/auth/tenant";
import { can } from "@/lib/auth/permissions";
import { roleForExperience } from "@/lib/auth/relations";
import { prisma } from "@/lib/db/client";
import { loadPermissionGrants } from "@/lib/db/permissions";
import { centerSettingsFor } from "@/lib/db/platform";
import {
  clampRangeToVisibility,
  teacherVisibilityWindowFloor,
  visibilityWindowFloor,
} from "@/lib/db/visibility";
import { centreTimeZone, type resolveSharedDateFilter } from "@/lib/scheduling";

type TenantContext = Awaited<ReturnType<typeof getTenantContext>>;
type OrgGroup = Awaited<ReturnType<typeof getOwnerOrgGroups>>[number];

/** One branch of a roll-up, read under its own rules. */
export type RollupBranchScope = {
  branch: OrgGroup["branches"][number];
  /** The requested period clamped to this branch's centre window. */
  range: { from: Date; to: Date };
  /** The same period clamped to this branch's teacher window (reads about individual teachers). */
  teacherRange: { from: Date; to: Date };
  timeZone: string;
};

/**
 * "Whole Management" (M11) — the Owner's organization roll-up for Analytics'
 * Discounts page (Z5). The same rule Analytics applies inline (its page keeps
 * its own copy: `check:security` SEC-48 and `check:visibility` read it there;
 * folding both into this helper is a later cleanup — docs/batch-Z-log.md Z5).
 * Null outside a roll-up.
 *
 * SEC-48: every branch in the roll-up is read under **its own** rules — the
 * viewer must hold `analytics.center.view` at that branch, and its rows are
 * clamped to that branch's own data-visibility windows (its own settings,
 * read one branch at a time — never a cross-centre query). The pages then
 * run one scoped query per branch and sum in memory (CLAUDE.md rule 1).
 */
export async function resolveAnalyticsRollup(
  ctx: TenantContext,
  requested: ReturnType<typeof resolveSharedDateFilter>,
  now: Date,
): Promise<{ orgGroup: OrgGroup; branches: RollupBranchScope[] } | null> {
  if (!ctx.rollupOrganizationId) return null;
  const orgGroups = await getOwnerOrgGroups(ctx.user.id);
  const orgGroup = orgGroups.find((group) => group.organizationId === ctx.rollupOrganizationId);
  if (!orgGroup) return null;
  const relations = await getUserCenterRelations(ctx.user.id);
  const branches = (
    await Promise.all(
      orgGroup.branches.map(async (branch): Promise<RollupBranchScope | null> => {
        const relation = relations.find((item) => item.center.id === branch.id);
        const role = relation ? roleForExperience(relation, "center") : null;
        if (!role || role === "STUDENT") return null;
        const grants = await loadPermissionGrants(prisma, branch.id, role);
        if (!can(role, "analytics.center.view", grants)) return null;
        const settings = await centerSettingsFor(prisma, branch.id);
        const scope = { isPlatformAdmin: ctx.isPlatformAdmin, settings };
        const centre = clampRangeToVisibility(requested, visibilityWindowFloor(scope, now));
        const teacher = clampRangeToVisibility(requested, teacherVisibilityWindowFloor(scope, now));
        return {
          branch,
          range: { from: centre.start, to: centre.end },
          teacherRange: { from: teacher.start, to: teacher.end },
          timeZone: centreTimeZone(settings),
        };
      }),
    )
  ).filter((row): row is RollupBranchScope => row !== null);
  return { orgGroup, branches };
}
