import { DoorOpen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import type { RequiredFor } from "@/lib/db/required-entry";
import { entryDay } from "@/lib/entry-day";
import { saysWeekday } from "@/lib/required-entry";
import { todayInTimezone } from "@/lib/scheduling";

/**
 * ADD5 (D-ADD5-10) — "Required to enter Sunday's session", on a student's own
 * homework or exam and on a parent's copy of it. `undefined`: it is not required
 * of them, or that session is over; `null`: the class has no next session yet.
 */
export async function RequiredToEnter({ session, timeZone, now }: { session: RequiredFor | undefined; timeZone: string; now: Date }) {
  if (session === undefined) return null;
  const t = await getTranslations("RequiredEntry");
  const locale = await getLocale();
  const today = todayInTimezone(timeZone, now);
  return (
    <span className="flex items-start gap-1.5 text-xs font-medium text-warning-fg" data-required-to-enter>
      <DoorOpen className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {session === null
          ? t("forNext")
          : t(saysWeekday(session.date, today) ? "forWeekday" : "forDate", { day: entryDay(session.date, today, locale) })}
      </span>
    </span>
  );
}
