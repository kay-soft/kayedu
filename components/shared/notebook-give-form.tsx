"use client";

import { useLocale, useTranslations } from "next-intl";

import { DraftNote } from "@/components/shared/draft-note";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";
import { formatNumber } from "@/lib/format";
import { NOTEBOOK_TEXT_MAX } from "@/lib/notebook-homework";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_GIVE_HOMEWORK, type GiveHomeworkState } from "@/lib/validation/notebook-homework";

type Props = {
  /** The page's own Server Action: the teacher's or the assistant's. */
  action: (state: GiveHomeworkState, formData: FormData) => Promise<GiveHomeworkState>;
  /** Hints the action re-resolves (the place, the session, an assistant's teacher) — never trusted. */
  hidden: Record<string, string>;
  text: string;
};

function GiveFields({ action, hidden, text }: Props) {
  const t = useTranslations("NotebookHomework.give");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(action, IDLE_GIVE_HOMEWORK);
  useActionFeedback(state, { success: (status) => t(status === "saved" ? "saved" : "unchanged") });
  useDraftSaved(state.status ? state : null);
  const id = `notebook-homework-${hidden.sessionId ?? "session"}`;

  return (
    <form action={formAction} className="flex flex-col gap-3" data-notebook-give-form>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-xs font-medium text-text-secondary">
          {t("label")}
        </label>
        <Textarea id={id} name="text" defaultValue={text} maxLength={NOTEBOOK_TEXT_MAX} placeholder={t("placeholder")} rows={2} dir="auto" />
        <p className="text-xs text-text-muted">{t("limit", { max: formatNumber(NOTEBOOK_TEXT_MAX, locale) })}</p>
      </div>
      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
      <SubmitButton className="self-start">{t("save")}</SubmitButton>
    </form>
  );
}

/** ADD1 — "Homework for next time". AA3: what is typed survives a language switch (docs/02 §8). */
export function NotebookGiveForm(props: Props) {
  return (
    <FormDraft form={`notebook-homework-${props.hidden.sessionId ?? "session"}`}>
      <GiveFields {...props} />
    </FormDraft>
  );
}
