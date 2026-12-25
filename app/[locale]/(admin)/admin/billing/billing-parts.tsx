import { useLocale, useTranslations } from "next-intl";

import { VoidPaymentButton } from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { Ltr } from "@/components/shared/ltr";
import { Badge } from "@/components/ui/badge";
import type { BillingStanding, BillingStatus } from "@/lib/billing";
import type { PlatformPaymentRow } from "@/lib/db/billing";
import { formatDateTime, formatDay, formatMoney } from "@/lib/format";
import { DEFAULT_TIMEZONE, dayMarker } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { displayName } from "@/lib/person-name";

/**
 * Shared pieces of the billing pages (Y21, D-Y21). The status colours follow
 * the fixed semantics (docs/04 §2): paid up green; due soon blue (upcoming);
 * due amber (pending); overdue red; no plan neutral. The status is always a
 * word, never colour alone.
 */
const STATUS_VARIANT: Record<BillingStatus | "NO_PLAN", "success" | "info" | "warning" | "danger" | "neutral"> = {
  PAID_UP: "success",
  DUE_SOON: "info",
  DUE: "warning",
  OVERDUE: "danger",
  NO_PLAN: "neutral",
};

export function BillingStatusBadge({ standing }: { standing: BillingStanding | null }) {
  const t = useTranslations("AdminBilling.status");
  const status = standing?.status ?? "NO_PLAN";
  return <Badge variant={STATUS_VARIANT[status]}>{t(status)}</Badge>;
}

/** "in 4 days" / "today" / "8 days ago" — beside a due day. */
export function DueDistance({ standing }: { standing: BillingStanding }) {
  const t = useTranslations("AdminBilling");
  const days = standing.daysUntilDue;
  return (
    <span className="text-xs text-text-muted">
      {days === 0 ? t("dueToday") : days > 0 ? t("dueIn", { count: days }) : t("dueAgo", { count: -days })}
    </span>
  );
}

export function billingDayLabel(value: string, locale: string): string {
  return formatDay(dayMarker(value), locale);
}

/**
 * A payer's payment history, newest period first: each payment's period,
 * amount, method and reference, the day paid, who recorded it; a voided one
 * struck through with its reason, who and when. Void on the live ones.
 * Cards below md, a row from md (docs/04 §6).
 */
export function PaymentHistory({ payments, premium }: { payments: PlatformPaymentRow[]; premium: boolean }) {
  const t = useTranslations("AdminBilling.history");
  const tMethod = useTranslations("AdminBilling.methods");
  const locale = useLocale();
  if (payments.length === 0) return <p className="text-sm text-text-muted">{t("empty")}</p>;
  return (
    <ul className="flex flex-col gap-3 md:gap-0">
      <li aria-hidden className="hidden items-center gap-4 border-b border-border px-2 pb-2 text-xs font-medium text-text-muted md:flex">
        <span className="min-w-0 flex-[1.4]">{t("period")}</span>
        <span className="w-32 shrink-0 text-end">{t("amount")}</span>
        <span className="min-w-0 flex-1">{t("method")}</span>
        <span className="min-w-0 flex-1">{t("recorded")}</span>
        <span className="w-28 shrink-0" />
      </li>
      {payments.map((payment) => {
        const voided = payment.voidedAt !== null;
        return (
          <li
            key={payment.id}
            className="flex flex-col gap-2 rounded-xl border border-border p-3 md:flex-row md:items-center md:gap-4 md:rounded-none md:border-0 md:border-b md:px-2 md:py-3"
          >
            <div className="flex min-w-0 flex-col gap-1 md:flex-[1.4]">
              <span className={cn("text-sm font-medium text-text-primary", voided && "text-text-muted line-through")}>
                {t("periodValue", { from: billingDayLabel(payment.periodFrom, locale), to: billingDayLabel(payment.periodTo, locale) })}
              </span>
              {voided ? (
                <span className="flex flex-col gap-1">
                  <Badge variant="danger">{t("voided")}</Badge>
                  <span className="text-xs text-text-secondary">
                    {t("voidedBy", {
                      name: payment.voidedBy ? displayName(payment.voidedBy, locale) : "—",
                      date: formatDateTime(payment.voidedAt!, locale, DEFAULT_TIMEZONE),
                    })}
                  </span>
                  <span className="text-xs break-words text-text-secondary"><bdi>“{payment.voidReason}”</bdi></span>
                </span>
              ) : null}
            </div>
            <div className="flex items-baseline justify-between gap-2 md:w-32 md:shrink-0 md:justify-end">
              <span className="text-xs text-text-secondary md:sr-only">{t("amount")}</span>
              <span className={cn("text-sm font-semibold tabular-nums", voided ? "text-text-muted line-through" : "text-text-primary")}>
                {formatMoney(payment.amount, locale, { fixed: true })}
              </span>
            </div>
            <div className="flex min-w-0 flex-col md:flex-1">
              <span className="text-xs text-text-secondary md:sr-only">{t("method")}</span>
              <span className="text-sm text-text-secondary">{tMethod(payment.method)}</span>
              {payment.reference ? (
                <span className="truncate text-xs text-text-muted">
                  <Ltr>{payment.reference}</Ltr>
                </span>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-col md:flex-1">
              <span className="text-xs text-text-secondary md:sr-only">{t("recorded")}</span>
              <span className="text-sm text-text-secondary">{t("paidOn", { date: billingDayLabel(payment.paidAt, locale) })}</span>
              <span className="text-xs text-text-muted">{t("recordedBy", { name: displayName(payment.recordedBy, locale) })}</span>
            </div>
            <div className="md:flex md:w-28 md:shrink-0 md:justify-end">
              {voided ? null : <VoidPaymentButton paymentId={payment.id} amount={payment.amount} premium={premium} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
