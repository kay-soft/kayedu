import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Building2, GraduationCap, ScrollText, ShieldCheck, Users } from "lucide-react";

import {
  BranchDeleteDialog,
  BranchEditForm,
  BranchPauseCard,
} from "@/app/[locale]/(admin)/admin/centers/branch-tools";
import { BranchSettingsForm } from "@/app/[locale]/(admin)/admin/centers/branch-settings-form";
import { BranchStateCard } from "@/app/[locale]/(admin)/admin/centers/branch-state-card";
import { LIFECYCLE_BADGE_VARIANT } from "@/app/[locale]/(admin)/admin/centers/lifecycle-badge";
import { VisibilityWindowForm } from "@/app/[locale]/(admin)/admin/centers/visibility-window-form";
import { SupportOpenButton } from "@/app/[locale]/(admin)/admin/centers/support-open-dialog";
import { exitSupportAction } from "@/app/[locale]/(admin)/admin/centers/support-actions";
import { PageHeader } from "@/components/shared/page-header";
import { SectionHeader } from "@/components/shared/section-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getLiveSupport, requirePlatformAdmin } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { isAccessibleCenter } from "@/lib/db/platform";
import { branchDeleteBlocker } from "@/lib/db/branch-admin";
import { liveBranchPause } from "@/lib/db/branch-pauses";
import { prisma } from "@/lib/db/client";
import { DEFAULT_CENTER_VISIBILITY_DAYS, DEFAULT_TEACHER_VISIBILITY_DAYS } from "@/lib/db/visibility";
import {
  currentSuspension,
  platformCenterDetailStats,
  recordSupportAccess,
  validNextLifecycleStates,
  platformCenterById,
  platformCenterAuditTrail,
  centerSettingsFor,
} from "@/lib/db/platform";
import { describeAuditRows } from "@/lib/db/audit-names";
import { formatClockTime, formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { SUPPORT_SESSION_MINUTES } from "@/lib/support-mode";
import { Button } from "@/components/ui/button";
import { AuditLines, AuditSentence } from "@/components/shared/audit-line";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";

/**
 * A center's support view (spec §4.4 "controlled privileged support access").
 * Read-only except for two tenant-management controls — the lifecycle
 * transition and the data-visibility-window override (M19) — which stay
 * separate from the recent-activity read below, since acting on the tenant
 * itself is not "browsing tenant data". Every visit writes an `AuditLog` row
 * before anything is shown — the audit trail the spec asks for, not a full
 * masquerade/impersonation system (docs/03-build-order.md M9).
 */
export default async function AdminCenterDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;

  const center = await platformCenterById(prisma, id);
  if (!center) notFound();

  await recordSupportAccess(prisma, { centerId: center.id, actorUserId: admin.id });

  const locale = await getLocale();
  const t = await getTranslations("AdminCenters");

  const now = new Date();
  const deleted = center.deletedAt !== null;
  const [stats, recentAudit, settings, livePause, deleteBlocker, liveSupport, suspension] = await Promise.all([
    platformCenterDetailStats(prisma, center.id),
    platformCenterAuditTrail(prisma, center.id),
    centerSettingsFor(prisma, center.id),
    deleted ? null : liveBranchPause(prisma, center.id, now),
    deleted ? null : branchDeleteBlocker(prisma, center, now),
    getLiveSupport(),
    currentSuspension(prisma, center),
  ]);
  const tSupport = await getTranslations("AdminSupport");
  // Y20 (D-Y20): support mode opens an accessible branch only.
  const supportable = isAccessibleCenter(center);
  const supportHere = liveSupport?.centerId === center.id ? liveSupport : null;
  // The branch's own day (not the admin's, not UTC's): the pause form's date floor and "current".
  const timeZone = centreTimeZone(settings);
  const today = todayInTimezone(timeZone, now);
  const todayKey = dateKey(today);
  const tBranches = await getTranslations("AdminBranches");
  const sentences = await describeAuditRows(prisma, recentAudit, { centerId: null, locale, timeZone, can: () => true }, await getTranslations());

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={branchName(center, locale)}
        description={t("detail.subtitle", { slug: center.slug })}
        action={
          <Badge variant={LIFECYCLE_BADGE_VARIANT[center.lifecycleState]}>
            {t(`lifecycle.${center.lifecycleState}`)}
          </Badge>
        }
        back={{ href: ROUTES.adminOrganization(center.organizationId), label: tBranches("backToOrganization") }}
      />

      {deleted ? (
        // U5: a deleted branch is read-only here; it is restored from its organization's page.
        <div className="flex flex-col gap-3">
          <FormMessage tone="warning">
            {tBranches("deletedNotice", {
              date: formatDate(center.deletedAt!, locale),
              until: formatDate(center.restorableUntil ?? center.deletedAt!, locale),
            })}
          </FormMessage>
          <LinkButton href={ROUTES.adminOrganization(center.organizationId)} variant="outline">
            {tBranches("restore.goToOrganization")}
          </LinkButton>
        </div>
      ) : null}

      {deleted ? null : (
        <Card>
          <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-base font-semibold text-text-primary">{tSupport("section.title")}</h2>
              <p className="text-sm text-text-secondary">
                {supportHere
                  ? tSupport("section.liveHere", {
                      time: formatClockTime(supportHere.endsAt, locale, centreTimeZone(settings)),
                    })
                  : supportable
                    ? tSupport("section.description", { minutes: SUPPORT_SESSION_MINUTES })
                    : tSupport("section.unavailable")}
              </p>
            </div>
            {supportHere ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <LinkButton href={ROUTES.centerDashboard} variant="default" className="w-full sm:w-auto">
                  {tSupport("section.continue")}
                </LinkButton>
                <form action={exitSupportAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <Button type="submit" variant="outline" className="h-11 w-full sm:w-auto md:h-10">
                    {tSupport("exit")}
                  </Button>
                </form>
              </div>
            ) : supportable ? (
              <SupportOpenButton centerId={center.id} branchName={branchName(center, locale)} />
            ) : null}
          </CardContent>
        </Card>
      )}

      <StatGrid count={4}>
        <StatCard
          label={t("detail.stats.staff")}
          value={formatNumber(stats.staff, locale)}
          icon={<ShieldCheck className="size-4" />}
        />
        <StatCard
          label={t("detail.stats.teachers")}
          value={formatNumber(stats.teachers, locale)}
          icon={<GraduationCap className="size-4" />}
        />
        <StatCard
          label={t("detail.stats.students")}
          value={formatNumber(stats.students, locale)}
          icon={<Users className="size-4" />}
        />
        <StatCard
          label={t("detail.stats.sessions")}
          value={formatNumber(stats.sessions, locale)}
          icon={<Building2 className="size-4" />}
        />
      </StatGrid>

      {deleted ? null : (
        <>
          {/* Y23 (D-Y23): six short forms are a grid of cards, two across from xl,
              not one stack of full-width rows with the right half blank. */}
          <div className="dense xl:columns-2 xl:gap-6">
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              <SectionHeader title={tBranches("edit.title")} description={tBranches("edit.description")} />
              <Card>
                <CardContent>
                  <BranchEditForm
                    centerId={center.id}
                    name={center.name /* raw: the stored value is what is edited */}
                    nameEn={center.nameEn}
                    themeColor={center.themeColor}
                  />
                </CardContent>
              </Card>
            </section>
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              <SectionHeader title={tBranches("pause.title")} description={tBranches("pause.description")} />
              <Card>
                <CardContent>
                  <BranchPauseCard
                    centerId={center.id}
                    todayKey={todayKey}
                    pause={
                      livePause
                        ? {
                            id: livePause.id,
                            startDate: livePause.startDate,
                            endDate: livePause.endDate,
                            current: livePause.startDate <= today,
                          }
                        : null
                    }
                  />
                </CardContent>
              </Card>
            </section>
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              <SectionHeader
                title={t("detail.lifecycleTitle")}
                description={t("detail.lifecycleDescription")}
              />
              <Card>
                <CardContent>
                  <BranchStateCard
                    centerId={center.id}
                    branchName={branchName(center, locale)}
                    state={center.lifecycleState}
                    validNext={validNextLifecycleStates(center.lifecycleState)}
                    suspended={
                      suspension
                        ? {
                            when: t(suspension.fromBilling ? "state.suspendedByBilling" : "state.suspendedBy", {
                              date: formatDate(suspension.at, locale),
                              name: suspension.actor ? displayName(suspension.actor, locale) : t("detail.unknownActor"),
                            }),
                            reason: suspension.reason,
                          }
                        : null
                    }
                  />
                </CardContent>
              </Card>
            </section>
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              <SectionHeader
                title={t("detail.visibilityTitle")}
                description={t("detail.visibilityDescription")}
              />
              <Card>
                <CardContent>
                  <VisibilityWindowForm
                    centerId={center.id}
                    centerDataVisibilityDays={settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS}
                    teacherDataVisibilityDays={settings?.teacherDataVisibilityDays ?? DEFAULT_TEACHER_VISIBILITY_DAYS}
                  />
                </CardContent>
              </Card>
            </section>
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              {/* Y5 (D-Y05): branch settings only a platform admin changes. */}
              <SectionHeader title={t("detail.settingsTitle")} description={t("detail.settingsDescription")} />
              <Card>
                <CardContent>
                  <BranchSettingsForm
                    centerId={center.id}
                    allowTeacherAssistants={settings?.allowTeacherAssistants ?? true}
                  />
                </CardContent>
              </Card>
            </section>
            <section className="mb-6 flex min-w-0 break-inside-avoid flex-col gap-3">
              <SectionHeader title={tBranches("delete.sectionTitle")} description={tBranches("delete.sectionDescription")} />
              <Card>
                <CardContent>
                  <BranchDeleteDialog centerId={center.id} branchName={branchName(center, locale)} blocker={deleteBlocker} />
                </CardContent>
              </Card>
            </section>
          </div>
        </>
      )}

      <SectionHeader
        title={t("detail.auditTitle")}
        description={t("detail.auditDescription")}
        action={
          <LinkButton href={ROUTES.adminCenterAudit(center.id)} variant="outline" className="w-full sm:w-auto">
            {tSupport("audit.viewAll")}
          </LinkButton>
        }
      />
      <Card>
        <CardContent>
          {recentAudit.length === 0 ? (
            <EmptyState compact icon={<ScrollText />} title={t("detail.auditEmpty")} description={t("detail.auditEmptyHint")} />
          ) : (
            <ul className="flex flex-col gap-3 md:gap-0">
              {recentAudit.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-1 rounded-xl border border-border p-3 md:flex-row md:items-start md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3 md:last:border-0"
                >
                  <span className="w-44 shrink-0 text-xs text-text-muted">
                    {formatDateTime(entry.createdAt, locale, timeZone)}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                    <p className="min-w-0 break-words text-sm text-text-primary">
                      <AuditSentence
                        description={sentences.get(entry.id)!}
                        who={entry.actor ? displayName(entry.actor, locale) : t("detail.unknownActor")}
                      />
                    </p>
                    {entry.actorKind === "PLATFORM_SUPPORT" ? (
                      <Badge variant="danger" className="shrink-0">
                        {tSupport("audit.supportBadge")}
                      </Badge>
                    ) : null}
                    <AuditLines description={sentences.get(entry.id)!} locale={locale} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
