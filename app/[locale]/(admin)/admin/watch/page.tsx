import type { Metadata } from "next";
import { Eye } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { BanUserButton } from "@/app/[locale]/(admin)/admin/users/user-support";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { ListHeader, ListTable } from "@/components/shared/list-header";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { platformAbuseWatch, WATCH_DAYS, WATCH_LIMIT_KEYS, type WatchRow } from "@/lib/db/admin-users";
import { prisma } from "@/lib/db/client";
import { formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { LIMITS, limitValues } from "@/lib/limits";
import { ROUTES } from "@/lib/routes";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminWatch");
  return { title: t("title") };
}

const COLUMNS = [
  ["reservations", ["reservationsMade", "reservationsCancelled", "reservationsRejected"]],
  ["bookings", ["bookingsMade", "bookingsCancelled", "bookingsRejected"]],
] as const;

/**
 * Watch (Y19, D-Y19): the accounts with the most self-service activity over
 * the last 7 days — counts only, ranked — each linking its user page and its
 * Ban. D-18's caps are shown read-only, from the registry (Z11), with a link
 * to /admin/limits. Platform admin only.
 */
export default async function AdminWatchPage() {
  const admin = await requirePlatformAdmin();
  const locale = await getLocale();
  const [t, tLimits, limits] = await Promise.all([getTranslations("AdminWatch"), getTranslations("AdminLimits"), limitValues()]);
  const found = await platformAbuseWatch(prisma, { actorUserId: admin.id });
  const rows = found.ok ? found.rows : [];
  const n = (value: number) => formatNumber(value, locale);
  const triple = (row: WatchRow, fields: readonly (keyof WatchRow)[]) =>
    t("triple", { made: n(row[fields[0]] as number), cancelled: n(row[fields[1]] as number), rejected: n(row[fields[2]] as number) });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle", { days: n(WATCH_DAYS) })} />

      <Card>
        <CardContent className="flex flex-col gap-4">
          {rows.length === 0 ? (
            <EmptyState icon={<Eye />} tone="success" title={t("empty")} />
          ) : (
            <ListTable>
              <ListHeader>
                <span className="min-w-0 flex-[1.8]">{t("columns.account")}</span>
                <span className="w-32 shrink-0">{t("columns.reservations")}</span>
                <span className="w-32 shrink-0">{t("columns.bookings")}</span>
                <span className="w-24 shrink-0">{t("columns.teachRequests")}</span>
                <span className="w-24 shrink-0">{t("columns.rateLimited")}</span>
                <span className="w-20 shrink-0">{t("columns.total")}</span>
                <span className="w-44 shrink-0 text-end">{t("columns.actions")}</span>
              </ListHeader>
              {rows.map((row) => (
                <li
                  key={row.userId}
                  className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3"
                >
                  <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:flex-[1.8]">
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={ROUTES.adminUser(row.userId)} className="break-words rounded-sm text-base font-semibold text-brand focus-ring hover:underline tbl:text-sm tbl:font-medium">
                        {displayName(row, locale)}
                      </Link>
                      {row.bannedAt ? <Badge variant="danger">{t("banned")}</Badge> : null}
                    </span>
                    {row.email ? (
                      <span className="wrap-anywhere text-sm text-text-secondary">
                        <Ltr>{row.email}</Ltr>
                      </span>
                    ) : null}
                  </div>
                  {COLUMNS.map(([column, fields]) => (
                    <div key={column} className="flex min-w-0 flex-col tbl:w-32 tbl:shrink-0">
                      <span className="text-xs text-text-secondary tbl:sr-only">{t(`columns.${column}`)}</span>
                      <span className="text-sm text-text-primary tabular-nums">{triple(row, fields)}</span>
                    </div>
                  ))}
                  <div className="flex min-w-0 flex-col tbl:w-24 tbl:shrink-0">
                    <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.teachRequests")}</span>
                    <span className="text-sm text-text-primary tabular-nums">{n(row.teachRequests)}</span>
                  </div>
                  <div className="flex min-w-0 flex-col tbl:w-24 tbl:shrink-0">
                    <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.rateLimited")}</span>
                    <span className="text-sm text-text-primary tabular-nums">{n(row.rateLimited)}</span>
                  </div>
                  <div className="col-span-2 flex min-w-0 flex-col tbl:col-span-1 tbl:w-20 tbl:shrink-0">
                    <span className="text-xs text-text-secondary tbl:sr-only">{t("columns.total")}</span>
                    <span className="text-sm font-semibold text-text-primary tabular-nums">{n(row.total)}</span>
                  </div>
                  <div className="col-span-2 grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2 tbl:col-span-1 tbl:flex tbl:w-44 tbl:shrink-0 tbl:justify-end">
                    <LinkButton href={ROUTES.adminUser(row.userId)} variant="outline" className="h-11 w-full md:h-10 tbl:w-auto">
                      {t("open")}
                    </LinkButton>
                    {row.bannedAt || row.isPlatformAdmin || row.userId === admin.id ? null : (
                      <BanUserButton userId={row.userId} name={displayName(row, locale)} compact />
                    )}
                  </div>
                </li>
              ))}
            </ListTable>
          )}
          <p className="text-xs text-text-muted">{t("legend")}</p>
        </CardContent>
      </Card>

      {/* Z11 (D-Z11 item 4): the same registry /admin/limits edits — the values in force, read-only here. */}
      <PageSection
        title={t("caps.title")}
        description={t("caps.description")}
        action={
          <LinkButton href={ROUTES.adminLimits} variant="outline" className="h-11 w-full sm:w-auto md:h-10">
            {t("caps.change")}
          </LinkButton>
        }
      >
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {WATCH_LIMIT_KEYS.map((key) => {
            const value = limits[key];
            const changed = value !== LIMITS[key].default;
            return (
              <div key={key} className="flex flex-col gap-0.5">
                <dt className="text-xs font-medium text-text-secondary">{tLimits(`items.${key}`)}</dt>
                <dd className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-text-primary tabular-nums">
                  {n(value)}
                  {changed ? <span className="text-xs font-normal text-text-muted">{tLimits("defaultIs", { value: n(LIMITS[key].default) })}</span> : null}
                </dd>
              </div>
            );
          })}
        </dl>
        <p className="mt-3 text-xs text-text-muted">{t("caps.noIp")}</p>
      </PageSection>
    </div>
  );
}
