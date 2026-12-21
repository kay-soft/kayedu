import { FileText, HandCoins, Printer } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterBar } from "@/components/shared/filter-bar";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { BranchFilter } from "@/components/teacher/branch-filter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { branchesInView, getTeacherScope, showsBranches } from "@/lib/auth/teacher-scope";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { sumMoney } from "@/lib/db/money-sums";
import { scoped } from "@/lib/db/scoped";
import { settlementBoardRows, type BoardRow } from "@/lib/db/settlement-board";
import { formatDate, formatMoney, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, commonTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { cn } from "@/lib/utils";
import {
  EARNINGS_PRESETS,
  earningsFilterValue,
  earningsRange,
  parseEarningsPeriod,
} from "@/lib/validation/earnings";

/**
 * **The teacher's Settlements (Y12, D-Y12 item 7; spec §4.2 item 9).** Per
 * branch, per closed session of theirs: **Settled** (the day it was paid and
 * the amount) or **Held by the branch** (the share not paid yet — a legacy
 * draft or approved settlement counts as held too), with each branch's two
 * totals. Read-only, as before; AA7 (T47): a settled session opens the slip the
 * branch printed (View slip), or prints it. The period is the teacher portal's own (the
 * last 7 / 30 / 90 days or this month, a custom range; the last 30 days by
 * default) through the shared date filter, read from each branch's calendar.
 *
 * Each branch is its own scoped read in the teacher's context, unioned in
 * memory (docs/01 §4); a teacher's portal is never windowed by a centre, and
 * settlement records are carved out of every window (§5), so no floor
 * applies here. U7: the branches in view, with the Branch filter under All
 * branches. A PERSONAL workspace is never settled (D-W24), so none appears.
 */
export default async function TeacherSettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const scope = await getTeacherScope();
  const rawParams = await searchParams;
  const contexts = branchesInView(scope, rawParams.branch);
  const withBranch = showsBranches(scope);
  const branchFilter = withBranch && contexts.length === 1 ? contexts[0].center.id : null;
  const choice = parseEarningsPeriod(rawParams);
  const now = new Date();

  const [t, tPresets, locale] = await Promise.all([
    getTranslations("Settlements"),
    getTranslations("Earnings.presets"),
    getLocale(),
  ]);

  const perCenter = await Promise.all(
    contexts.map(async (centerCtx) => {
      const range = earningsRange(choice, todayInTimezone(centreTimeZone(centerCtx.settings), now));
      const sessions = await scoped(centerCtx).settlements.boardSessions({
        from: range.start,
        to: range.end,
        teacherId: centerCtx.user.id,
      });
      const rows = (await settlementBoardRows(prisma, centerCtx.center.id, sessions)).filter(
        (row) => row.state === "settled" || row.state === "notSettled" || row.state === "olderPending",
      );
      return { center: centerCtx.center, rows: rows.reverse() };
    }),
  );
  const todayIso = dateKey(
    todayInTimezone(commonTimeZone(contexts.map((centerCtx) => centreTimeZone(centerCtx.settings))), now),
  );
  const presets = EARNINGS_PRESETS.map((kind) => ({ kind, label: tPresets(kind) }));
  const anyRows = perCenter.some((entry) => entry.rows.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("teacherTitle")} description={t("teacherSubtitle")} />

      <Card>
        <CardContent className="flex flex-col gap-4">
          <FilterBar>
            <DateFilter
              value={earningsFilterValue(choice)}
              todayIso={todayIso}
              resetHref={ROUTES.teacherSettlements}
              presets={presets}
            />
          </FilterBar>
          {withBranch ? (
            <BranchFilter
              branches={scope.inView.map((centerCtx) => ({ id: centerCtx.center.id, name: branchName(centerCtx.center, locale) }))}
              value={branchFilter ?? ""}
            />
          ) : null}
        </CardContent>
      </Card>

      <ResultsRegion className="flex flex-col gap-6">
        {choice.invalid ? <FormMessage tone="warning">{t("teacher.invalidPeriod")}</FormMessage> : null}
        {!anyRows ? (
          <Card>
            <CardContent>
              <EmptyState icon={<HandCoins />} title={t("teacherEmpty")} description={t("teacherEmptyHint")} />
            </CardContent>
          </Card>
        ) : (
          perCenter
            .filter((entry) => entry.rows.length > 0)
            .map(({ center, rows }) => (
              <TeacherBranchCard key={center.id} branchName={branchName(center, locale)} rows={rows} locale={locale} />
            ))
        )}
      </ResultsRegion>
    </div>
  );
}

async function TeacherBranchCard({
  branchName,
  rows,
  locale,
}: {
  branchName: string;
  rows: BoardRow[];
  locale: string;
}) {
  const tTeacher = await getTranslations("Settlements.teacher");
  const settled = sumMoney(rows.filter((row) => row.state === "settled").map((row) => row.figures.teacherShare));
  // Held: the share no PAID settlement covers — unpaid, or in a legacy draft/approved one.
  const held = sumMoney(
    rows.filter((row) => row.state !== "settled").map((row) => row.figures.payable + row.figures.claimed),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{branchName}</CardTitle>
        <CardDescription>{tTeacher("branchTotals", { settled: formatMoney(settled, locale), held: formatMoney(held, locale) })}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-3 md:gap-0">
          {rows.map((row) => {
            const isSettled = row.state === "settled";
            const amount = isSettled ? row.figures.teacherShare : row.figures.payable + row.figures.claimed;
            return (
              <li
                key={row.session.id}
                className="flex flex-col gap-2 rounded-xl border border-border p-3 md:flex-row md:items-center md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
              >
                <div className="min-w-0 md:flex-1">
                  <p className="text-sm font-medium break-words text-text-primary">
                    {sessionDisplayName(locale, row.session)}
                  </p>
                  <p className="text-xs tabular-nums text-text-secondary">
                    {formatDate(row.session.date, locale)} · {formatTimeRange(row.session.startTime, row.session.endTime, locale)}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 md:w-60 md:shrink-0 md:justify-end">
                  <div className="flex flex-col md:items-end">
                    <Badge variant={isSettled ? "success" : "warning"} className="w-fit">
                      {isSettled ? tTeacher("settled") : tTeacher("held")}
                    </Badge>
                    {isSettled && row.settlement?.paidAt ? (
                      <span className="mt-0.5 text-xs text-text-secondary">
                        {tTeacher("paidOn", { date: formatDate(row.settlement.paidAt, locale) })}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-sm font-medium tabular-nums text-text-primary">{formatMoney(amount, locale)}</span>
                </div>
                {/* Held rows keep the column, so every amount stays under the one above. */}
                <div className={cn("grid grid-cols-2 gap-2 md:flex md:w-64 md:shrink-0 md:justify-end", !isSettled && "hidden md:flex")}>
                  {isSettled ? (
                    <>
                      <LinkButton href={ROUTES.teacherSettlementSlip(row.session.id)}>
                        <FileText className="size-4" aria-hidden />
                        {tTeacher("viewSlip")}
                      </LinkButton>
                      <LinkButton href={`${ROUTES.teacherSettlementSlip(row.session.id)}?print=1`}>
                        <Printer className="size-4" aria-hidden />
                        {tTeacher("print")}
                      </LinkButton>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
