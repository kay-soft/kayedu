"use client";

import { useLocale, useTranslations } from "next-intl";

import { forcedPasswordChangeAction } from "@/app/[locale]/(restricted)/change-password/actions";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { NewPasswordField } from "@/components/shared/new-password-field";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { forcedPasswordSchema, IDLE_FORCED_PASSWORD_STATE } from "@/lib/validation/account";

/**
 * The forced change (Y19, D-Y19): a new password, typed twice, checked on the
 * client with the server's own schema (Y1's kept form). A success goes on to
 * the app.
 */
export function ForcedPasswordForm() {
  const t = useTranslations("Auth.forcedPassword");
  const tErrors = useTranslations("Account.errors");
  const errorText = (key: string | undefined) => (key ? (tErrors.has(key) ? tErrors(key) : tErrors("failed")) : undefined);
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(forcedPasswordChangeAction, IDLE_FORCED_PASSWORD_STATE);
  const form = useKeptForm({ schema: forcedPasswordSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      {state.error ? <FormMessage>{errorText(state.error)}</FormMessage> : null}
      <Field id="forced-newPassword" label={t("newPassword")} error={errorText(form.error("newPassword"))}>
        <NewPasswordField
          id="forced-newPassword"
          name="newPassword"
          autoComplete="new-password"
          required
          aria-invalid={form.error("newPassword") ? true : undefined}
        />
      </Field>
      <Field id="forced-confirmPassword" label={t("confirmPassword")} error={errorText(form.error("confirmPassword"))}>
        <PasswordField
          id="forced-confirmPassword"
          name="confirmPassword"
          autoComplete="new-password"
          required
          aria-invalid={form.error("confirmPassword") ? true : undefined}
        />
      </Field>
      <SubmitButton className="h-11 w-full" pending={pending} pendingLabel={t("submitting")}>
        {t("submit")}
      </SubmitButton>
    </form>
  );
}
