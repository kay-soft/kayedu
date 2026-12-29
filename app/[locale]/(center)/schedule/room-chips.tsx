"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import type { ScheduleText } from "@/app/[locale]/(center)/schedule/schedule-text";
import type { RoomSet } from "@/lib/schedule-week";
import { cn } from "@/lib/utils";

/**
 * The rooms free at one time, each a button that opens New session in it (or,
 * for who may not create one, only its name). The first few, then the rest: an
 * empty branch with twelve rooms is one line, not twelve.
 */
export function RoomChips({
  sets,
  time,
  text,
  first = 4,
  onPick,
}: {
  sets: readonly RoomSet[];
  /** Said with each room to a screen reader: "2:00 to 6:00 PM". */
  time: string;
  text: ScheduleText;
  first?: number;
  onPick: ((set: RoomSet) => void) | null;
}) {
  const t = useTranslations("Schedule.find");
  const [all, setAll] = useState(false);
  const shown = all || sets.length <= first + 1 ? sets : sets.slice(0, first);
  const chip = "inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border border-border px-2.5 text-start text-sm md:min-h-9";
  return (
    <ul className="flex flex-wrap gap-1.5">
      {shown.map((set) => {
        const words = (
          <span className="min-w-0 break-words">
            <span className="font-medium text-text-primary">{text.together(set.roomIds)}</span>{" "}
            <span className="text-xs whitespace-nowrap text-text-muted">{text.seats(set.capacity)}</span>
          </span>
        );
        return (
          <li key={set.roomIds.join()} className="max-w-full">
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(set)}
                aria-label={`${time}. ${text.together(set.roomIds)}. ${text.seats(set.capacity)}. ${t("addHere")}`}
                className={cn(chip, "group transition-ui focus-ring pressable hover:border-brand hover:bg-brand/10 active:bg-brand/10")}
              >
                <Plus aria-hidden className="size-3.5 shrink-0 text-text-muted group-hover:text-brand" />
                {words}
              </button>
            ) : (
              <span className={chip}>{words}</span>
            )}
          </li>
        );
      })}
      {shown.length < sets.length ? (
        <li>
          <button type="button" onClick={() => setAll(true)} className={cn(chip, "border-transparent font-medium text-brand transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active")}>
            {t("moreRooms", { count: sets.length - shown.length, formatted: text.number(sets.length - shown.length) })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}
