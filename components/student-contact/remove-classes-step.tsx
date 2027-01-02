"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ContactActions } from "@/components/student-contact/contact-window";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_REMOVE_FROM_CLASSES, type ContactClass, type RemoveFromClassesState } from "@/lib/validation/student-contact";

const ROW = "flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary transition-ui hover:bg-surface-hover";

/**
 * UP2 (D-UP2-4) — after **Will not come**, **No answer** or **Other**: the
 * student's classes at this branch, to take them out of some. The contact is
 * saved already, whatever happens here. Nothing is ticked in advance, and Close
 * leaves everything as it is.
 */
export function RemoveClassesStep({
  studentProfileId,
  name,
  classes,
  remove,
  onDone,
}: {
  studentProfileId: string;
  name: string;
  classes: readonly ContactClass[];
  remove: NonNullable<ContactActions["remove"]>;
  onDone: () => void;
}) {
  const t = useTranslations("ContactWindow.leave");
  const locale = useLocale();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [state, formAction] = useGuardedActionState(async (previous: RemoveFromClassesState, formData: FormData) => {
    const answer = await remove(previous, formData);
    if (answer.status) onDone();
    return answer;
  }, IDLE_REMOVE_FROM_CLASSES);
  useActionFeedback(state, { success: (_status, answer) => t("done", { count: answer.removed ?? 0, ended: answer.ended ?? 0 }) });

  const all = ticked.size === classes.length;
  const turn = (id: string, on: boolean) =>
    setTicked((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <form action={formAction} className="flex flex-col gap-4" data-remove-classes>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      <p className="text-sm text-text-secondary">{t("body", { name })}</p>
      <div className="flex flex-col gap-2">
        {classes.length > 1 ? (
          <label className={ROW}>
            <Checkbox checked={all} indeterminate={!all && ticked.size > 0} onCheckedChange={(on) => setTicked(new Set(on ? classes.map((row) => row.enrollmentId) : []))} />
            <span className="font-medium">{t("all")}</span>
          </label>
        ) : null}
        {classes.map((row) => (
          <label key={row.enrollmentId} className={ROW}>
            <Checkbox name="enrollmentId" value={row.enrollmentId} checked={ticked.has(row.enrollmentId)} onCheckedChange={(on) => turn(row.enrollmentId, on)} />
            <span className="min-w-0 break-words">{row.name}</span>
          </label>
        ))}
      </div>
      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
      <SubmitButton variant="destructive" className="w-full" disabled={ticked.size === 0}>
        {t("remove", { count: ticked.size })}
      </SubmitButton>
      <p className="text-xs text-text-secondary">{t("kept")}</p>
    </form>
  );
}
