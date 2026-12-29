"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import type { ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { thingsToLookAt, type LookAt, type ScheduleDay } from "@/lib/schedule-week";

/** How many are shown before "Show all". */
const FIRST = 3;

/** **Things to look at** (BUG10): only when there is something, each with the way to the session it is about. */
export function ThingsToLookAt({ day, text }: { day: ScheduleDay; text: ScheduleText }) {
  const t = useTranslations("Schedule.lookAt");
  const [all, setAll] = useState(false);
  const things = thingsToLookAt(day);
  if (things.length === 0) return null;
  const shown = all || things.length <= FIRST + 1 ? things : things.slice(0, FIRST);
  const many = (thing: LookAt) => ({ count: thing.sessions.length, formatted: text.number(thing.sessions.length) });

  const sentence = (thing: LookAt): string => {
    switch (thing.kind) {
      case "room":
        return t("room", { ...many(thing), room: text.together(thing.roomIds), time: text.range(thing) });
      case "teacher":
        return t("teacher", { ...many(thing), name: thing.sessions[0]!.teacherName ?? "", time: text.range(thing) });
      case "noRoom":
        return t("noRoom", { time: text.range(thing.sessions[0]!) });
      case "hours":
        return t("hours", { time: text.range(thing.sessions[0]!) });
    }
  };

  return (
    <section aria-label={t("title")} className="rounded-xl border border-warning bg-warning-bg px-4 py-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-warning-fg">
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        {t("title")}
      </h3>
      <ul className="mt-1.5 flex flex-col gap-1 text-sm text-text-primary">
        {shown.map((thing) => (
          <li key={thing.key} className="flex flex-wrap items-baseline gap-x-2">
            <span className="tabular-nums">{sentence(thing)}</span>
            {thing.sessions.map((session) => (
              <Link
                key={session.id}
                href={ROUTES.centerSession(session.id)}
                prefetch={false}
                className="inline-flex min-h-11 items-center rounded-sm font-medium break-words underline underline-offset-4 focus-ring md:min-h-0"
              >
                <span dir="auto">{session.label}</span>
              </Link>
            ))}
          </li>
        ))}
      </ul>
      {shown.length < things.length ? (
        <button type="button" onClick={() => setAll(true)} className="mt-1 inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-warning-fg underline-offset-4 focus-ring hover:underline md:min-h-8">
          {t("all", { count: things.length, formatted: text.number(things.length) })}
        </button>
      ) : null}
    </section>
  );
}
