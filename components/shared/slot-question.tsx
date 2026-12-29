"use client";

import { currentAnswer, SLOT_QUESTION_FIELD, slotQuestion } from "@/lib/slot-answer";

/**
 * BUG2 (note 4) — the last submit's answer, as long as the form still asks the
 * same thing. `parts` is the form's day, times, length, rooms and teacher; once
 * any of them changes, the clash, the hours, the seats and their field errors
 * are gone at once (`lib/slot-answer.ts`). Render `<SlotQuestionField>` inside
 * the form, or the answer cannot be paired with its question.
 */
export function useSlotAnswer<S extends object>(state: S, parts: unknown): { answer: S; question: string } {
  const question = slotQuestion(parts);
  return { answer: currentAnswer(state, question), question };
}

export function SlotQuestionField({ question }: { question: string }) {
  return <input type="hidden" name={SLOT_QUESTION_FIELD} value={question} />;
}
