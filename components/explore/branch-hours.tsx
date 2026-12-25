import { ChevronDown, Clock } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { HOURS_WEEK_ORDER, weekdayOf, type BranchHoursView, type DayHours } from "@/lib/branch-hours";
import { dayHoursText } from "@/lib/branch-hours-text";
import { formatDay, formatTimeRange } from "@/lib/format";
import { dayMarker } from "@/lib/scheduling";
import { cn } from "@/lib/utils";

/**
 * A branch's opening hours (AA14, U2) on its Explore and Discover pages:
 * today's line, and the week with the coming special days behind "All hours".
 * Days and times only — a special day's note stays with the staff. Renders
 * nothing when the branch has set no hours.
 */
export async function BranchHours({ hours }: { hours: BranchHoursView | null }) {
  if (!hours) return null;
  const [t, tDays, locale] = await Promise.all([getTranslations("BranchHours"), getTranslations("Classes"), getLocale()]);
  const dayNames = tDays.raw("dayNames") as string[];
  const text = (day: DayHours) =>
    day.closed || !day.opensAt || !day.closesAt ? t("closed") : formatTimeRange(day.opensAt, day.closesAt, locale);
  const byDay = new Map(hours.weekly.map((row) => [row.dayOfWeek, row]));
  const week = HOURS_WEEK_ORDER.flatMap((day) => {
    const row = byDay.get(day);
    return row ? [{ day, row }] : [];
  });

  return (
    <details className="group w-full max-w-md rounded-xl border border-border bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2 text-sm text-text-secondary focus-ring [&::-webkit-details-marker]:hidden">
        <Clock className="size-4 shrink-0 text-text-muted" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{hours.today ? dayHoursText(hours.today, t, locale) : t("title")}</span>
        <span className="text-xs font-medium text-brand">{t("all")}</span>
        <ChevronDown className="size-4 shrink-0 text-text-muted transition-ui group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-4 border-t border-border-subtle px-4 py-3">
        {week.length > 0 ? (
          <dl className="flex flex-col gap-1.5 text-sm">
            {week.map(({ day, row }) => {
              const isToday = day === weekdayOf(hours.day);
              return (
                <div
                  key={day}
                  className={cn("flex items-baseline justify-between gap-3", isToday ? "font-medium text-text-primary" : "text-text-secondary")}
                >
                  <dt>{dayNames[day]}</dt>
                  <dd className="tabular-nums">{text(row)}</dd>
                </div>
              );
            })}
          </dl>
        ) : null}
        {hours.upcoming.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-medium text-text-secondary">{t("special")}</p>
            <dl className="flex flex-col gap-1.5 text-sm text-text-secondary">
              {hours.upcoming.map((row) => (
                <div key={row.date} className="flex items-baseline justify-between gap-3">
                  <dt>{formatDay(dayMarker(row.date), locale)}</dt>
                  <dd className="tabular-nums">{text(row)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </div>
    </details>
  );
}
