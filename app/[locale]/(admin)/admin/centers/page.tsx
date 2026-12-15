import { getLocale, getTranslations } from "next-intl/server";

import { CreateCenterButtons } from "@/app/[locale]/(admin)/admin/centers/create-center-form";
import { LIFECYCLE_BADGE_VARIANT } from "@/app/[locale]/(admin)/admin/centers/lifecycle-badge";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { SectionHeader } from "@/components/shared/section-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { branchName, orgName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { platformCenterList, platformOrganizationList } from "@/lib/db/platform";
import { CHECKLIST_ITEMS, platformBranchHealth, type BranchHealth } from "@/lib/db/branch-health";
import { formatDateTime, formatDay, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { AlertTriangle, Building2, CheckCircle2, Circle, Network } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE, dayMarker } from "@/lib/scheduling";
import { lastSignInsByAuthId } from "@/lib/supabase/admin-auth";
import { cn } from "@/lib/utils";

/**
 * Center tenant management (spec §4.4, M9): create a new Center + its
 * CenterSettings row in one flow (since AA2 from two dialogs opened by the
 * header's **Create center** and **Create branch**), and list every tenant with basic stats and
 * its lifecycle state (M19). Lifecycle transitions happen on the detail page
 * — a card grid has no room for up to three valid next-state buttons per
 * tile, so this list stays read-only on that front. Platform-scoped by
 * design — no `centerId` filter here is deliberate, not a bug (docs/01 §4
 * "Multi-tenant isolation strategy" is about a tenant reaching another
 * tenant; the platform admin experience spans every tenant on purpose, spec
 * §3).
 */
export default async function AdminCentersPage({ searchParams }: PageProps<"/[locale]/admin/centers">) {
  const admin = await requirePlatformAdmin();
  const { health: healthFilter } = await searchParams;
  const attentionOnly = healthFilter === "attention";

  const locale = await getLocale();
  const t = await getTranslations("AdminCenters");
  const tHealth = await getTranslations("AdminCenters.health");

  const [centers, organizations, healthResult] = await Promise.all([
    platformCenterList(prisma),
    platformOrganizationList(prisma),
    // Y22 (D-Y22): branch health — who needs help. Sign-ins are Supabase's, best effort.
    platformBranchHealth(prisma, { actorUserId: admin.id, signIns: lastSignInsByAuthId }),
  ]);
  const health = healthResult.ok ? healthResult.health : new Map<string, BranchHealth>();
  const needsAttention = centers.filter((center) => (health.get(center.id)?.flags.length ?? 0) > 0).length;
  const shown = attentionOnly ? centers.filter((center) => (health.get(center.id)?.flags.length ?? 0) > 0) : centers;
  const filterLink = (active: boolean) =>
    cn(
      "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-ui-fast focus-ring md:min-h-9",
      active ? "border-brand bg-brand/10 text-brand" : "border-border text-text-secondary hover:bg-surface-hover",
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        action={
          // AA2 (T56): creating is two buttons beside the centers link, each a
          // dialog; the page itself is the list.
          <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:max-w-80 sm:flex-wrap sm:justify-end lg:max-w-none">
            {/* F1: organizations are reached from here, not from the sidebar. */}
            <LinkButton href={ROUTES.adminOrganizations} variant="outline">
              <Network className="size-4" />
              {t("organizationsLink")}
            </LinkButton>
            <CreateCenterButtons
              organizations={organizations.map((organization) => ({
                id: organization.id,
                label: orgName(organization, locale),
                usedBranches: organization.usedBranches,
                maxBranches: organization.maxBranches,
                // U5: what "Copy setup from" may offer — this organization's branches.
                branches: centers
                  .filter((center) => center.organizationId === organization.id)
                  .map((center) => ({ id: center.id, name: branchName(center, locale) })),
              }))}
            />
          </div>
        }
      />

      <SectionHeader title={t("listTitle")} description={tHealth("description", { days: 14 })} />
      <nav aria-label={tHealth("filterLabel")} className="flex flex-wrap gap-2">
        <Link href={ROUTES.adminCenters} className={filterLink(!attentionOnly)} aria-current={!attentionOnly ? "page" : undefined}>
          {tHealth("all", { count: formatNumber(centers.length, locale) })}
        </Link>
        <Link
          href={`${ROUTES.adminCenters}?health=attention`}
          className={filterLink(attentionOnly)}
          aria-current={attentionOnly ? "page" : undefined}
        >
          {tHealth("attention", { count: formatNumber(needsAttention, locale) })}
        </Link>
      </nav>
      {shown.length === 0 ? (
        <EmptyState icon={<Building2 />} tone="info" title={attentionOnly ? tHealth("noneNeedAttention") : t("empty")} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((center) => (
            <Card key={center.id}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BrandAvatar
                    name={branchName(center, locale)}
                    themeColor={center.themeColor}
                    size="sm"
                  />
                  <Link
                    href={ROUTES.adminCenter(center.id)}
                    className="min-w-0 flex-1 truncate hover:underline"
                  >
                    {branchName(center, locale)}
                  </Link>
                  <Badge variant={LIFECYCLE_BADGE_VARIANT[center.lifecycleState]}>
                    {t(`lifecycle.${center.lifecycleState}`)}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-3 text-sm text-text-secondary">
                  <span dir="ltr" className="text-text-muted">
                    /{center.slug}
                  </span>
                </div>
                <div className="flex flex-wrap gap-4 text-sm text-text-secondary">
                  <span>{t("staffCount", { count: formatNumber(center.staffCount, locale) })}</span>
                  <span>{t("teacherCount", { count: formatNumber(center.teacherCount, locale) })}</span>
                  <span>{t("studentCount", { count: formatNumber(center.studentCount, locale) })}</span>
                </div>
                {health.get(center.id) ? (
                  <HealthBlock health={health.get(center.id)!} locale={locale} tHealth={tHealth} />
                ) : null}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <LinkButton
                    href={ROUTES.adminCenter(center.id)}
                    variant="outline"
                    size="sm"
                  >
                    {t("openDetail")}
                  </LinkButton>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * One branch's health (Y22, D-Y22): "Needs attention" with its reasons, four
 * figures, and the onboarding checklist — ticks never colour alone (an icon
 * and the item's name; the count "3 of 5" says it too).
 */
function HealthBlock({
  health,
  locale,
  tHealth,
}: {
  health: BranchHealth;
  locale: string;
  tHealth: Awaited<ReturnType<typeof getTranslations<"AdminCenters.health">>>;
}) {
  const done = CHECKLIST_ITEMS.filter((item) => health.checklist[item]).length;
  const figures = [
    {
      key: "lastSession",
      value: health.lastSessionHeld ? formatDay(dayMarker(health.lastSessionHeld), locale) : tHealth("never"),
    },
    {
      key: "lastSignIn",
      value: !health.signInKnown
        ? tHealth("unknown")
        : health.lastStaffSignIn
          ? formatDateTime(health.lastStaffSignIn, locale, DEFAULT_TIMEZONE)
          : tHealth("never"),
    },
    { key: "activeStudents", value: formatNumber(health.activeStudents, locale) },
    { key: "sessionsThisWeek", value: formatNumber(health.sessionsThisWeek, locale) },
  ] as const;
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      {health.flags.length > 0 ? (
        <div className="flex flex-col gap-1 rounded-lg bg-warning-bg px-3 py-2 text-warning-fg">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            {tHealth("needsAttention")}
          </span>
          <ul className="flex flex-col gap-0.5 ps-6 text-xs">
            {health.flags.map((flag) => (
              <li key={flag} className="list-disc">
                {tHealth(`flags.${flag}`, { days: 14 })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        {figures.map((figure) => (
          <div key={figure.key} className="flex min-w-0 flex-col">
            <dt className="text-xs text-text-muted">{tHealth(`figures.${figure.key}`)}</dt>
            <dd className="truncate text-sm font-medium text-text-primary">{figure.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-secondary">
          {tHealth("checklist.title", { done: formatNumber(done, locale), total: formatNumber(CHECKLIST_ITEMS.length, locale) })}
        </span>
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {CHECKLIST_ITEMS.map((item) => (
            <li
              key={item}
              className={cn("flex items-center gap-1 text-xs", health.checklist[item] ? "text-success-fg" : "text-text-muted")}
            >
              {health.checklist[item] ? <CheckCircle2 className="size-3.5" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}
              <span>
                {tHealth(`checklist.${item}`)}
                <span className="sr-only">{`: ${health.checklist[item] ? tHealth("checklist.done") : tHealth("checklist.open")}`}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
