import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { DateFilter } from "@/components/shared/date-filter";
import { FormMessage } from "@/components/shared/form-message";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { SoftLink } from "@/components/shared/soft-link";
import { UrlFilterForm } from "@/components/shared/url-filters";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { REPORT_LOCALES, type ReportLocale, type ReportPeriod } from "@/lib/parent-report";
import { dateKey } from "@/lib/scheduling";
import type { ReportQuery } from "@/lib/validation/parent-report";

/**
 * What every report page has around its paper (ADD4): the way back and Print,
 * which days, and which language. A5, and nothing of this comes out of the
 * printer. The days and the language are in the address, so Back works and the
 * comment somebody is typing stays.
 */
export async function ReportFrame({
  path,
  keep = {},
  query,
  period,
  today,
  lang,
  title,
  hint,
  backHref,
  backLabel,
  children,
}: {
  /** This page's own path, and what must stay in its address (a parent's child). */
  path: string;
  keep?: Record<string, string>;
  query: ReportQuery;
  period: ReportPeriod;
  today: Date;
  lang: ReportLocale;
  title: string;
  hint: string;
  backHref: string;
  backLabel: string;
  children: ReactNode;
}) {
  const t = await getTranslations("StudentReport");
  const dates: Record<string, string> = { range: query.range };
  for (const key of ["date", "from", "to"] as const) if (query[key]) dates[key] = query[key];
  const address = (more: Record<string, string>) => `${path}?${new URLSearchParams({ ...keep, ...more })}`;

  return (
    <>
      <style>{`@page { size: A5; margin: 9mm; }`}</style>
      <PrintToolbar title={title} hint={hint} printLabel={t("print")} backHref={backHref} backLabel={backLabel} />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-5 sm:px-8 print:block print:max-w-none print:p-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between print:hidden">
          <UrlFilterForm mode="replace">
            <DateFilter
              value={{ range: query.range, date: query.date ?? "", from: query.from ?? "", to: query.to ?? "" }}
              todayIso={dateKey(today)}
              resetHref={address({ lang })}
              presets={[
                { kind: "month", label: t("thisMonth") },
                { kind: "lastMonth", label: t("lastMonth") },
              ]}
            />
          </UrlFilterForm>
          <div className="flex flex-col gap-1.5">
            <span id="report-language" className="text-xs font-medium text-text-secondary">
              {t("language")}
            </span>
            <div role="group" aria-labelledby="report-language" className={SEGMENTED_GROUP}>
              {REPORT_LOCALES.map((value) => (
                <SoftLink
                  key={value}
                  href={address({ ...dates, lang: value })}
                  replace
                  prefetch={false}
                  lang={value}
                  aria-current={value === lang ? "true" : undefined}
                  className={segmentClass(value === lang)}
                >
                  {t(`languages.${value}`)}
                </SoftLink>
              ))}
            </div>
          </div>
        </div>
        {period.cut ? (
          <div className="print:hidden">
            <FormMessage tone={period.readable ? "info" : "warning"}>{t(period.readable ? `cut.${period.cut}` : "unreadable")}</FormMessage>
          </div>
        ) : null}
        {period.readable ? children : null}
      </div>
    </>
  );
}
