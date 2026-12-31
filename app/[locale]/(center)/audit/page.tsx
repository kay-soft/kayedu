import { ScrollText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { Pagination } from "@/components/center/pagination";
import { AuditLines, AuditSentence } from "@/components/shared/audit-line";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { SoftLink } from "@/components/shared/soft-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { AUDIT_TRAIL_DEFAULT_DAYS, KEPT_AUDIT_RETENTION_YEARS, ROUTINE_AUDIT_RETENTION_DAYS } from "@/lib/audit-retention";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { AuditTrailFilters } from "@/app/[locale]/(center)/audit/audit-trail-filters";
import {
  AUDIT_FILTERS,
  auditPeopleOptions,
  loadAuditFeed,
  loadUnpaidCheckIns,
  type AuditFilter,
} from "@/lib/db/audit-feed";
import { KAYEDU, describeAuditRows } from "@/lib/db/audit-names";
import { schedulePruneAfterResponse } from "@/lib/db/audit-prune-after";
import { prisma } from "@/lib/db/client";
import { visibilityWindowFloor } from "@/lib/db/visibility";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { CUT_CHANGED_REASON } from "@/lib/session-hours";
import { auditRangeBounds, auditTrailDefaultFloor, firstParam, parseAuditFilterParams } from "@/lib/validation/audit";
import { cn } from "@/lib/utils";
import { parsePageParam } from "@/lib/validation/people";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName } from "@/lib/person-name";

const PAGE_SIZE = 50;

/**
 * The centre audit trail (SEC-2b, D-06 (a), SEC-07): who voided what and why,
 * every switch to Absent, every refund, every settlement transition, every
 * price or centre-cut change — and, separately, every present-but-unpaid
 * check-in. `audit.view` (OWNER/MANAGER by default), centre-scoped.
 *
 * The trail is carved out of the data-visibility window (an audit trail you
 * cannot read past last month is not one); the unpaid list is attendance and
 * stays inside it. Rows carry ids and amounts only (D-20): names and reasons
 * come from the records they name. Stacked cards at every width — nothing
 * scrolls sideways (docs/04 §6).
 *
 * BUG4 (note 24): each row is a sentence — who, what, which record with its
 * link, from what to what (`lib/audit-sentence.ts`). It never shows that KayEdu
 * came in (`BRANCH_TRAIL_WHERE`); a decision KayEdu made about the branch reads
 * "KayEdu", never a person there.
 *
 * Z10 (D-Z10): a Discounts tab; a person filter (this branch's staff —
 * AA1: never its teachers, whose rows still show unfiltered) and a date-and-time range in the branch's timezone, all in the
 * URL and combined with the tab. With no From the trail shows the last 30
 * days; a From reaches further back, to what the retention prune kept
 * (routine rows 30 days, money and security rows 5 years). Reading the page
 * asks for that prune after the response.
 */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "audit.view");
  schedulePruneAfterResponse();

  const params = await searchParams;
  const kind = firstParam(params.kind) ?? "";
  const filter: AuditFilter = (AUDIT_FILTERS as readonly string[]).includes(kind) ? (kind as AuditFilter) : "all";
  const page = parsePageParam(firstParam(params.page));
  const pageRange = { take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE };

  const t = await getTranslations("Audit");
  const locale = await getLocale();
  const timeZone = centreTimeZone(ctx.settings);

  // Z10: the range and person filters (the trail only — the unpaid list is attendance).
  const filters = parseAuditFilterParams(params);
  const bounds = auditRangeBounds(filters, timeZone);
  const now = new Date();
  const defaultWindow = bounds.from === null;
  const people = filter === "unpaid" ? [] : await auditPeopleOptions(prisma, ctx.center.id);
  // Only this branch's own people filter the trail; on the unpaid tab the
  // param is just carried, so the tabs keep it.
  const personId =
    filter === "unpaid" || people.some((person) => person.id === filters.person) ? (filters.person ?? null) : null;

  const feed =
    filter === "unpaid"
      ? null
      : await loadAuditFeed(prisma, ctx.center.id, filter, pageRange, {
          from: bounds.from ?? auditTrailDefaultFloor(now),
          to: bounds.to,
          personId,
        });
  const unpaid =
    filter === "unpaid"
      ? await loadUnpaidCheckIns(prisma, ctx.center.id, visibilityWindowFloor(ctx), pageRange)
      : null;
  const total = feed?.total ?? unpaid?.total ?? 0;
  const sentences = feed
    ? await describeAuditRows(
        prisma,
        feed.entries,
        { centerId: ctx.center.id, locale, timeZone, can: (permission) => ctxCan(ctx, permission) },
        await getTranslations(),
      )
    : null;

  // The tabs keep the range and person filters (and the filters keep the tab).
  const filterQuery: [string, string | undefined][] = [
    ["person", personId ?? undefined],
    ["from", filters.from],
    ["fromTime", filters.from ? filters.fromTime : undefined],
    ["to", filters.to],
    ["toTime", filters.to ? filters.toTime : undefined],
  ];
  const hrefFor = (kind: AuditFilter, targetPage = 1, withFilters = true) => {
    const query = new URLSearchParams();
    if (kind !== "all") query.set("kind", kind);
    if (withFilters) for (const [key, value] of filterQuery) if (value) query.set(key, value);
    if (targetPage > 1) query.set("page", String(targetPage));
    const qs = query.toString();
    return qs ? `${ROUTES.centerAudit}?${qs}` : ROUTES.centerAudit;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      {/* Filter tabs: real links, soft-navigated (docs/02 §14) — a tab changes
          the trail in place and Back returns to the previous one. */}
      <nav aria-label={t("filtersLabel")} className="flex flex-wrap gap-2">
        {AUDIT_FILTERS.map((kind) => (
          <SoftLink
            key={kind}
            href={hrefFor(kind)}
            aria-current={kind === filter ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-ui-fast",
              kind === filter
                ? "border-brand bg-brand text-brand-foreground"
                : "border-border bg-surface text-text-secondary hover:border-brand hover:text-text-primary",
            )}
          >
            {t(`filters.${kind}`)}
          </SoftLink>
        ))}
      </nav>

      {filter === "unpaid" ? null : (
        <AuditTrailFilters
          person={personId ?? ""}
          from={filters.from ?? ""}
          fromTime={filters.from ? (filters.fromTime ?? "") : ""}
          to={filters.to ?? ""}
          toTime={filters.to ? (filters.toTime ?? "") : ""}
          people={people.map((person) => ({ id: person.id, label: displayName(person.name, locale) }))}
          todayIso={dateKey(todayInTimezone(timeZone, now))}
          resetHref={hrefFor(filter, 1, false)}
        />
      )}

      <ResultsRegion className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{t(`filters.${filter}`)}</CardTitle>
            <CardDescription>
              {filter === "unpaid"
                ? t("unpaidDescription")
                : t("trailDescription", {
                    routineDays: formatNumber(ROUTINE_AUDIT_RETENTION_DAYS, locale),
                    keptYears: formatNumber(KEPT_AUDIT_RETENTION_YEARS, locale),
                  })}
            </CardDescription>
            {filter !== "unpaid" && defaultWindow ? (
              <p className="text-sm text-text-secondary">
                {t("defaultWindow", { days: formatNumber(AUDIT_TRAIL_DEFAULT_DAYS, locale) })}
              </p>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {total === 0 ? (
              <EmptyState icon={<ScrollText />} title={t("empty")} description={t("emptyHint")} />
            ) : null}

            {feed?.entries.map((entry) => {
              const description = sentences!.get(entry.id)!;
              const sessionHref = entry.sessionId ? ROUTES.centerSession(entry.sessionId) : null;
              return (
                <article key={entry.id} className="flex flex-col gap-1 rounded-xl border border-border p-4">
                  <p className="break-words text-sm text-text-primary">
                    <AuditSentence
                      description={description}
                      who={
                        entry.byKayEdu ? KAYEDU : entry.byParent ? t("aParent") : entry.actorName ? displayName(entry.actorName, locale) : t("system")
                      }
                    />
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                    <span>{formatDateTime(entry.createdAt, locale, timeZone)}</span>
                    {/* W7b (D-W18): the teacher acted through an assistant — never the assistant's name. */}
                    {entry.viaAssistant ? <Badge variant="neutral">{t("viaAssistant")}</Badge> : null}
                    {entry.selfApproved ? <Badge variant="warning">{t("selfApproved")}</Badge> : null}
                  </p>
                  <AuditLines description={description} locale={locale} />
                  {entry.reason ? (
                    <p className="text-xs break-words text-text-secondary">
                      {/* AA6: the fixed key of a void a cut change wrote, in words. */}
                      {t("reason", {
                        reason: entry.reason === CUT_CHANGED_REASON ? t("cutChangedReason") : entry.reason,
                      })}
                    </p>
                  ) : null}
                  {sessionHref && description.record?.href !== sessionHref ? (
                    <Link
                      href={sessionHref}
                      className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand hover:underline"
                    >
                      {t("openSession")}
                    </Link>
                  ) : null}
                </article>
              );
            })}

            {unpaid?.rows.map((row) => (
              <article key={row.attendeeId} className="flex flex-col gap-1 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text-primary">{displayName(row.studentName, locale)}</p>
                  <Badge variant="warning">{t(`status.${row.status}`)}</Badge>
                </div>
                <p className="text-xs text-text-secondary">
                  {t("unpaidMeta", {
                    date: formatDate(row.sessionDate, locale),
                    name: row.recordedByName ? displayName(row.recordedByName, locale) : t("notStaff"),
                    time: formatDateTime(row.recordedAt, locale, timeZone),
                  })}
                </p>
                <Link
                  href={ROUTES.centerSession(row.sessionId)}
                  className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand hover:underline"
                >
                  {t("openSession")}
                </Link>
              </article>
            ))}

            <Pagination page={page} pageSize={PAGE_SIZE} total={total} buildHref={(target) => hrefFor(filter, target)} />
          </CardContent>
        </Card>
      </ResultsRegion>
    </div>
  );
}
