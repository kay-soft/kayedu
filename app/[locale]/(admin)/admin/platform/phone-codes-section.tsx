import { MessageCircle, MessageCircleOff, MessageCircleX, ReceiptText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { PauseCodesButton } from "@/app/[locale]/(admin)/admin/platform/pause-codes-button";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageSection } from "@/components/shared/page-section";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Card, CardContent } from "@/components/ui/card";
import { phoneCodeSender } from "@/lib/auth/phone-verification";
import type { PhoneCodeTracker } from "@/lib/db/phone-code-gate";
import { formatDateTime, formatDay, formatNumber, formatUsd } from "@/lib/format";
import { PHONE_CODE_COST_USD } from "@/lib/phone-code/cost";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { cn } from "@/lib/utils";

/** Green has nothing to say here: the bar is the brand's, amber from 80 % and red once nothing is left. */
function barTone(percent: number): string {
  if (percent >= 100) return "bg-danger";
  return percent >= 80 ? "bg-warning" : "bg-brand/60";
}

/**
 * **WhatsApp codes** (GO2; FIX2, D-FIX2-7): how much of today's limit is used
 * and for what, what was refused and why, when the count starts again, the last
 * 30 days, about what it cost — and the switch that stops them all. Counts only:
 * never a number, never an account. Not shown where codes were never on.
 */
export async function PhoneCodesSection({ codes }: { codes: PhoneCodeTracker }) {
  const sender = phoneCodeSender();
  if (!sender && !codes.pausedAt && codes.days.every((day) => day.codes === 0 && day.failed === 0)) return null;

  const [locale, t] = await Promise.all([getLocale(), getTranslations("AdminPlatform.phoneCodes")]);
  const n = (value: number) => formatNumber(value, locale);
  const when = (value: Date) => formatDateTime(value, locale, DEFAULT_TIMEZONE);
  const percent = Math.min(100, (codes.used / codes.limit) * 100);
  const month = codes.days.reduce((sum, day) => sum + day.codes, 0);
  const failedMonth = codes.days.reduce((sum, day) => sum + day.failed, 0);
  const refused = codes.refused.reduce((sum, row) => sum + row.count, 0);
  const peak = Math.max(1, ...codes.days.map((day) => day.codes));

  return (
    <PageSection
      id="phone-codes"
      title={t("title")}
      description={t("description")}
      action={sender || codes.pausedAt ? <PauseCodesButton paused={codes.pausedAt !== null} /> : undefined}
    >
      <div className="flex flex-col gap-4">
        {codes.pausedAt ? <FormMessage tone="warning">{t("paused", { when: when(codes.pausedAt) })}</FormMessage> : null}
        {sender && sender !== "meta" ? <FormMessage tone="info">{t("testMode")}</FormMessage> : null}
        <Card>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="text-sm font-semibold text-text-primary">{t("today", { used: n(codes.used), limit: n(codes.limit) })}</h3>
              <span className="text-sm text-text-secondary">{t("startsAgain", { when: when(codes.startsAgainAt) })}</span>
            </div>
            <span aria-hidden className="h-3 overflow-hidden rounded-full bg-surface-hover">
              <span className={cn("block h-full rounded-full", barTone(percent))} style={{ width: `${percent}%` }} />
            </span>
            <p className="text-sm text-text-secondary">{t("reserve", { limit: n(codes.confirmLimit), reserve: n(codes.limit - codes.confirmLimit) })}</p>
          </CardContent>
        </Card>
        <StatGrid count={4} dense>
          <StatCard label={t("confirm")} value={n(codes.confirm)} icon={<MessageCircle className="size-4" />} />
          <StatCard label={t("reset")} value={n(codes.reset)} icon={<MessageCircle className="size-4" />} />
          <StatCard label={t("failed")} value={n(codes.failed)} hint={t("failedHint")} icon={<MessageCircleX className="size-4" />} />
          <StatCard
            label={t("cost")}
            value={formatUsd(codes.paidToday * PHONE_CODE_COST_USD, locale)}
            hint={t("costHint", { month: formatUsd(codes.paidMonth * PHONE_CODE_COST_USD, locale) })}
            icon={<ReceiptText className="size-4" />}
          />
        </StatGrid>
        <Card>
          <CardContent className="flex flex-col gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
              <MessageCircleOff className="size-4 text-text-secondary" aria-hidden />
              {t("refused.title", { count: n(refused) })}
            </h3>
            {refused === 0 ? (
              <p className="text-sm text-text-secondary">{t("refused.none")}</p>
            ) : (
              <dl className="flex flex-col divide-y divide-border">
                {codes.refused.map((row) => (
                  <div key={row.reason} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <dt className="min-w-0 text-text-secondary">{t(`refused.${row.reason}`)}</dt>
                    <dd className="font-medium tabular-nums text-text-primary">{n(row.count)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <details>
              <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-medium text-text-primary">
                {t("month", { count: n(month), failed: n(failedMonth) })}
              </summary>
              <ul className="flex flex-col divide-y divide-border border-t border-border">
                {codes.days.map((row) => (
                  <li key={row.day.toISOString()} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-3 py-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
                    <span className="text-sm text-text-secondary">{formatDay(row.day, locale)}</span>
                    <span aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-hover">
                      <span className="block h-full rounded-full bg-brand/60" style={{ width: `${(row.codes / peak) * 100}%` }} />
                    </span>
                    <span className="flex flex-col text-end text-sm font-medium whitespace-nowrap tabular-nums text-text-primary">
                      {n(row.codes)}
                      {row.failed > 0 ? <span className="text-xs font-normal text-text-secondary">{t("dayFailed", { count: n(row.failed) })}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </CardContent>
        </Card>
        <div className="flex justify-end">
          <LinkButton href={ROUTES.adminLimits} variant="outline" className="w-full sm:w-auto">
            {t("openLimits")}
          </LinkButton>
        </div>
      </div>
    </PageSection>
  );
}
