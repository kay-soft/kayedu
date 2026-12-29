"use client";

import {
  checkBusyTimesAction,
  type BusyTimesInput,
  type BusyTimesResult,
} from "@/app/[locale]/(center)/conflicts/actions";
import { useLiveAnswer } from "@/lib/ui/use-live-answer";

const EMPTY: BusyTimesResult = { intervals: [], byDay: [] };

/**
 * Y5 (docs/04 §11.15) — the busy windows a form's time picker marks, read
 * through `checkBusyTimesAction` (debounced, advisory, like
 * `useSlotConflicts`). `null` input = the form does not know the room set /
 * teacher and the date or period yet: nothing is marked. Nor is it while a
 * changed day, room or teacher is being asked about (BUG2).
 */
export function useBusyTimes(input: BusyTimesInput | null): BusyTimesResult {
  return useLiveAnswer(input, checkBusyTimesAction, 300).now ?? EMPTY;
}
