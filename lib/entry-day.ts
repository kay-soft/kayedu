import { formatLongDay, formatWeekday } from "@/lib/format";
import { saysWeekday } from "@/lib/required-entry";

/** ADD5: the day of the session something is needed for — "Sunday" while that is unmistakable, else "Sunday, January 3". */
export function entryDay(date: Date, today: Date, locale: string): string {
  return saysWeekday(date, today) ? formatWeekday(date.getUTCDay(), locale) : formatLongDay(date, locale);
}
