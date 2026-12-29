import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { BillingStanding, BillingStatus } from "@/lib/billing";
import { formatDay } from "@/lib/format";
import { dayMarker } from "@/lib/scheduling";

/**
 * A payer's status (Y21, D-Y21). The colours follow the fixed semantics
 * (docs/04 §2): paid up green; due soon blue (upcoming); due amber (pending);
 * overdue red; no plan neutral. The status is always a word, never colour
 * alone. A center on its free trial says so while nothing is due (D-SUB-11).
 */
const STATUS_VARIANT: Record<BillingStatus | "NO_PLAN", "success" | "info" | "warning" | "danger" | "neutral"> = {
  PAID_UP: "success",
  DUE_SOON: "info",
  DUE: "warning",
  OVERDUE: "danger",
  NO_PLAN: "neutral",
};

export function BillingStatusBadge({ standing, trial = false }: { standing: BillingStanding | null; trial?: boolean }) {
  const t = useTranslations("AdminBilling.status");
  const status = standing?.status ?? "NO_PLAN";
  if (trial) return <Badge variant="info">{t("TRIAL")}</Badge>;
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
