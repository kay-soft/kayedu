import { Printer } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { PayTeacherButton } from "@/app/[locale]/(center)/settlements/pay-teacher-button";
import { MethodRecord } from "@/components/center/change-method";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { LinkButton } from "@/components/shared/link-button";
import { PaidWithText } from "@/components/shared/paid-with-text";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { Badge } from "@/components/ui/badge";
import type { BoardRow, BoardState } from "@/lib/db/settlement-board";
import { Link } from "@/lib/i18n/navigation";
import { formatDate, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import type { RowMethod } from "@/lib/method-correction";
import { ROUTES } from "@/lib/routes";
import { sessionDisplayName, sessionKind } from "@/lib/session-label";
import { cn } from "@/lib/utils";

/** docs/04 §1 semantic colours: paid = green, pending = amber, upcoming = blue. */
const STATE_BADGE: Record<BoardState, "success" | "warning" | "info" | "neutral"> = {
  settled: "success",
  notSettled: "warning",
  olderPending: "warning",
  notClosed: "info",
  nothingToPay: "neutral",
};

/**
 * One session of the settlements day view (Y12, D-Y12 item 1; docs/04
 * §11.43). Below `lg` a card: the time, the session (a link to it) and the
 * teacher, then the figures as a labelled two- or three-column list, then the
 * status and the row's action. From `lg` one ledger line: who and when, the
 * five figures in fixed columns, the status and the action at the end. A live
 * or upcoming session is listed muted with "Not closed yet" and no action.
 */
export async function SettlementSessionRow({
  row,
  teacherName,
  paidByName,
  locale,
  showBranchShare,
  methods,
  method,
  timeZone,
  withDate = false,
}: {
  row: BoardRow;
  teacherName: string;
  paidByName: string | null;
  locale: string;
  /** `center.profit.view` — the branch's share, as on the session receipt. */
  showBranchShare: boolean;
  /** The branch's active payment methods, for Pay teacher and Change payment method. */
  methods: PaymentMethodOption[];
  /** BUG1B — a settled row's method: what it was, and the way to change it. */
  method: RowMethod | null;
  timeZone: string;
  /** "Not settled only" lists several days under one teacher, so each row says its day. */
  withDate?: boolean;
}) {
  const t = await getTranslations("Settlements");
  const tPaidWith = await getTranslations("PaidWith");
  const { session, figures, settlement, state } = row;
  const muted = state === "notClosed";
  const discounts = figures.discountBranch + figures.discountTeacher;

  const figure = (label: string, value: string, className?: string) => (
    <div className={cn("flex min-w-0 flex-col gap-0.5 lg:w-24 lg:shrink-0 lg:text-end", className)}>
      <dt className="text-xs text-text-secondary lg:sr-only">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-text-primary">{value}</dd>
    </div>
  );

  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border p-3 lg:flex-row lg:items-center lg:gap-4 lg:rounded-none lg:border-0 lg:border-b lg:px-2 lg:py-3",
        muted && "bg-surface-subtle text-text-secondary",
      )}
    >
      <div className="flex min-w-0 flex-col gap-1 lg:flex-1">
        <p className="text-xs tabular-nums text-text-secondary">
          {withDate ? `${formatDate(session.date, locale)} · ` : null}
          {formatTimeRange(session.startTime, session.endTime, locale)}
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={ROUTES.centerSession(session.id)}
            className={cn(
              "min-w-0 rounded-sm text-sm font-medium break-words focus-ring hover:underline",
              muted ? "text-text-secondary" : "text-brand",
            )}
          >
            {sessionDisplayName(locale, session)}
          </Link>
          <SessionKindBadge kind={sessionKind(session)} />
        </div>
        <p className="text-xs text-text-secondary">{teacherName}</p>
        {row.offSchedule ? <p className="text-xs text-text-muted">{t("offSchedule")}</p> : null}
      </div>

      <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:flex lg:items-center lg:gap-4", muted && "opacity-70")}>
        {figure(t("columns.attended"), formatNumber(row.attended, locale), "lg:w-16")}
        {figure(t("columns.collected"), formatMoney(figures.collected, locale))}
        <div className="flex min-w-0 flex-col gap-0.5 lg:w-28 lg:shrink-0 lg:text-end">
          <dt className="text-xs text-text-secondary lg:sr-only">{t("columns.discounts")}</dt>
          <dd className="text-sm tabular-nums text-text-primary">
            {discounts === 0 ? (
              <span className="text-text-muted">{t("noDiscounts")}</span>
            ) : (
              <span className="flex flex-col">
                <span className="font-medium text-success-fg">{formatMoney(discounts, locale)}</span>
                <span className="text-xs text-text-secondary">
                  {[
                    figures.discountBranch > 0 ? t("discountBranch", { amount: formatMoney(figures.discountBranch, locale) }) : null,
                    figures.discountTeacher > 0 ? t("discountTeacher", { amount: formatMoney(figures.discountTeacher, locale) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            )}
          </dd>
        </div>
        {showBranchShare ? figure(t("columns.branchShare"), formatMoney(figures.branchShare, locale)) : null}
        {figure(t("columns.teacherShare"), formatMoney(figures.teacherShare, locale))}
      </dl>

      <div className="flex flex-col gap-2 border-t border-border-subtle pt-3 lg:w-56 lg:shrink-0 lg:items-end lg:border-0 lg:pt-0">
        <div className="flex flex-col gap-0.5 lg:items-end">
          <Badge variant={STATE_BADGE[state]} className="w-fit">
            {t(`state.${state}`)}
          </Badge>
          {settlement && state === "settled" ? (
            <p className="text-xs text-text-secondary lg:text-end">
              {settlement.kind === "period" && settlement.periodFrom && settlement.periodTo
                ? t("settledInPeriod", {
                    from: formatDate(settlement.periodFrom, locale),
                    to: formatDate(settlement.periodTo, locale),
                  })
                : null}
              {settlement.kind === "period" ? " · " : null}
              {t("settledBy", {
                name: paidByName ?? t("unknownPerson"),
                date: settlement.paidAt ? formatDate(settlement.paidAt, locale) : "—",
              })}
              {/* BUG1: how it was paid (a legacy period's parts are the whole period's). */}
              <span className="block">
                {tPaidWith("label")}: <PaidWithText parts={settlement.parts} />
              </span>
            </p>
          ) : null}
          {method && state === "settled" ? (
            <MethodRecord
              method={method}
              methods={methods}
              about={[teacherName, formatDate(session.date, locale)].join(" · ")}
              timeZone={timeZone}
              className="lg:items-end lg:text-end"
              buttonClassName="w-full lg:w-auto lg:px-2"
            />
          ) : null}
          {state === "olderPending" ? (
            <p className="text-xs text-text-secondary lg:text-end">{t("olderPendingHint")}</p>
          ) : null}
        </div>

        {state === "notSettled" ? (
          <PayTeacherButton sessionId={session.id} amount={figures.payable} teacherName={teacherName} methods={methods} />
        ) : state === "settled" ? (
          <LinkButton href={ROUTES.centerSettlementSlip(session.id)} className="w-full lg:w-auto">
            <Printer className="size-4" aria-hidden />
            {t("printSlip")}
          </LinkButton>
        ) : null}
      </div>
    </li>
  );
}

/** The column header row from `lg` (the figures' labels are on each card below it). */
export async function SettlementListHeader({ showBranchShare }: { showBranchShare: boolean }) {
  const t = await getTranslations("Settlements");
  return (
    <li
      aria-hidden
      className="hidden items-center gap-4 border-b border-border px-2 pb-2 text-xs font-medium text-text-muted lg:flex"
    >
      <span className="flex-1">{t("columns.session")}</span>
      <span className="w-16 shrink-0 text-end">{t("columns.attended")}</span>
      <span className="w-24 shrink-0 text-end">{t("columns.collected")}</span>
      <span className="w-28 shrink-0 text-end">{t("columns.discounts")}</span>
      {showBranchShare ? <span className="w-24 shrink-0 text-end">{t("columns.branchShare")}</span> : null}
      <span className="w-24 shrink-0 text-end">{t("columns.teacherShare")}</span>
      <span className="w-56 shrink-0 text-end">{t("columns.status")}</span>
    </li>
  );
}
