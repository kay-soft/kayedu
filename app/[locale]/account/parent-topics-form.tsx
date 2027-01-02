"use client";

import { useLocale, useTranslations } from "next-intl";

import { saveParentTopicsAction } from "@/app/[locale]/account/family-actions";
import { ToggleRow } from "@/components/settings/toggle-row";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { PARENT_TOPICS, type ParentTopic } from "@/lib/notifications/parent-topics";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_FAMILY_STATE } from "@/lib/validation/parents";

/**
 * Account → Family → "What you are told" (ADD2, D-ADD2-3): one switch for each
 * of the four topics, saved together. The parent's own choice, for every child
 * they are linked to. What they may see is not decided here.
 */
export function ParentTopicsForm({ on }: { on: Record<ParentTopic, boolean> }) {
  const t = useTranslations("Family.notices");
  const tErrors = useTranslations("Family.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(saveParentTopicsAction, IDLE_FAMILY_STATE);
  useActionFeedback(state, { success: t("saved") });

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <div className="grid gap-2">
        {PARENT_TOPICS.map((topic) => (
          <ToggleRow key={topic} name={topic} label={t(`${topic}.label`)} description={t(`${topic}.hint`)} defaultChecked={on[topic]} />
        ))}
      </div>
      <p className="text-xs text-text-secondary">{t("from")}</p>
      {state.error ? <AnswerMessage answer={state}>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("notFound")}</AnswerMessage> : null}
      <SubmitButton className="w-full sm:w-fit" pendingLabel={t("saving")}>
        {t("save")}
      </SubmitButton>
    </form>
  );
}
