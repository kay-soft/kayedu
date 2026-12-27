import type { Settlement } from "@prisma/client";
import { getTranslations } from "next-intl/server";

import { SettlementTransitionActions } from "@/app/[locale]/(center)/settlements/settlement-transition-actions";
import { MethodRecord } from "@/components/center/change-method";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { PaidWithText, type PaidWithPartView } from "@/components/shared/paid-with-text";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatMoney } from "@/lib/format";
import type { RowMethod } from "@/lib/method-correction";
import { sessionDisplayName, type SessionLabelSource } from "@/lib/session-label";

const STATUS_BADGE = {
  DRAFT: "neutral",
  APPROVED: "warning",
  PAID: "success",
  CANCELLED: "neutral",
} as const;

type OlderSettlement = Settlement & {
  session: (SessionLabelSource & { date: Date }) | null;
  parts: PaidWithPartView[];
};

/**
 * **Older settlements (Y12, D-Y12 item 5).** Settlements made before
 * per-session pay: every DRAFT and APPROVED one with its existing actions —
 * cancel a draft (its claims are released, so the sessions become payable
 * from the day view), approve a draft, pay an approved one (D-12 unchanged: a
 * non-OWNER never approves or pays one they created) — until none are left;
 * and the PAID **period** settlements, so they stay readable whatever the
 * data window: read-only, but for the method of the payout (BUG1B). Shown only
 * while there is something in it.
 */
export async function OlderSettlements({
  settlements,
  teacherName,
  viewerId,
  isOwner,
  methods,
  settlementMethods,
  timeZone,
  locale,
}: {
  settlements: OlderSettlement[];
  teacherName: (id: string) => string;
  viewerId: string;
  isOwner: boolean;
  /** The branch's active payment methods, for Mark paid and Change payment method. */
  methods: PaymentMethodOption[];
  /** BUG1B — each paid one's method: what it was, and the way to change it. */
  settlementMethods: Map<string, RowMethod>;
  timeZone: string;
  locale: string;
}) {
  const t = await getTranslations("Settlements");
  const tOlder = await getTranslations("Settlements.older");
  const tStatus = await getTranslations("Settlements.status");
  const tPaidWith = await getTranslations("PaidWith");
  const toFinish = settlements.filter((s) => s.status === "DRAFT" || s.status === "APPROVED");
  const paidPeriods = settlements.filter((s) => s.status === "PAID");

  const scope = (settlement: OlderSettlement) =>
    settlement.session
      ? t("scopeSession", {
          date: formatDate(settlement.session.date, locale),
          class: sessionDisplayName(locale, settlement.session),
        })
      : settlement.periodFrom && settlement.periodTo
        ? t("scopePeriod", { from: formatDate(settlement.periodFrom, locale), to: formatDate(settlement.periodTo, locale) })
        : "—";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tOlder("title")}</CardTitle>
        <CardDescription>{tOlder("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {toFinish.length > 0 ? (
          <section className="flex flex-col gap-3" aria-labelledby="older-to-finish">
            <h3 id="older-to-finish" className="text-sm font-semibold text-text-primary">
              {tOlder("toFinish")}
            </h3>
            <ul className="flex flex-col gap-3">
              {toFinish.map((settlement) => (
                <li
                  key={settlement.id}
                  className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
                      {teacherName(settlement.teacherId)}
                      <Badge variant={STATUS_BADGE[settlement.status]}>{tStatus(settlement.status)}</Badge>
                    </p>
                    <p className="mt-1 text-xs text-text-secondary">{scope(settlement)}</p>
                    <p className="mt-1 text-sm font-medium tabular-nums text-text-primary">
                      {formatMoney(settlement.totalAmount, locale)}
                    </p>
                  </div>
                  <SettlementTransitionActions
                    id={settlement.id}
                    status={settlement.status}
                    ownBlocked={settlement.createdBy === viewerId && !isOwner}
                    total={settlement.totalAmount}
                    methods={methods}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {paidPeriods.length > 0 ? (
          <details className="group rounded-xl border border-border">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl px-4 text-sm font-semibold text-text-primary focus-ring">
              {tOlder("paidPeriods", { count: paidPeriods.length })}
            </summary>
            <ul className="flex flex-col border-t border-border">
              {paidPeriods.map((settlement) => (
                <li
                  key={settlement.id}
                  className="flex flex-col gap-1 border-b border-border-subtle px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text-primary">{teacherName(settlement.teacherId)}</p>
                    <p className="text-xs text-text-secondary">
                      {scope(settlement)}
                      {settlement.paidAt ? ` · ${tOlder("paidOn", { date: formatDate(settlement.paidAt, locale) })}` : null}
                      {" · "}
                      {tPaidWith("label")}: <PaidWithText parts={settlement.parts} />
                    </p>
                    {settlementMethods.has(settlement.id) ? (
                      <MethodRecord
                        method={settlementMethods.get(settlement.id)!}
                        methods={methods}
                        about={[teacherName(settlement.teacherId), scope(settlement)].join(" · ")}
                        timeZone={timeZone}
                        className="mt-1"
                        buttonClassName="w-full sm:w-fit sm:-ms-4"
                      />
                    ) : null}
                  </div>
                  <p className="text-sm font-medium tabular-nums text-text-primary">
                    {formatMoney(settlement.totalAmount, locale)}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
