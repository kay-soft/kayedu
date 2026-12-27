import { ScrollText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { Pagination } from "@/components/center/pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { MethodChangeText } from "@/components/shared/method-corrections";
import { PageHeader } from "@/components/shared/page-header";
import { SoftLink } from "@/components/shared/soft-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { AUDIT_TRAIL_DEFAULT_DAYS, KEPT_AUDIT_RETENTION_YEARS, ROUTINE_AUDIT_RETENTION_DAYS } from "@/lib/audit-retention";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { AuditTrailFilters } from "@/app/[locale]/(center)/audit/audit-trail-filters";
import {
  AUDIT_FILTERS,
  auditPeopleOptions,
  loadAuditFeed,
  loadUnpaidCheckIns,
  type AuditFilter,
} from "@/lib/db/audit-feed";
import { schedulePruneAfterResponse } from "@/lib/db/audit-prune-after";
import { prisma } from "@/lib/db/client";
import { visibilityWindowFloor } from "@/lib/db/visibility";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatPercent, formatTime } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, isValidTime, todayInTimezone } from "@/lib/scheduling";
import { CUT_CHANGED_REASON } from "@/lib/session-hours";
import { auditRangeBounds, auditTrailDefaultFloor, firstParam, parseAuditFilterParams } from "@/lib/validation/audit";
import { cn } from "@/lib/utils";
import { parsePageParam } from "@/lib/validation/people";
import { ResultsRegion } from "@/components/shared/results-region";
import { displayName } from "@/lib/person-name";

const PAGE_SIZE = 50;

/** Money and status fields an audit row may carry, shown as "before → after". */
const DIFF_KEYS = [
  "price",
  // Y20 (D-Y20): a room edit shows its capacity before → after.
  "capacity",
  // AA6 (D-AA6) — a session's new hours, and its new cut.
  "startTime",
  "endTime",
  "centerShareType",
  "centerShareValue",
  "defaultShareType",
  "defaultShareValue",
  "basePrice",
  "priceSnapshot",
  "status",
  "attendanceStatus",
  "totalAmount",
  "timezone",
  // Y11 (D-Y11) — discounts: what was taken off, and who bore it.
  "discountKind",
  "discountBearer",
  "discountSnapshot",
  "discountCenterPartSnapshot",
  "discountTeacherPartSnapshot",
  // Z5 (D-Z05 item 4) — how a split was entered (percent of the discount, or an amount).
  "discountSplitKind",
  // Z6 (D-Z06 item 4) — who may buy a workbook.
  "buyerRule",
] as const;

const TIME_KEYS = new Set(["startTime", "endTime"]);

const MONEY_KEYS = new Set([
  "price",
  "defaultShareValue",
  "basePrice",
  "priceSnapshot",
  "totalAmount",
  "discountSnapshot",
  "discountCenterPartSnapshot",
  "discountTeacherPartSnapshot",
]);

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
  const tMethod = await getTranslations("MethodCorrection");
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

  // DES: a status or cut-type value is translated — the trail had shown the
  // raw enum ("CANCELLED"), in English inside the Arabic UI.
  // AA6: a cut is money or a percent — the type beside it says which.
  const diffValue = (key: string, value: unknown, row: Record<string, unknown> | null): string =>
    typeof value === "number" && (MONEY_KEYS.has(key) || (key === "centerShareValue" && row?.centerShareType === "FIXED"))
      ? formatMoney(value, locale)
      : typeof value === "number" && key === "centerShareValue" && row?.centerShareType === "PERCENTAGE"
        ? formatPercent(value, locale)
        : typeof value === "string" && TIME_KEYS.has(key) && isValidTime(value)
          ? formatTime(value, locale)
          : value === null || value === undefined
        ? "—"
        : typeof value === "string" && t.has(`status.${value}`)
          ? t(`status.${value}`)
          : typeof value === "number"
            ? formatNumber(value, locale)
            : String(value);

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
              const changed = DIFF_KEYS.filter(
                (key) =>
                  (entry.before && key in entry.before) || (entry.after && key in entry.after),
              ).filter((key) => entry.before?.[key] !== entry.after?.[key]);
              return (
                <article key={entry.id} className="flex flex-col gap-1 rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
                      {/* Never the raw action key (it had shown "classGroup.deactivate"). */}
                      {t.has(`actions.${actionLabelKey(entry.action)}`)
                        ? t(`actions.${actionLabelKey(entry.action)}`)
                        : t("unknownAction")}
                      {entry.action.endsWith(".void") ? <Badge variant="danger">{t("status.voided")}</Badge> : null}
                      {entry.selfApproved ? <Badge variant="warning">{t("selfApproved")}</Badge> : null}
                    </p>
                    {entry.amount !== null ? (
                      <p className="text-sm font-medium tabular-nums text-text-primary">
                        {formatMoney(entry.amount, locale)}
                      </p>
                    ) : null}
                  </div>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                    <span>
                      {t("meta", {
                        time: formatDateTime(entry.createdAt, locale, timeZone),
                        name: entry.actorName ? displayName(entry.actorName, locale) : t("system"),
                      })}
                    </span>
                    {/* W7b (D-W18): the teacher acted through an assistant — never the assistant's name. */}
                    {entry.viaAssistant ? <Badge variant="neutral">{t("viaAssistant")}</Badge> : null}
                  </p>
                  {entry.subjectName ? (
                    <p className="text-sm text-text-primary" dir="auto">{displayName(entry.subjectName, locale)}</p>
                  ) : null}
                  {/* BUG1B: whose record it is a correction of, and the two methods, from the correction itself. */}
                  {entry.methodChange ? (
                    <p className="text-xs break-words text-text-secondary">
                      {entry.methodChange.kind ? `${tMethod(`kind.${entry.methodChange.kind}`)} · ` : null}
                      <MethodChangeText from={entry.methodChange.from} to={entry.methodChange.to} />
                    </p>
                  ) : null}
                  {entry.reason ? (
                    <p className="text-xs text-text-secondary">
                      {/* AA6: the fixed key of a void a cut change wrote, in words. */}
                      {t("reason", {
                        reason: entry.reason === CUT_CHANGED_REASON ? t("cutChangedReason") : entry.reason,
                      })}
                    </p>
                  ) : null}
                  {changed.length > 0 ? (
                    <ul className="flex flex-col gap-0.5 text-xs text-text-secondary">
                      {changed.map((key) => (
                        <li key={key} className="break-words">
                          {entry.before?.[key] === undefined || entry.before?.[key] === null
                            ? t("diffSet", {
                                field: t.has(`fields.${key}`) ? t(`fields.${key}`) : key,
                                after: diffValue(key, entry.after?.[key], entry.after),
                              })
                            : t("diff", {
                                field: t.has(`fields.${key}`) ? t(`fields.${key}`) : key,
                                before: diffValue(key, entry.before?.[key], entry.before),
                                after: diffValue(key, entry.after?.[key], entry.after),
                              })}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {entry.sessionId ? (
                    <Link
                      href={ROUTES.centerSession(entry.sessionId)}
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
                    name: row.recordedByName ? displayName(row.recordedByName, locale) : t("system"),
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

/**
 * Y13: `workbook.sale` and `workbook.sale.void` cannot both be message keys
 * (one would be a string and an object at once), so the first reads its label
 * from `workbook.sold`.
 */
function actionLabelKey(action: string): string {
  return action === "workbook.sale" ? "workbook.sold" : action;
}
