import type { ReactNode } from "react";
import { CalendarSearch } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { Pagination } from "@/components/center/pagination";
import { DateFilter } from "@/components/shared/date-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { formatDayRange, formatNumber } from "@/lib/format";
import { SESSION_DATE_PRESETS, sessionDatesValue, type SessionDates } from "@/lib/validation/session-list";

/**
 * The date filter of a teacher's session list (BUG8, note 36; docs/04 §11.7,
 * §11.29): Latest — the bare address — Today, Next 30 days, and the calendar's
 * own from-to. A fragment inside the screen's filter form, like every use of it.
 */
export async function SessionDateFilter({
  dates,
  todayIso,
  resetHref,
}: {
  dates: SessionDates;
  todayIso: string;
  resetHref: string;
}) {
  const tPresets = await getTranslations("SessionList.presets");
  return (
    <DateFilter
      value={sessionDatesValue(dates)}
      todayIso={todayIso}
      resetHref={resetHref}
      presets={SESSION_DATE_PRESETS.map((kind) => ({ kind: kind === "latest" ? "" : kind, label: tPresets(kind) }))}
    />
  );
}

/**
 * How a teacher's session list reads (BUG8, note 36, D-BUG8-7): **Next
 * sessions**, then **Last sessions** — a handful of each — or, once days are
 * chosen, every session between them, oldest first and paged. `render` draws the
 * rows, so the teacher's own card and the workspace's keep their looks.
 */
export async function SessionListGroups<Entry>({
  list,
  dates,
  page,
  pageSize,
  range,
  buildHref,
  render,
  heading: Heading = "h2",
}: {
  list: { next: Entry[]; past: Entry[]; between: Entry[]; total: number };
  dates: SessionDates;
  page: number;
  pageSize: number;
  /** The days a from-to list covers, for its line; null when they start after they end (before the reader's history). */
  range: { from: Date; to: Date } | null;
  buildHref: (page: number) => string;
  render: (entries: Entry[]) => ReactNode;
  heading?: "h2" | "h3";
}) {
  const [t, locale] = await Promise.all([getTranslations("SessionList"), getLocale()]);
  if (dates.kind !== "latest") {
    return (
      <div className="flex flex-col gap-4">
        {list.total === 0 ? (
          <EmptyState icon={<CalendarSearch />} title={t("betweenEmpty")} description={t("betweenEmptyHint")} />
        ) : (
          <>
            <p className="text-sm text-text-secondary">
              {t("between", {
                count: list.total,
                countLabel: formatNumber(list.total, locale),
                range: range ? formatDayRange(range.from, range.to, locale) : "",
              })}
            </p>
            {render(list.between)}
          </>
        )}
        <Pagination page={page} pageSize={pageSize} total={list.total} buildHref={buildHref} />
      </div>
    );
  }
  if (list.next.length === 0 && list.past.length === 0) {
    return <EmptyState icon={<CalendarSearch />} title={t("empty")} description={t("emptyHint")} />;
  }
  const groups = [
    { key: "next", entries: list.next },
    { key: "past", entries: list.past },
  ] as const;
  return (
    <div className="flex flex-col gap-6">
      {groups.map(({ key, entries }) => (
        <section key={key} className="flex flex-col gap-3">
          <Heading className="text-sm font-semibold text-text-primary">{t(key)}</Heading>
          {entries.length === 0 ? <p className="text-sm text-text-secondary">{t(`${key}Empty`)}</p> : render(entries)}
        </section>
      ))}
    </div>
  );
}
