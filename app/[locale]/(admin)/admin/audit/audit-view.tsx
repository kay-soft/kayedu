import { ScrollText, SearchX } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AuditFilters } from "@/app/[locale]/(admin)/admin/audit/audit-filters";
import { Pagination } from "@/components/center/pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import {
  PLATFORM_AUDIT_PAGE_SIZE,
  listPlatformAudit,
  platformAuditFilterOptions,
  type PlatformAuditFilters,
} from "@/lib/db/support-sessions";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { platformAuditParamsSchema } from "@/lib/validation/admin";
import { auditRangeBounds, firstParam, parseAuditFilterParams } from "@/lib/validation/audit";
import { parsePageParam } from "@/lib/validation/people";
import { displayName } from "@/lib/person-name";

type RawParams = Record<string, string | string[] | undefined>;

/**
 * KayEdu's audit list (Y20, D-Y20) — the body of `/admin/audit` (every
 * `platform.*` row and every support-mode row) and
 * `/admin/centers/[id]/audit` (everything at that branch, support rows
 * marked). Newest first, 50 a page, filters person · branch · category ·
 * action · date-and-time range (Z10, D-Z10 item 1 — the person is any user
 * who acted here; the range is in `timeZone`: Cairo on /admin/audit, the
 * branch's own on its page).
 * A support row names its session and the reason typed when it was opened
 * (the reason lives on the session, never in the row — D-20). The page has
 * already run `requirePlatformAdmin()`; `listPlatformAudit` checks again.
 */
export async function AuditView({
  adminUserId,
  scope,
  rawParams,
  basePath,
  timeZone,
}: {
  adminUserId: string;
  scope: "platform" | { centerId: string };
  rawParams: RawParams;
  basePath: string;
  /** The range filter's and the times' zone (Z10). */
  timeZone: string;
}) {
  const params = platformAuditParamsSchema.parse({
    branch: firstParam(rawParams.branch),
    action: firstParam(rawParams.action),
    category: firstParam(rawParams.category),
  });
  // Z10: `person` (any user); `?admin=` — the Y20 name of the same filter — still reads.
  const shared = parseAuditFilterParams({ ...rawParams, person: firstParam(rawParams.person) ?? firstParam(rawParams.admin) });
  const bounds = auditRangeBounds(shared, timeZone);
  const page = parsePageParam(firstParam(rawParams.page));
  const platformScope = scope === "platform";
  const filters: PlatformAuditFilters = {
    actorUserId: shared.person ?? null,
    centerId: platformScope ? (params.branch ?? null) : null,
    action: params.action ?? null,
    category: params.category ?? null,
    from: bounds.from,
    to: bounds.to,
  };
  const fromTime = shared.from ? (shared.fromTime ?? null) : null;
  const toTime = shared.to ? (shared.toTime ?? null) : null;

  const locale = await getLocale();
  const t = await getTranslations("AdminSupport.audit");
  const now = new Date();
  const [result, options] = await Promise.all([
    listPlatformAudit(prisma, { actorUserId: adminUserId, scope, filters, page }),
    platformAuditFilterOptions(prisma, { actorUserId: adminUserId, withBranches: platformScope, scope }),
  ]);
  const rows = result.ok ? result.rows : [];
  const total = result.ok ? result.total : 0;

  const listHref = (state: { filters: boolean; page?: number }) => {
    const query = new URLSearchParams();
    if (state.filters) {
      if (filters.actorUserId) query.set("person", filters.actorUserId);
      if (filters.centerId) query.set("branch", filters.centerId);
      if (filters.category) query.set("category", filters.category);
      if (filters.action) query.set("action", filters.action);
      if (shared.from) query.set("from", shared.from);
      if (fromTime) query.set("fromTime", fromTime);
      if (shared.to) query.set("to", shared.to);
      if (toTime) query.set("toTime", toTime);
    }
    if (state.page && state.page > 1) query.set("page", String(state.page));
    const qs = query.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  const filtered = Boolean(
    filters.actorUserId || filters.centerId || filters.category || filters.action || filters.from || filters.to,
  );

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <AuditFilters
          person={filters.actorUserId ?? ""}
          branch={filters.centerId ?? ""}
          category={filters.category ?? ""}
          action={filters.action ?? ""}
          from={shared.from ?? ""}
          fromTime={fromTime ?? ""}
          to={shared.to ?? ""}
          toTime={toTime ?? ""}
          people={options.admins.map((person) => ({ id: person.id, label: displayName(person, locale) }))}
          branches={platformScope ? options.branches.map((branch) => ({ id: branch.id, label: branchName(branch, locale) })) : undefined}
          todayIso={dateKey(todayInTimezone(timeZone, now))}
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
            <ListTable>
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
                  className="flex flex-col gap-2 rounded-xl border border-border p-3 tbl:flex-row tbl:flex-wrap tbl:items-start tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3"
                >
                  <span className="text-xs text-text-muted tabular-nums tbl:w-40 tbl:shrink-0 tbl:text-sm">
                    {formatDateTime(row.createdAt, locale, timeZone)}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-2 tbl:flex-[1.4]">
                    <span className="min-w-0 break-all text-sm font-medium text-text-primary" dir="ltr">
                      {row.action}
                    </span>
                    {row.actorKind === "PLATFORM_SUPPORT" ? <Badge variant="danger">{t("supportBadge")}</Badge> : null}
                  </span>
                  {platformScope ? (
                    <span className="min-w-0 text-sm text-text-secondary tbl:flex-1">
                      <span className="block text-xs text-text-muted tbl:sr-only">{t("columns.branch")}</span>
                      {row.center ? (
                        <Link
                          href={ROUTES.adminCenterAudit(row.center.id)}
                          className="rounded-sm text-brand focus-ring hover:underline"
                        >
                          {branchName(row.center, locale)}
                        </Link>
                      ) : (
                        t("noBranch")
                      )}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate text-sm text-text-secondary tbl:flex-1">
                    <span className="block text-xs text-text-muted tbl:sr-only">{t("columns.who")}</span>
                    {row.actor ? displayName(row.actor, locale) : t("system")}
                  </span>
                  <span className="min-w-0 text-sm text-text-secondary tbl:flex-1">
                    <span className="block text-xs text-text-muted tbl:sr-only">{t("columns.record")}</span>
                    <span dir="ltr">{`${row.entityType} · ${row.entityId.slice(0, 8)}`}</span>
                  </span>
                  {row.support ? (
                    <p className="w-full rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-danger-fg tbl:ms-44">
                      {t("supportSession", {
                        start: formatDateTime(row.support.startedAt, locale, timeZone),
                        reason: row.support.reason,
                      })}
                    </p>
                  ) : null}
                  {row.before !== null || row.after !== null ? (
                    <details className="w-full text-sm tbl:ms-44">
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
            </ListTable>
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
