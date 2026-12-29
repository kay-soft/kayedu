"use client";

import {
  checkSlotConflictsAction,
  type SlotConflictCheckInput,
} from "@/app/[locale]/(center)/conflicts/actions";
import { useConflictConfirmation, type SlotConflictRefusal } from "@/components/shared/slot-conflicts";
import { useLiveAnswer } from "@/lib/ui/use-live-answer";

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
 *   `input` changes (advisory only — `null` input = nothing to check). Its
 *   answer shows only while `input` is what it was asked about (BUG2): a
 *   changed day, time, room or teacher clears it at once and asks again;
 * - the server's own refusal list (`refused`) when a submit came back with
 *   one, which wins while the preview has found nothing (it is authoritative
 *   for what was submitted) — pass the form's current answer
 *   (`useSlotAnswer`), never the raw action state;
 * - the confirmation tick, which resets whenever the list changes, so a tick
 *   given for one clash never silently covers a different one;
 * - `blocked`: whether the form's submit must stay disabled.
 */
export function useSlotConflicts(input: SlotConflictCheckInput | null, refused?: SlotConflictRefusal) {
  const { now } = useLiveAnswer(input, checkSlotConflictsAction, 400);
  return {
    ...useConflictConfirmation(now?.conflicts ?? [], now?.policy ?? "WARN", refused),
    /** R5 — the previewed date is a holiday (a non-blocking notice). */
    holiday: Boolean(now?.holiday),
  };
}
