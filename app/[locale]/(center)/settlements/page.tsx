import { CalendarSearch, HandCoins, Wallet, CircleCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { OlderSettlements } from "@/app/[locale]/(center)/settlements/older-settlements";
import { PayAllForTeacherButton } from "@/app/[locale]/(center)/settlements/pay-teacher-button";
import { SettlementFilters } from "@/app/[locale]/(center)/settlements/settlement-filters";
import {
  SettlementListHeader,
  SettlementSessionRow,
} from "@/app/[locale]/(center)/settlements/settlement-session-row";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { offersMethodChange } from "@/lib/auth/method-correction";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { rowMethodsOf } from "@/lib/db/method-corrections";
import { scoped } from "@/lib/db/scoped";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { heldByTeacher, settlementBoardRows, type BoardRow } from "@/lib/db/settlement-board";
import { clampRangeToVisibility, visibilityWindowFloor } from "@/lib/db/visibility";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { sumMoney } from "@/lib/db/money-sums";
import {
  parseSettlementViewFilters,
  settlementFilterValue,
  settlementViewRange,
} from "@/lib/validation/settlements";
import { localDisplayName } from "@/lib/person-name";

/**
 * **Settlements — the day view (Y12, D-Y12; spec §4.1 item 11, docs/04
 * §11.43).** Pick a day (Today by default, in the branch's calendar) and see
 * that day's sessions: each closed one with its attendance, collected,
 * discounts, branch share and teacher share, and **Settled** (who, when) or
 * **Not settled** with **Pay teacher** — one step, already paid — and, once
 * paid, **Print slip**. Live and upcoming sessions are listed muted ("Not
 * closed yet"). **Not settled only** turns it into the money the branch is
 * holding over a range (the last 30 days by default), totalled per teacher
 * with **Pay all for <teacher>**. The **Older settlements** panel finishes the
 * legacy drafts and approved rows (and keeps the paid periods readable).
 *
 * Sessions and payments are read through the scoped helpers, so the data
 * visibility window applies (rule 9; the page says when it cut a range);
 * settlement records themselves are carved out of it.
 */
export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "settlement.manage");
  const db = scoped(ctx);

  const [t, locale, raw] = await Promise.all([getTranslations("Settlements"), getLocale(), searchParams]);
  const filters = parseSettlementViewFilters(raw);
  const now = new Date();
  const today = todayInTimezone(centreTimeZone(ctx.settings), now);
  const requested = settlementViewRange(filters.period, today);
  const floor = visibilityWindowFloor(ctx, now);
  const range = clampRangeToVisibility(requested, floor);
  const clamped = range.start.getTime() > requested.start.getTime();
  const outOfWindow = range.start.getTime() > range.end.getTime();

  const [teachers, activeMethods] = await Promise.all([db.teachers.list(), db.paymentMethods.listActive()]);
  // BUG1: every payout here asks how it was paid.
  const methods: PaymentMethodOption[] = activeMethods.map(({ id, name }) => ({ id, name }));
  const teacherOptions = teachers
    .map((membership) => ({ value: membership.userId, label: localDisplayName(membership, membership.user, locale) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  const teacherNames = new Map(teacherOptions.map((option) => [option.value, option.label]));
  // Only a teacher of this branch filters the list; anything else reads as "All".
  const teacherId = teacherNames.has(filters.teacherId) ? filters.teacherId : "";

  let rows: BoardRow[] = [];
  if (!outOfWindow) {
    // R2's lazy end-of-day close for the sessions in view, so a finished day
    // reads as closed records (one indexed query when nothing is due).
    await closeEndedSessions(prisma, ctx.center.id, now, {
      from: range.start,
      to: range.end,
      ...(teacherId ? { teacherId } : {}),
    });
    const sessions = await db.settlements.boardSessions({
      from: range.start,
      to: range.end,
      ...(teacherId ? { teacherId } : {}),
    });
    rows = await settlementBoardRows(prisma, ctx.center.id, sessions);
  }
  const older = await db.settlements.listOlder();
  // BUG1B — how each settlement was paid before, and who may correct it.
  const mayChange = offersMethodChange(ctx, "settlement");
  const settlementMethods = await rowMethodsOf(
    prisma,
    ctx.center.id,
    "settlement",
    [
      ...rows.flatMap(({ settlement }) =>
        settlement ? [{ id: settlement.id, total: settlement.totalAmount, parts: settlement.parts, voided: settlement.status !== "PAID" }] : [],
      ),
      ...older.map((settlement) => ({ id: settlement.id, total: settlement.totalAmount, parts: settlement.parts, voided: settlement.status !== "PAID" })),
    ],
    mayChange,
  );
  const timeZone = centreTimeZone(ctx.settings);

  // Who paid each settled row — their name at this branch (rule 4).
  const payerIds = [...new Set(rows.flatMap((row) => (row.settlement?.paidBy ? [row.settlement.paidBy] : [])))];
  const payers = payerIds.length
    ? await db.memberships.list({ where: { userId: { in: payerIds } }, include: { user: true } })
    : [];
  const payerNames = new Map<string, string>();
  for (const membership of payers) {
    const user = (membership as typeof membership & { user: { firstName: string; lastName: string } }).user;
    if (!payerNames.has(membership.userId)) payerNames.set(membership.userId, localDisplayName(membership, user, locale));
  }

  const showBranchShare = ctxCan(ctx, "center.profit.view");
  const teacherName = (id: string) => teacherNames.get(id) ?? t("unknownTeacher");
  const todayIso = dateKey(today);
  const listed = filters.heldOnly ? rows.filter((row) => row.state === "notSettled") : rows;

  // A paid period's one payout is changed from Older settlements, not from each of its sessions.
  const methodOf = ({ settlement }: BoardRow) => {
    const method = settlement ? settlementMethods.get(settlement.id) : undefined;
    return method ? { ...method, change: settlement?.kind === "session" ? method.change : null } : null;
  };
  const renderRow = (row: BoardRow, withDate = false) => (
    <SettlementSessionRow
      withDate={withDate}
      key={row.session.id}
      row={row}
      teacherName={teacherName(row.session.teacherId)}
      paidByName={row.settlement?.paidBy ? (payerNames.get(row.settlement.paidBy) ?? null) : null}
      locale={locale}
      showBranchShare={showBranchShare}
      methods={methods}
      method={methodOf(row)}
      timeZone={timeZone}
    />
  );

  const closedCount = rows.filter((row) => row.state !== "notClosed").length;
  const paidTotal = sumMoney(rows.filter((row) => row.state === "settled").map((row) => row.figures.teacherShare));
  const heldTotal = sumMoney(rows.filter((row) => row.state === "notSettled").map((row) => row.figures.payable));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />

      <Card>
        <CardContent className="flex flex-col gap-4">
          <SettlementFilters
            dateFilter={settlementFilterValue(filters.period)}
            todayIso={todayIso}
            resetHref={ROUTES.centerSettlements}
            teacherId={teacherId}
            teachers={teacherOptions}
            heldOnly={filters.heldOnly}
          />
          {filters.invalid ? <FormMessage tone="warning">{t("invalidPeriod")}</FormMessage> : null}
          {clamped && floor ? (
            <p className="text-xs text-text-secondary">{t("clamped", { date: formatDate(floor, locale) })}</p>
          ) : null}
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        <StatGrid count={3}>
          <StatCard
            label={t("stats.closed")}
            value={formatNumber(closedCount, locale)}
            icon={<CalendarSearch className="size-4" />}
          />
          <StatCard
            label={t("stats.paid")}
            value={formatMoney(paidTotal, locale)}
            icon={<CircleCheck className="size-4" />}
          />
          <StatCard
            label={t("stats.held")}
            value={formatMoney(heldTotal, locale)}
            icon={<Wallet className="size-4" />}
          />
        </StatGrid>

        {filters.heldOnly ? (
          <HeldView rows={listed} teacherName={teacherName} renderRow={renderRow} showBranchShare={showBranchShare} methods={methods} locale={locale} />
        ) : (
          <DayView rows={listed} renderRow={renderRow} showBranchShare={showBranchShare} locale={locale} />
        )}
      </ResultsRegion>

      {older.length > 0 ? (
        <OlderSettlements settlements={older} teacherName={teacherName} viewerId={ctx.user.id} isOwner={ctx.roles.includes("OWNER")} methods={methods} settlementMethods={settlementMethods} timeZone={timeZone} locale={locale} />
      ) : null}
    </div>
  );
}

/** The sessions of the period, one group per day (a single day has no heading). */
async function DayView({
  rows,
  renderRow,
  showBranchShare,
  locale,
}: {
  rows: BoardRow[];
  renderRow: (row: BoardRow) => React.ReactNode;
  showBranchShare: boolean;
  locale: string;
}) {
  const t = await getTranslations("Settlements");
  if (rows.length === 0) {
    return (
      <Card>
        <CardContent>
          <EmptyState icon={<CalendarSearch />} title={t("emptyDay")} description={t("emptyDayHint")} />
        </CardContent>
      </Card>
    );
  }
  const days = groupBy(rows, (row) => dateKey(row.session.date));
  return (
    <>
      {[...days.entries()].map(([day, dayRows]) => (
        <Card key={day}>
          <CardHeader>
            <CardTitle>{formatDate(dayRows[0].session.date, locale)}</CardTitle>
            <CardDescription>
              {t("dayCount", {
                count: dayRows.length,
                countLabel: formatNumber(dayRows.length, locale),
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3 lg:gap-0">
              <SettlementListHeader showBranchShare={showBranchShare} />
              {dayRows.map((row) => renderRow(row))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </>
  );
}

/** "Not settled only": one card per teacher, the total held and Pay all. */
async function HeldView({
  rows,
  teacherName,
  renderRow,
  showBranchShare,
  methods,
  locale,
}: {
  rows: BoardRow[];
  teacherName: (id: string) => string;
  renderRow: (row: BoardRow, withDate?: boolean) => React.ReactNode;
  showBranchShare: boolean;
  methods: PaymentMethodOption[];
  locale: string;
}) {
  const t = await getTranslations("Settlements.held");
  if (rows.length === 0) {
    return (
      <Card>
        <CardContent>
          <EmptyState icon={<HandCoins />} tone="success" title={t("empty")} description={t("emptyHint")} />
        </CardContent>
      </Card>
    );
  }
  const byTeacher = groupBy(rows, (row) => row.session.teacherId);
  return (
    <>
      {heldByTeacher(rows).map((held) => {
        const teacherRows = byTeacher.get(held.teacherId) ?? [];
        const name = teacherName(held.teacherId);
        return (
          <Card key={held.teacherId}>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <CardTitle>{name}</CardTitle>
                <CardDescription>
                  {t("teacherTotal", {
                    count: held.sessions,
                    countLabel: formatNumber(held.sessions, locale),
                    amount: formatMoney(held.total, locale),
                  })}
                </CardDescription>
              </div>
              <PayAllForTeacherButton
                teacherId={held.teacherId}
                teacherName={name}
                sessionIds={teacherRows.map((row) => row.session.id)}
                total={held.total}
                methods={methods}
              />
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3 lg:gap-0">
                <SettlementListHeader showBranchShare={showBranchShare} />
                {teacherRows.map((row) => renderRow(row, true))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}
