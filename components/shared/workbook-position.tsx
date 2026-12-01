import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { formatMoney, formatNumber } from "@/lib/format";

/**
 * The teacher's position on a workbook (Y13, D-Y13 item 1; docs/04 §11.44):
 * teacher shares of non-voided sales − what the branch paid them. Positive
 * is **Owed** (amber, pending), negative is **Paid ahead** (blue, the branch
 * advanced money), zero is **Settled** (neutral). Shared by the centre list,
 * a workbook's page and the teacher's portal, which phrase it from their own
 * side (`perspective`).
 */
export function WorkbookPositionBadge({
  position,
  perspective = "branch",
}: {
  position: number;
  perspective?: "branch" | "teacher";
}) {
  const t = useTranslations("Workbooks.position");
  const locale = useLocale();
  const amount = formatMoney(Math.abs(position), locale);
  if (position > 0) {
    return <Badge variant="warning">{t(perspective === "teacher" ? "owedToYou" : "owed", { amount })}</Badge>;
  }
  if (position < 0) {
    return <Badge variant="info">{t(perspective === "teacher" ? "paidAheadToYou" : "paidAhead", { amount })}</Badge>;
  }
  return <Badge variant="neutral">{t("settled")}</Badge>;
}

/** "15%" or "EGP 10.00 per copy" — the branch's cut as configured. */
export function WorkbookCutLabel({ type, value }: { type: "FIXED" | "PERCENTAGE"; value: number }) {
  const t = useTranslations("Workbooks.cut");
  const locale = useLocale();
  return (
    <>{type === "PERCENTAGE" ? t("percent", { value: formatNumber(value, locale) }) : t("fixed", { amount: formatMoney(value, locale) })}</>
  );
}
