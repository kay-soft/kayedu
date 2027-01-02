"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { FormMessage } from "@/components/shared/form-message";
import { notify } from "@/components/ui/toast";
import { claim } from "@/lib/ui/answers";

/**
 * Where a dialog shows what its form was refused for: just above its buttons
 * (`DialogShell`). Null outside one, where the line stands where it is written.
 */
export const AnswerSlot = createContext<HTMLElement | null>(null);

/**
 * **A whole form's refusal** (UP1, D-UP1-1; docs/04 §14.2): the line beside the
 * button that was pressed, and the same words as a red toast, once per answer.
 * The toast is what a screen reader hears, so the line is not announced as well.
 * In a page's form, write it right before the button; in a dialog it goes there
 * by itself.
 */
export function AnswerMessage({
  answer,
  className,
  children,
  say,
  tone = "error",
}: {
  /** The action's answer, so that each one is said once. */
  answer: object | null | undefined;
  className?: string;
  children: ReactNode;
  /** The toast's words, when the line holds more than words (a link, a list). */
  say?: string;
  /** Amber when a part of it was done all the same. */
  tone?: "error" | "warning";
}) {
  const slot = useContext(AnswerSlot);
  const line = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const words = say ?? line.current?.textContent?.trim();
    if (words && claim(answer, "error")) notify("error", words);
  }, [answer, say]);

  const shown = (
    <div ref={line} data-answer-message="">
      <FormMessage silent tone={tone} className={className}>
        {children}
      </FormMessage>
    </div>
  );
  return slot ? createPortal(shown, slot) : shown;
}
