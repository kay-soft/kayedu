import { Paperclip, ReceiptText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { VoidPaymentButton } from "@/app/[locale]/(admin)/admin/billing/billing-dialogs";
import { BillingStatusBadge, DueDistance, billingDayLabel } from "@/app/[locale]/(admin)/admin/billing/billing-status";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { Badge } from "@/components/ui/badge";
import { receiptNumber } from "@/lib/billing";
import type { PlatformPaymentRow } from "@/lib/db/billing";
import { formatDateTime, formatMoney } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { displayName } from "@/lib/person-name";

export { BillingStatusBadge, DueDistance, billingDayLabel };

/**
 * A payer's payment history, newest period first: each payment's period,
 * amount, method and reference, the day paid, who recorded it; a voided one
 * struck through with its reason, who and when. Its receipt and what is kept with
 * it are one press away (D-SUB-7, D-SUB-8). Void on the live ones.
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
        <span className="w-56 shrink-0" />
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
              {payment.proofs > 0 ? (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                  <Paperclip className="size-3" aria-hidden />
                  {t("kept", { count: payment.proofs })}
                </span>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-col md:flex-1">
              <span className="text-xs text-text-secondary md:sr-only">{t("recorded")}</span>
              <span className="text-sm text-text-secondary">{t("paidOn", { date: billingDayLabel(payment.paidAt, locale) })}</span>
              <span className="text-xs text-text-muted">{t("recordedBy", { name: displayName(payment.recordedBy, locale) })}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 md:flex md:w-56 md:shrink-0 md:justify-end">
              <LinkButton href={ROUTES.adminBillingPayment(payment.id)} className="w-full md:h-10 md:w-auto" aria-label={t("openReceipt", { number: receiptNumber(payment.receiptNo) })}>
                <ReceiptText className="size-4" aria-hidden />
                {t("receipt")}
              </LinkButton>
              {voided ? null : <VoidPaymentButton paymentId={payment.id} amount={payment.amount} premium={premium} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
