"use client";

import { useEffect, useRef, useState } from "react";

import {
  checkSlotConflictsAction,
  type SlotConflictCheckInput,
} from "@/app/[locale]/(center)/conflicts/actions";
import { useConflictConfirmation, type SlotConflictRefusal } from "@/components/shared/slot-conflicts";
import type { SlotConflictInfo } from "@/lib/scheduling";

/**
 * The branch's slot-conflict state (R3). `SlotConflictNotice` itself — the
 * one presentation of a double-booking (docs/04 §11.12) — and the tick
 * logic live in `components/shared/slot-conflicts.tsx` since Z-FIX2
 * (D-Z-FIX2), which imports no Server Action; this module adds the branch's
 * live preview and re-exports the notice, so a branch form imports both
 * from here as before.
 */
export { SlotConflictNotice } from "@/components/shared/slot-conflicts";

/**
 * The conflict state a branch slot form needs (R3):
 * - a **debounced live preview** through `checkSlotConflictsAction` while
 *   `input` changes (advisory only — `null` input = nothing to check);
 * - the server's own refusal list (`refused`) when a submit came back with
 *   one, which wins while the preview has found nothing (it is authoritative
 *   for what was submitted);
 * - the confirmation tick, which resets whenever the list changes, so a tick
 *   given for one clash never silently covers a different one;
 * - `blocked`: whether the form's submit must stay disabled.
 */
export function useSlotConflicts(input: SlotConflictCheckInput | null, refused?: SlotConflictRefusal) {
  const [preview, setPreview] = useState<{
    conflicts: SlotConflictInfo[];
    policy: "WARN" | "DENY";
    holiday?: boolean;
  }>({
    conflicts: [],
    policy: "WARN",
  });
  const request = useRef(0);
  const inputKey = input ? JSON.stringify(input) : null;

  useEffect(() => {
    if (!inputKey) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      checkSlotConflictsAction(JSON.parse(inputKey) as SlotConflictCheckInput)
        .then((result) => {
          if (id === request.current) setPreview(result);
        })
        .catch(() => {
          // Advisory only — a failed preview leaves the server check in charge.
        });
    }, 400);
    return () => clearTimeout(timer);
  }, [inputKey]);

  const previewConflicts = inputKey ? preview.conflicts : [];
  return {
    ...useConflictConfirmation(previewConflicts, preview.policy, refused),
    /** R5 — the previewed date is a holiday (a non-blocking notice). */
    holiday: Boolean(inputKey && preview.holiday),
  };
}
