import type { getTranslations } from "next-intl/server";

import type { DayHours } from "@/lib/branch-hours";
import { formatTimeRange } from "@/lib/format";

type HoursTranslator = Awaited<ReturnType<typeof getTranslations<"BranchHours">>>;

/** "Open today 10:00 AM – 10:00 PM" / "Closed today" (AA14, U2) — the branch page and the staff header. */
export function dayHoursText(hours: DayHours, t: HoursTranslator, locale: string): string {
  return hours.closed || !hours.opensAt || !hours.closesAt
    ? t("closedToday")
    : t("openToday", { hours: formatTimeRange(hours.opensAt, hours.closesAt, locale) });
}
