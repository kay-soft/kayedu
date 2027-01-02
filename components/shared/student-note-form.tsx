"use client";

import { useLocale, useTranslations } from "next-intl";

import { DraftNote } from "@/components/shared/draft-note";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";
import { formatNumber } from "@/lib/format";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_STUDENT_NOTE_STATE, type StudentNoteState } from "@/lib/validation/session-notes";

/** Mirrors `STUDENT_NOTE_MAX` (lib/db/session-notes.ts) — the server counts again after trimming. */
const MAX = 500;

type Props = {
  /** The page's own Server Action: the teacher's, the branch staff's or the assistant's. */
  action: (state: StudentNoteState, formData: FormData) => Promise<StudentNoteState>;
  /** Hints the action re-resolves (the place, the session, an assistant's teacher) — never trusted. */
  hidden: Record<string, string>;
  note: string;
};

function StudentNoteFields({ action, hidden, note }: Props) {
  const t = useTranslations("StudentNote");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(action, IDLE_STUDENT_NOTE_STATE);
  useActionFeedback(state, { success: (status) => t(status === "saved" ? "saved" : "unchanged") });
  useDraftSaved(state.status ? state : null);
  const id = `student-note-${hidden.sessionId ?? "session"}`;

  return (
    <form action={formAction} className="flex flex-col gap-3" data-student-note-form>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-xs font-medium text-text-secondary">
          {t("label")}
        </label>
        <Textarea id={id} name="note" defaultValue={note} maxLength={MAX} placeholder={t("placeholder")} rows={3} dir="auto" />
        <p className="text-xs text-text-muted">{t("limit", { max: formatNumber(MAX, locale) })}</p>
      </div>
      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
      <SubmitButton className="self-start">{t("save")}</SubmitButton>
    </form>
  );
}

/**
 * AA12 (T36): the "Note for students" form — one component for every page that
 * writes it. AA3: what is typed survives a language switch (docs/02 §8).
 */
export function StudentNoteForm(props: Props) {
  return (
    <FormDraft form={`student-note-${props.hidden.sessionId ?? "session"}`}>
      <StudentNoteFields {...props} />
    </FormDraft>
  );
}
