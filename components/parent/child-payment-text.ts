import type { getTranslations } from "next-intl/server";

import type { ChildPayment } from "@/lib/db/child-money";
import { formatMoney } from "@/lib/format";

type ParentTranslator = Awaited<ReturnType<typeof getTranslations<"ParentPortal">>>;

const KEY = { PAID: "money.paid", REFUNDED: "money.refunded", VOIDED: "money.voided" } as const;

/** "Paid EGP 100", "EGP 100 · Refunded", "EGP 100 · Voided" (AA14, A2) — the parent's schedule and calendar. */
export function childPaymentText(payment: ChildPayment, t: ParentTranslator, locale: string): string {
  return t(KEY[payment.state], { amount: formatMoney(payment.amount, locale) });
}
