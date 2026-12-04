"use client";

import { useEffect, useRef, useState } from "react";

import {
  checkBusyTimesAction,
  type BusyTimesInput,
  type BusyTimesResult,
} from "@/app/[locale]/(center)/conflicts/actions";

const EMPTY: BusyTimesResult = { intervals: [], byDay: [] };

/**
 * Y5 (docs/04 §11.15) — the busy windows a form's time picker marks, read
 * through `checkBusyTimesAction` (debounced, advisory, like
 * `useSlotConflicts`). `null` input = the form does not know the room set /
 * teacher and the date or period yet: nothing is marked.
 */
export function useBusyTimes(input: BusyTimesInput | null): BusyTimesResult {
  const [result, setResult] = useState<BusyTimesResult>(EMPTY);
  const request = useRef(0);
  const inputKey = input ? JSON.stringify(input) : null;

  useEffect(() => {
    if (!inputKey) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      checkBusyTimesAction(JSON.parse(inputKey) as BusyTimesInput)
        .then((next) => {
          if (id === request.current) setResult(next);
        })
        .catch(() => {
          // Advisory only — no marks is never a block.
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [inputKey]);

  return inputKey ? result : EMPTY;
}
