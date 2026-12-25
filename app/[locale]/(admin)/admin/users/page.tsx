import type { Metadata } from "next";
import { SearchX, UsersRound } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { searchUsersTypeAheadAction } from "@/app/[locale]/(admin)/admin/users/actions";
import { UserFilters } from "@/app/[locale]/(admin)/admin/users/user-filters";
import { UserKindBadges } from "@/app/[locale]/(admin)/admin/users/user-kind-badges";
import { Pagination } from "@/components/center/pagination";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PremiumStatusBadge } from "@/components/shared/premium-status-badge";
import { ResultsRegion } from "@/components/shared/results-region";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { premiumStatus, premiumToday } from "@/lib/auth/premium";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { ADMIN_USERS_PAGE_SIZE, listAdminUsers, type AdminUserFilters } from "@/lib/db/admin-users";
import { prisma } from "@/lib/db/client";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { adminUserListParamsSchema } from "@/lib/validation/admin";
import { parsePageParam } from "@/lib/validation/people";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminUsers");
  return { title: t("title") };
}

/**
 * Users (Y19, D-Y19 — re-decides D-W35's lookup-only rule): every account,
 * newest first, 50 a page, searchable by name, email or phone in any format
 * and filterable by kind, banned, premium and created date. Platform admin
 * only (the layout's gate, this page's, and every `lib/db/admin-users.ts`
 * function again).
 */
export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const raw = await searchParams;
  const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const params = adminUserListParamsSchema.parse({
    q: single(raw.q),
    kind: single(raw.kind) || undefined,
    banned: single(raw.banned) || undefined,
    premium: single(raw.premium) || undefined,
    from: single(raw.from) || undefined,
    to: single(raw.to) || undefined,
  });
  const page = parsePageParam(single(raw.page));
  const filters: AdminUserFilters = {
    query: params.q ?? "",
    kind: params.kind ?? null,
    banned: params.banned ?? null,
    premium: params.premium ?? null,
    createdFrom: params.from ?? null,
    createdTo: params.to ?? null,
  };

  const locale = await getLocale();
  const t = await getTranslations("AdminUsers");
  const now = new Date();
  const result = await listAdminUsers(prisma, { actorUserId: admin.id, filters, page, now, locale });
  const rows = result.ok ? result.rows : [];
  const total = result.ok ? result.total : 0;

  const listHref = (state: { filters: boolean; page?: number }) => {
    const query = new URLSearchParams();
    if (filters.query) query.set("q", filters.query);
    if (state.filters) {
      if (filters.kind) query.set("kind", filters.kind);
      if (filters.banned) query.set("banned", filters.banned);
      if (filters.premium) query.set("premium", filters.premium);
      if (filters.createdFrom) query.set("from", filters.createdFrom);
      if (filters.createdTo) query.set("to", filters.createdTo);
    }
    if (state.page && state.page > 1) query.set("page", String(state.page));
    const qs = query.toString();
    return qs ? `${ROUTES.adminUsers}?${qs}` : ROUTES.adminUsers;
  };
  const filtered = Boolean(filters.query || filters.kind || filters.banned || filters.premium || filters.createdFrom || filters.createdTo);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      <Card>
        <CardContent className="flex flex-col gap-4">
          <TypeAheadSearch
            value={filters.query}
            label={t("search.label")}
            placeholder={t("search.placeholder")}
            submitLabel={t("search.submit")}
            search={searchUsersTypeAheadAction}
          />
          <UserFilters
            kind={filters.kind ?? ""}
            banned={filters.banned ?? ""}
            premium={filters.premium ?? ""}
            from={filters.createdFrom ?? ""}
            to={filters.createdTo ?? ""}
            todayIso={premiumToday(now)}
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
                    <LinkButton href={ROUTES.adminUsers} size="sm" soft>
                      {t("clear")}
                    </LinkButton>
                  }
                />
              ) : (
                <EmptyState icon={<UsersRound />} title={t("empty")} />
              )
            ) : (
              <ListTable>
                <ListHeader>
                  <span className="min-w-0 flex-[1.4]">{t("columns.name")}</span>
                  <span className="min-w-0 flex-1">{t("columns.contact")}</span>
                  <span className="min-w-0 flex-1">{t("columns.kind")}</span>
                  <span className="min-w-0 flex-1">{t("columns.status")}</span>
                  <span className="w-40 shrink-0 text-end">{t("columns.created")}</span>
                </ListHeader>
                {rows.map((row) => {
                  const phone = row.phone ?? row.contactPhone;
                  const status = premiumStatus(row, now);
                  return (
                    <li
                      key={row.id}
                      className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3 tbl:transition-ui tbl:hover:bg-surface-hover"
                    >
                      <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-[1.4]">
                        <Link
                          href={ROUTES.adminUser(row.id)}
                          className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium"
                        >
                          {displayName(row, locale)}
                        </Link>
                      </div>
                      <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-1">
                        <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.contact")}</span>
                        {row.email || !phone ? (
                          <span className="truncate text-sm text-text-secondary">
                            <Ltr>{row.email ?? "—"}</Ltr>
                          </span>
                        ) : null}
                        {phone ? (
                          <span className="truncate text-sm text-text-secondary">
                            <Ltr>{formatPhone(phone)}</Ltr>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex min-w-0 flex-col gap-1 tbl:flex-1">
                        <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.kind")}</span>
                        <UserKindBadges kinds={row.kinds} />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1 tbl:flex-1">
                        <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.status")}</span>
                        <span className="flex flex-wrap gap-1">
                          {row.bannedAt ? <Badge variant="danger">{t("banned")}</Badge> : null}
                          {status.kind !== "none" ? <PremiumStatusBadge status={status} /> : null}
                          {!row.bannedAt && status.kind === "none" ? <span className="text-sm text-text-muted">—</span> : null}
                        </span>
                      </div>
                      <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:w-40 tbl:shrink-0 tbl:text-end">
                        <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.created")}</span>
                        <span className="text-sm text-text-secondary tabular-nums">{formatDateTime(row.createdAt, locale, DEFAULT_TIMEZONE)}</span>
                      </div>
                    </li>
                  );
                })}
              </ListTable>
            )}
            <Pagination page={page} pageSize={ADMIN_USERS_PAGE_SIZE} total={total} buildHref={(target) => listHref({ filters: true, page: target })} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
