"use client";

import { useLocale, useTranslations } from "next-intl";

import { NewPasswordPair } from "@/app/[locale]/(auth)/forgot-password/forgot-password-form";
import { resetByLinkAction } from "@/app/[locale]/(auth)/reset-actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { IDLE_NEW_PASSWORD_STATE, linkResetSchema } from "@/lib/validation/phone-code";

/** The new password after an emailed link (GO2). A success goes on into the app. */
export function ResetPasswordForm() {
  const t = useTranslations("Auth.reset");
  const tFields = useTranslations("Auth.fields");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(resetByLinkAction, IDLE_NEW_PASSWORD_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { redirected: () => tToast("passwordChanged") });
  const form = useKeptForm({ schema: linkResetSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const fieldError = (name: string) => {
    const key = form.error(name);
    return key ? tErrors(key) : undefined;
  };

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <NewPasswordPair idPrefix="link" error={fieldError} labels={{ password: t("newPassword"), confirm: tFields("confirmPassword") }} />
      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton className="w-full" pending={pending}>
        {t("save")}
      </SubmitButton>
    </form>
  );
}
