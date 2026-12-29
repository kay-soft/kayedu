import { Building2, Check, Mail, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { LinkButton } from "@/components/shared/link-button";
import { Badge } from "@/components/ui/badge";
import { formatMoney, formatNumber } from "@/lib/format";
import { FREE_MONTHS, PREMIUM_WORKSPACES, plansFor, type PlanAudience } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";

const INCLUDED = {
  center: ["everything", "people", "free"],
  premium: ["assessments", "assistants", "workspaces"],
} as const satisfies Record<PlanAudience, readonly string[]>;

/**
 * The packages of `lib/plans.ts` (BUG6, D-BUG6-1), as two cards: what is
 * included, then one row for each length with its price and "Contact KayEdu to
 * buy", which opens the contact form with that package chosen. There is no
 * online payment.
 */
export function PlanCards() {
  const t = useTranslations("Landing.plans");
  const locale = useLocale();

  return (
    <ul className="reveal-on-scroll grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      {(["center", "premium"] as const).map((audience) => {
        const Icon = audience === "center" ? Building2 : Sparkles;
        return (
          <li key={audience} className="flex h-full flex-col gap-5 rounded-xl border border-border bg-surface p-5 shadow-card" data-plan-audience={audience}>
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Icon aria-hidden className="size-5" />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-text-primary">
                  {t(`${audience}.title`)}
                  {FREE_MONTHS[audience] > 0 ? <Badge variant="success">{t("firstMonthFree")}</Badge> : null}
                </h3>
                <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`${audience}.lead`)}</p>
              </div>
            </div>
            <ul className="flex flex-col gap-2">
              {INCLUDED[audience].map((key) => (
                <li key={key} className="flex items-start gap-2 text-sm text-text-secondary">
                  <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
                  <span>
                    {t(`${audience}.included.${key}`, {
                      workspaces: formatNumber(PREMIUM_WORKSPACES.standard, locale),
                      yearly: formatNumber(PREMIUM_WORKSPACES.yearly, locale),
                    })}
                  </span>
                </li>
              ))}
            </ul>
            <ul className="mt-auto flex flex-col gap-3">
              {plansFor(audience).map((plan) => (
                <li
                  key={plan.key}
                  data-plan={plan.key}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium text-text-secondary">{t("months", { count: plan.months })}</span>
                    <span className="text-xl font-bold text-text-primary tabular-nums">{formatMoney(plan.price, locale)}</span>
                  </div>
                  <LinkButton
                    href={ROUTES.contactAbout(plan.key)}
                    className="w-full sm:w-auto"
                    aria-label={t("buyLabel", { plan: t(`${audience}.title`), months: t("months", { count: plan.months }) })}
                  >
                    <Mail className="size-4" aria-hidden />
                    {t("buy")}
                  </LinkButton>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
