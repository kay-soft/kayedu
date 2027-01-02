import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { monthKey } from "@/lib/calendar";
import { formatMonthYear } from "@/lib/format";

/**
 * What a schedule no longer lists (UP1, D-UP1-6; docs/04 §11.14), under Past on
 * the student's page and the parent's: one button, and then one month at a time.
 * The arrows go to the next month that has a session, so a holiday is one step.
 * Nothing older, nothing shown.
 */
export async function EarlierSessions({
  month,
  older,
  newer,
  href,
  children,
}: {
  /** The open month's first day, or null while it is closed. */
  month: Date | null;
  /** The nearest month with a session on each side of what is shown. */
  older: Date | null;
  newer: Date | null;
  /** The page's own address with this month open ("YYYY-MM"), or closed (null). */
  href: (month: string | null) => string;
  /** The month's rows, newest first; none shows the empty text. */
  children: ReactNode[];
}) {
  const [t, locale] = await Promise.all([getTranslations("EarlierSessions"), getLocale()]);

  if (!month) {
    return older ? (
      <LinkButton soft href={href(monthKey(older))} className="w-full" data-earlier-open>
        <History className="size-4" aria-hidden />
        {t("title")}
      </LinkButton>
    ) : null;
  }

  return (
    <Card data-earlier>
      <CardHeader className="gap-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{t("title")}</CardTitle>
          <LinkButton soft href={href(null)} variant="ghost">
            {t("close")}
          </LinkButton>
        </div>
        <div className="flex items-center gap-2">
          {older ? (
            <LinkButton soft size="icon" href={href(monthKey(older))} aria-label={t("older", { month: formatMonthYear(older, locale) })}>
              {/* Older means "back": the arrow mirrors in RTL (docs/04 §7). */}
              <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
            </LinkButton>
          ) : (
            <span className="size-11 shrink-0 md:dense:size-10" aria-hidden />
          )}
          <h3 className="min-w-0 flex-1 text-center text-sm font-semibold text-text-primary" aria-live="polite">
            {formatMonthYear(month, locale)}
          </h3>
          {newer ? (
            <LinkButton soft size="icon" href={href(monthKey(newer))} aria-label={t("newer", { month: formatMonthYear(newer, locale) })}>
              <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden />
            </LinkButton>
          ) : (
            <span className="size-11 shrink-0 md:dense:size-10" aria-hidden />
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {children.length > 0 ? children : <EmptyState compact icon={<History />} title={t("empty")} />}
      </CardContent>
    </Card>
  );
}
