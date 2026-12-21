import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Eye } from "lucide-react";

import { exitWorkspaceViewAction } from "@/app/[locale]/(admin)/admin/workspaces/actions";
import { WorkspaceViewOpenButton } from "@/components/admin/workspace-view-open";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { SubmitButton } from "@/components/shared/submit-button";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { Badge } from "@/components/ui/badge";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { adminWorkspaceHeader, workspaceViewData } from "@/lib/db/admin-workspaces";
import { prisma } from "@/lib/db/client";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { classDisplayName, sessionDisplayName } from "@/lib/session-label";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminWorkspaces.view");
  return { title: t("metaTitle") };
}

/**
 * `/admin/workspaces/[id]` (AA10, T37, D-AA10-10 … D-AA10-13; docs/04
 * §11.64) — KayEdu's **read-only** look at one teacher's workspace. Only
 * while this admin holds a live view session for it (opened with a reason
 * from the teacher's Teachers card or user page): otherwise the page offers
 * Open. Nothing on it writes — no form but Exit — and every read is
 * `lib/db/admin-workspaces.ts`'s, scoped by the workspace's centre. The
 * teacher is not told and sees nothing of it; the opening is on
 * `/admin/audit` only (`platform.workspace.view`, a PLATFORM_SUPPORT row).
 */
export default async function AdminWorkspaceViewPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const locale = await getLocale();
  const t = await getTranslations("AdminWorkspaces.view");
  const tStatus = await getTranslations("Sessions.status");
  const tAssessments = await getTranslations("TeacherAssessments");

  const data = await workspaceViewData(prisma, { actorUserId: admin.id, workspaceId: id });
  if (!data.ok) {
    const header = await adminWorkspaceHeader(prisma, { actorUserId: admin.id, workspaceId: id });
    if (!header) notFound();
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={header.name} description={t("closedDescription")} back={{ href: ROUTES.adminUser(header.teacherUserId), label: t("back") }} />
        <PageSection title={t("closedTitle")} description={t("closedHint")}>
          <WorkspaceViewOpenButton workspaceId={header.id} workspaceName={header.name} />
        </PageSection>
      </div>
    );
  }

  const { workspace, session, classes, sessions, students, assessments, workbooks, money } = data;
  const zone = workspace.timeZone;
  const owner = workspace.owner;
  const count = (value: number) => formatNumber(value, locale);

  const rowList = (items: { key: string; primary: React.ReactNode; secondary?: React.ReactNode; end?: React.ReactNode }[], empty: string) =>
    items.length === 0 ? (
      <p className="text-sm text-text-muted">{empty}</p>
    ) : (
      <ul className="flex flex-col divide-y divide-border">
        {items.map((item) => (
          <li key={item.key} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="min-w-0 break-words text-sm font-medium text-text-primary">{item.primary}</span>
              {item.secondary ? <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">{item.secondary}</span> : null}
            </div>
            {item.end ? <span className="flex shrink-0 flex-wrap items-center gap-2">{item.end}</span> : null}
          </li>
        ))}
      </ul>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={workspace.name}
        description={owner ? t("description", { teacher: displayName(owner, locale) }) : t("descriptionNoTeacher")}
        back={owner ? { href: ROUTES.adminUser(owner.id), label: t("back") } : { href: ROUTES.adminTeachers, label: t("back") }}
      />

      {/* What this page is: KayEdu's, read-only, ending on its own. */}
      <div role="status" className="flex flex-col gap-3 rounded-xl border border-info/30 bg-info-bg p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3 text-sm text-info-fg">
          <Eye className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">{t("banner", { time: formatDateTime(session.endsAt, locale, zone) })}</p>
            <p className="text-text-secondary">{t("bannerHint")}</p>
          </div>
        </div>
        <form action={exitWorkspaceViewAction}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="teacherId" value={owner?.id ?? ""} />
          <SubmitButton variant="outline" className="h-11 w-full sm:w-auto md:h-10">
            {t("exit")}
          </SubmitButton>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
        <WorkspaceDot color={workspace.color} />
        {workspace.archivedAt ? <Badge variant="neutral">{t("archived")}</Badge> : <Badge variant="success">{t("active")}</Badge>}
        <span>{t("created", { date: formatDate(workspace.createdAt, locale) })}</span>
      </div>

      <PageSection title={t("money.title")} description={t("money.hint")}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label={t("money.thisMonth")} value={formatMoney(money.thisMonth.collected, locale)} zero={money.thisMonth.collected === 0} />
          <StatCard label={t("money.allTime")} value={formatMoney(money.allTime.collected, locale)} zero={money.allTime.collected === 0} />
          <StatCard label={t("money.payments")} value={count(money.allTime.paymentCount)} zero={money.allTime.paymentCount === 0} />
          <StatCard label={t("money.workbooks")} value={formatMoney(money.workbookSales, locale)} zero={money.workbookSales === 0} />
        </div>
      </PageSection>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <PageSection title={t("classes.title", { count: classes.length })}>
          {rowList(
            classes.map((row) => ({
              key: row.id,
              primary: classDisplayName(locale, row),
              secondary: (
                <>
                  <span>{t("period", { start: formatDate(row.startDate, locale), end: formatDate(row.endDate, locale) })}</span>
                  <span>{formatMoney(row.price, locale)}</span>
                  <span>{t("classes.enrolled", { count: row._count.enrollments, formatted: count(row._count.enrollments) })}</span>
                </>
              ),
              end: row.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>,
            })),
            t("classes.empty"),
          )}
        </PageSection>

        <PageSection title={t("sessions.title")} description={t("sessions.hint")}>
          {rowList(
            sessions.map((row) => ({
              key: row.id,
              primary: sessionDisplayName(locale, row),
              secondary: (
                <>
                  <span>{formatDate(row.date, locale)}</span>
                  <span className="tabular-nums">{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                  <span>{t("sessions.attendees", { count: row._count.attendees, formatted: count(row._count.attendees) })}</span>
                </>
              ),
              end: <Badge variant="neutral">{row.closedAt ? t("sessions.closed") : tStatus(row.status)}</Badge>,
            })),
            t("sessions.empty"),
          )}
        </PageSection>

        <PageSection title={t("students.title", { count: students.length })} description={t("students.hint")}>
          {rowList(
            students.map((row) => ({
              key: row.id,
              primary: displayName(row, locale),
              secondary: <Ltr>{row.studentCode}</Ltr>,
              end: (
                <>
                  <Badge variant={row.linked ? "success" : "neutral"}>{row.linked ? t("students.linked") : t("students.notLinked")}</Badge>
                  {row.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
                </>
              ),
            })),
            t("students.empty"),
          )}
        </PageSection>

        <PageSection title={t("assessments.title", { count: assessments.length })} description={t("assessments.hint")}>
          {rowList(
            assessments.map((row) => ({
              key: row.id,
              primary: <span dir="auto">{row.title}</span>,
              secondary: (
                <>
                  <span>{tAssessments(`type.${row.type}`)}</span>
                  {row.classGroup ? <span>{classDisplayName(locale, row.classGroup)}</span> : null}
                  <span>{t("assessments.counts", { questions: row._count.questions, attempts: row._count.attempts })}</span>
                </>
              ),
              end: <Badge variant="neutral">{tAssessments(`status.${row.status}`)}</Badge>,
            })),
            t("assessments.empty"),
          )}
        </PageSection>

        <PageSection title={t("workbooks.title", { count: workbooks.length })}>
          {rowList(
            workbooks.map((row) => ({
              key: row.id,
              primary: <span dir="auto">{row.title}</span>,
              secondary: (
                <>
                  <span>{t(`workbooks.kind.${row.kind}`)}</span>
                  <span>{formatMoney(row.price, locale)}</span>
                  <span>{t("workbooks.sold", { copies: row.sold.copies, amount: formatMoney(row.sold.amount, locale) })}</span>
                </>
              ),
              end: row.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>,
            })),
            t("workbooks.empty"),
          )}
        </PageSection>
      </div>
    </div>
  );
}
