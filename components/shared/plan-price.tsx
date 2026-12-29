import { BadgePercent } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import { planOffer, type PlanPackage, type Plans } from "@/lib/plans";
import { cn } from "@/lib/utils";

/**
 * A package's length and price (D-SUB-2), the same on the website and in
 * KayEdu's admin. A package that costs less than its months one by one shows
 * that full price crossed out, its own in green, and the offer in words: "1
 * month free" when the saving is whole months, else "Save EGP 280". All of it is
 * worked out from the prices (`planOffer`), so a new price rewrites it.
 *
 * `price` shows another price than the package's own (one being typed).
 */
export function PlanPrice({ plan, plans, price = plan.price, size = "lg" }: { plan: PlanPackage; plans: Plans; price?: number; size?: "lg" | "sm" }) {
  const t = useTranslations("PlanPrice");
  const locale = useLocale();
  const offer = planOffer(plans, plan.audience, plan.months, price);
  const figure = size === "lg" ? "text-2xl" : "text-lg";

  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-secondary">
        {t("months", { count: plan.months })}
        {offer.saving > 0 ? (
          <Badge variant="success">
            <BadgePercent aria-hidden />
            {offer.freeMonths > 0 ? t("freeMonths", { count: offer.freeMonths }) : t("save", { amount: formatMoney(offer.saving, locale) })}
          </Badge>
        ) : null}
      </span>
      {offer.saving > 0 ? (
        <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <s className={cn("text-text-secondary", size === "lg" ? "text-base" : "text-sm")}>
            <span className="sr-only">{t("before")} </span>
            {formatMoney(offer.full, locale)}
          </s>
          <span className={cn("font-bold text-success-fg", figure)}>
            <span className="sr-only">{t("now")} </span>
            {formatMoney(price, locale)}
          </span>
        </span>
      ) : (
        <span className={cn("font-bold text-text-primary tabular-nums", figure)}>{formatMoney(price, locale)}</span>
      )}
    </span>
  );
}
