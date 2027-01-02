"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_NOTE_STATE } from "@/app/[locale]/(admin)/admin/notes-action-state";
import { addAdminNoteAction } from "@/app/[locale]/(admin)/admin/notes-actions";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { ADMIN_NOTE_MAX } from "@/lib/announcements";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftState } from "@/lib/client/form-draft";

/**
 * Add an internal note (Y22, D-Y22) — a textarea and "Add note", cleared once
 * saved. The note is KayEdu's: the hint says the organization or the person
 * never sees it.
 */
function AdminNoteFormFields({ subject, subjectId }: { subject: "organization" | "user"; subjectId: string }) {
  const t = useTranslations("AdminNotes");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(addAdminNoteAction, IDLE_ADMIN_NOTE_STATE);
  const [body, setBody] = useDraftState("body", "");
  useActionFeedback(state, { success: () => t("added") });
  // Clear the box once a note is saved — adjusted while rendering, not in an effect.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.status === "added") setBody("");
  }
  const errorText = (key: string | null | undefined) => (key ? (t.has(`errors.${key}`) ? t(`errors.${key}`) : t("errors.failed")) : undefined);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="subject" value={subject} />
      <input type="hidden" name="subjectId" value={subjectId} />
      <Field
        id={`admin-note-${subjectId}`}
        label={t("label")}
        hint={t("hint", { max: ADMIN_NOTE_MAX })}
        error={errorText(state.fieldErrors?.body)}
      >
        <Textarea
          id={`admin-note-${subjectId}`}
          name="body"
          rows={3}
          maxLength={ADMIN_NOTE_MAX}
          value={body}
          onChange={(event) => setBody(event.currentTarget.value)}
        />
      </Field>
      {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
      <div className="flex justify-end">
        <SubmitButton className="w-full sm:w-auto" disabled={body.trim().length === 0}>
          {t("add")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function AdminNoteForm(props: Parameters<typeof AdminNoteFormFields>[0]) {
  return (
    <FormDraft form="admin-note">
      <AdminNoteFormFields {...props} />
    </FormDraft>
  );
}
