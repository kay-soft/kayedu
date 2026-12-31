import { Building2, Check, GraduationCap, type LucideIcon, Mail, Presentation, Sparkles, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { LinkButton } from "@/components/shared/link-button";
import { PlanPrice } from "@/components/shared/plan-price";
import { Badge } from "@/components/ui/badge";
import { formatNumber } from "@/lib/format";
import { PREMIUM_WORKSPACES, plansFor, type PlanAudience, type Plans } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";

const INCLUDED = {
  center: ["desk", "money", "teachers", "timetable", "reports", "staff", "people"],
  premium: ["assessments", "marking", "assistants", "workspaces", "students", "workbooks", "privateStudents"],
} as const satisfies Record<PlanAudience, readonly string[]>;

/** Who pays KayEdu nothing, and what each of them gets. */
const FREE_ROLES = [
  { role: "teacher", icon: Presentation, gets: ["sessions", "students", "earnings", "requests", "notes"] },
  { role: "student", icon: GraduationCap, gets: ["find", "book", "timetable", "exams", "progress"] },
  { role: "guardian", icon: Users, gets: ["timetable", "attendance", "payments", "exams", "children"] },
] as const satisfies readonly { role: string; icon: LucideIcon; gets: readonly string[] }[];

function Benefit({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm leading-relaxed text-text-secondary">
      <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

/**
 * The packages at the prices in force (BUG6, D-BUG6-1; D-SUB-1), as two cards: what is
 * included, then one row for each length with its price and "Contact KayEdu to
 * buy", which opens the contact form with that package chosen. There is no
 * online payment.
 */
export function PlanCards({ plans }: { plans: Plans }) {
  const t = useTranslations("Landing.plans");
  const locale = useLocale();

  return (
    <ul className="reveal-on-scroll grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      {(["center", "premium"] as const).map((audience) => {
        const Icon = audience === "center" ? Building2 : Sparkles;
        return (
          <li key={audience} id={`plans-${audience}`} className="flex h-full scroll-mt-4 flex-col gap-5 rounded-xl border border-border bg-surface p-5 shadow-card" data-plan-audience={audience}>
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Icon aria-hidden className="size-5" />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="text-lg font-semibold text-text-primary">{t(`${audience}.title`)}</h3>
                <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t(`${audience}.lead`)}</p>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <p className="text-sm font-semibold text-text-primary">{t(`${audience}.includedTitle`)}</p>
              <ul className="flex flex-col gap-2">
                {INCLUDED[audience].map((key) => (
                  <Benefit key={key}>
                    {t(`${audience}.included.${key}`, {
                      workspaces: formatNumber(PREMIUM_WORKSPACES.standard, locale),
                      yearly: formatNumber(PREMIUM_WORKSPACES.yearly, locale),
                    })}
                  </Benefit>
                ))}
              </ul>
            </div>
            <ul className="mt-auto flex flex-col gap-3">
              {plansFor(plans, audience).map((plan) => (
                <li
                  key={plan.key}
                  data-plan={plan.key}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <PlanPrice plan={plan} plans={plans} />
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

/** What a teacher, a student and a parent get for nothing: one card each. */
export function FreeRoles() {
  const t = useTranslations("Landing.plans.free");

  return (
    <div className="reveal-on-scroll flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold text-text-primary">{t("title")}</h3>
        <p className="text-sm leading-relaxed text-pretty text-text-secondary">{t("lead")}</p>
      </div>
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {FREE_ROLES.map(({ role, icon: Icon, gets }) => (
          <li key={role} className="flex flex-col gap-4 rounded-xl border border-border bg-canvas p-5" data-free-role={role}>
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Icon aria-hidden className="size-5" />
              </span>
              <h4 className="flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold text-text-primary">
                {t(`${role}.title`)}
                <Badge variant="success">{t("badge")}</Badge>
              </h4>
            </div>
            <ul className="flex flex-col gap-2">
              {gets.map((key) => (
                <Benefit key={key}>{t(`${role}.gets.${key}`)}</Benefit>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
