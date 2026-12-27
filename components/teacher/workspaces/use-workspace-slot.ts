"use client";

import { previewWorkspaceSlotAction } from "@/app/[locale]/(teacher)/teacher/workspaces/slot-preview-action";
import { useOwnOverlapConfirmation } from "@/components/shared/own-schedule-notice";
import { useConflictConfirmation } from "@/components/shared/slot-conflicts";
import { useSlotAnswer } from "@/components/shared/slot-question";
import type { WorkspaceSlotQuestion } from "@/lib/db/workspace-slot-preview";
import { useLiveAnswer } from "@/lib/ui/use-live-answer";
import type { WorkspaceActionState } from "@/lib/validation/workspaces";

/**
 * BUG2 (note 4) — everything a workspace form warns about, for the day and times
 * it shows now: the clashes inside the workspace and the teacher's own sessions
 * elsewhere, live and from the last submit. `slot` is what the form holds, half
 * typed or not (an incomplete one is not checked). Post `question` with
 * `<SlotQuestionField>`; read errors from `answer`, never from the raw state.
 */
export function useWorkspaceSlot(state: WorkspaceActionState, workspaceId: string, slot: WorkspaceSlotQuestion) {
  const { answer, question } = useSlotAnswer(state, slot);
  const times = slot.kind === "newClass" ? slot.slots : [slot];
  const complete = [slot, ...times].every((part) => Object.values(part).every((value) => value !== ""));
  const { now } = useLiveAnswer(complete ? { workspaceId, question: slot } : null, previewWorkspaceSlotAction, 400);
  const conflicts = useConflictConfirmation(now?.conflicts ?? [], "WARN", answer.error ? answer : undefined);
  const own = useOwnOverlapConfirmation(answer, question, now?.own);
  return { answer, question, conflicts, own };
}
