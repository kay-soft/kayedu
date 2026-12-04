import { ScrollText, SearchX } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AuditFilters } from "@/app/[locale]/(admin)/admin/audit/audit-filters";
import { Pagination } from "@/components/center/pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader } from "@/components/shared/list-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { prisma } from "@/lib/db/client";
import {
  PLATFORM_AUDIT_PAGE_SIZE,
  listPlatformAudit,
  platformAuditFilterOptions,
  type PlatformAuditFilters,
} from "@/lib/db/support-sessions";
import { formatDateTime, formatNumber } from "@/lib/format";
import { fullName } from "@/lib/identity";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE, dateKey, todayInTimezone } from "@/lib/scheduling";
import { platformAuditParamsSchema } from "@/lib/validation/admin";
import { parsePageParam } from "@/lib/validation/people";

type RawParams = Record<string, string | string[] | undefined>;

/**
 * KayEdu's audit list (Y20, D-Y20) — the body of `/admin/audit` (every
 * `platform.*` row and every support-mode row) and
 * `/admin/centers/[id]/audit` (everything at that branch, support rows
 * marked). Newest first, 50 a page, filters admin · branch · action · date.
 * A support row names its session and the reason typed when it was opened
 * (the reason lives on the session, never in the row — D-20). The page has
 * already run `requirePlatformAdmin()`; `listPlatformAudit` checks again.
 */
export async function AuditView({
  adminUserId,
  scope,
  rawParams,
  basePath,
}: {
  adminUserId: string;
  scope: "platform" | { centerId: string };
  rawParams: RawParams;
  basePath: string;
}) {
  const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const params = platformAuditParamsSchema.parse({
    admin: single(rawParams.admin) || undefined,
    branch: single(rawParams.branch) || undefined,
    action: single(rawParams.action) || undefined,
    from: single(rawParams.from) || undefined,
    to: single(rawParams.to) || undefined,
  });
  const page = parsePageParam(single(rawParams.page));
  const platformScope = scope === "platform";
  const filters: PlatformAuditFilters = {
    actorUserId: params.admin ?? null,
    centerId: platformScope ? (params.branch ?? null) : null,
    action: params.action ?? null,
    from: params.from ?? null,
    to: params.to ?? null,
  };

  const locale = await getLocale();
  const t = await getTranslations("AdminSupport.audit");
  const now = new Date();
  const [result, options] = await Promise.all([
    listPlatformAudit(prisma, { actorUserId: adminUserId, scope, filters, page }),
    platformAuditFilterOptions(prisma, { actorUserId: adminUserId, withBranches: platformScope }),
  ]);
  const rows = result.ok ? result.rows : [];
  const total = result.ok ? result.total : 0;

  const listHref = (state: { filters: boolean; page?: number }) => {
    const query = new URLSearchParams();
    if (state.filters) {
      if (filters.actorUserId) query.set("admin", filters.actorUserId);
      if (filters.centerId) query.set("branch", filters.centerId);
      if (filters.action) query.set("action", filters.action);
      if (filters.from) query.set("from", filters.from);
      if (filters.to) query.set("to", filters.to);
    }
    if (state.page && state.page > 1) query.set("page", String(state.page));
    const qs = query.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  const filtered = Boolean(filters.actorUserId || filters.centerId || filters.action || filters.from || filters.to);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <AuditFilters
          admin={filters.actorUserId ?? ""}
          branch={filters.centerId ?? ""}
          action={filters.action ?? ""}
          from={filters.from ?? ""}
          to={filters.to ?? ""}
          admins={options.admins.map((admin) => ({ id: admin.id, label: fullName(admin) }))}
          branches={platformScope ? options.branches.map((branch) => ({ id: branch.id, label: branch.name })) : undefined}
          todayIso={dateKey(todayInTimezone(DEFAULT_TIMEZONE, now))}
          resetHref={listHref({ filters: false })}
        />

        <ResultsRegion className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">{t("count", { count: total, formatted: formatNumber(total, locale) })}</p>
          {rows.length === 0 ? (
            filtered ? (
              <EmptyState
                icon={<SearchX />}
                tone="warning"
                title={t("noMatches")}
                description={t("noMatchesHint")}
                action={
                  <LinkButton href={basePath} size="touch" soft>
                    {t("clear")}
                  </LinkButton>
                }
              />
            ) : (
              <EmptyState icon={<ScrollText />} title={t("empty")} />
            )
          ) : (
            <ul className="flex flex-col gap-3 md:gap-0">
              <ListHeader>
                <span className="w-40 shrink-0">{t("columns.when")}</span>
                <span className="min-w-0 flex-[1.4]">{t("columns.action")}</span>
                {platformScope ? <span className="min-w-0 flex-1">{t("columns.branch")}</span> : null}
                <span className="min-w-0 flex-1">{t("columns.who")}</span>
                <span className="min-w-0 flex-1">{t("columns.record")}</span>
              </ListHeader>
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-col gap-2 rounded-xl border border-border p-3 md:flex-row md:flex-wrap md:items-start md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
                >
                  <span className="text-xs text-text-muted tabular-nums md:w-40 md:shrink-0 md:text-sm">
                    {formatDateTime(row.createdAt, locale, DEFAULT_TIMEZONE)}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-2 md:flex-[1.4]">
                    <span className="min-w-0 break-all text-sm font-medium text-text-primary" dir="ltr">
                      {row.action}
                    </span>
                    {row.actorKind === "PLATFORM_SUPPORT" ? <Badge variant="danger">{t("supportBadge")}</Badge> : null}
                  </span>
                  {platformScope ? (
                    <span className="min-w-0 text-sm text-text-secondary md:flex-1">
                      <span className="block text-xs text-text-muted md:sr-only">{t("columns.branch")}</span>
                      {row.center ? (
                        <Link
                          href={ROUTES.adminCenterAudit(row.center.id)}
                          className="rounded-sm text-brand focus-ring hover:underline"
                        >
                          {row.center.name}
                        </Link>
                      ) : (
                        t("noBranch")
                      )}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate text-sm text-text-secondary md:flex-1">
                    <span className="block text-xs text-text-muted md:sr-only">{t("columns.who")}</span>
                    {row.actor ? fullName(row.actor) : t("system")}
                  </span>
                  <span className="min-w-0 text-sm text-text-secondary md:flex-1">
                    <span className="block text-xs text-text-muted md:sr-only">{t("columns.record")}</span>
                    <span dir="ltr">{`${row.entityType} · ${row.entityId.slice(0, 8)}`}</span>
                  </span>
                  {row.support ? (
                    <p className="w-full rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-danger-fg md:ms-44">
                      {t("supportSession", {
                        start: formatDateTime(row.support.startedAt, locale, DEFAULT_TIMEZONE),
                        reason: row.support.reason,
                      })}
                    </p>
                  ) : null}
                  {row.before !== null || row.after !== null ? (
                    <details className="w-full text-sm md:ms-44">
                      <summary className="flex min-h-11 cursor-pointer items-center rounded-sm text-text-secondary focus-ring md:min-h-0">
                        {t("details")}
                      </summary>
                      <pre dir="ltr" className="mt-1 overflow-x-auto rounded-lg bg-surface-subtle p-2 text-xs text-text-secondary">
                        {JSON.stringify({ before: row.before, after: row.after }, null, 2)}
                      </pre>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <Pagination
            page={page}
            pageSize={PLATFORM_AUDIT_PAGE_SIZE}
            total={total}
            buildHref={(target) => listHref({ filters: true, page: target })}
          />
        </ResultsRegion>
      </CardContent>
    </Card>
  );
}
