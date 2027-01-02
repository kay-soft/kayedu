"use client";

import { useLocale, useTranslations } from "next-intl";

import { signInAction, type AuthFormState } from "@/app/[locale]/(auth)/actions";
import { Field } from "@/components/shared/field";
import { CheckEmailNotice } from "@/components/shared/check-email-notice";
import { AnswerMessage } from "@/components/shared/answer-message";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { GuestLink } from "@/components/shared/guest-link";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { phoneSignInSchema, signInSchema } from "@/lib/validation/auth";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";

const initialState: AuthFormState = {};

function LoginFormFields({
  next,
  phoneToo,
  canReset,
  turnstileKey,
}: {
  next?: string;
  /** GO2 (D-GO2): phones are verified here, so the first field takes a confirmed phone too. */
  phoneToo: boolean;
  /** GO2: a password can be reset here, by email or by phone. */
  canReset: boolean;
  turnstileKey: string | null;
}) {
  const t = useTranslations("Auth");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signInAction, initialState);
  useDraftSaved(state.status ? state : null);
  // Y1: client-validated with the server's schema; submitted through
  // startTransition so a wrong password keeps the email (and the password) typed.
  const form = useKeptForm({ schema: phoneToo ? phoneSignInSchema : signInSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const fieldError = (name: string) => {
    const key = form.error(name);
    return key ? tErrors(key) : undefined;
  };

  if (state.status === "emailConfirmationRequired" && state.email) {
    return <CheckEmailNotice email={state.email} />;
  }

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      {next ? <input type="hidden" name="next" value={next} /> : null}

      <Field
        id="email"
        label={t(phoneToo ? "fields.phoneOrEmail" : "fields.email")}
        error={fieldError("email")}
      >
        <Input
          id="email"
          name="email"
          type={phoneToo ? "text" : "email"}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete={phoneToo ? "username" : "email"}
          inputMode={phoneToo ? undefined : "email"}
          dir="ltr"
          placeholder="name@example.com"
          required
          aria-invalid={form.error("email") ? true : undefined}
        />
      </Field>

      <Field
        id="password"
        label={t("fields.password")}
        error={fieldError("password")}
      >
        <PasswordField
          id="password"
          name="password"
          autoComplete="current-password"
          required
          aria-invalid={form.error("password") ? true : undefined}
        />
      </Field>

      {/* GO2: a way back in, or — with neither email nor WhatsApp working here — who can help. */}
      {canReset ? (
        <Link
          href={ROUTES.forgotPassword}
          className="-my-2 inline-flex min-h-11 items-center self-start rounded-sm text-sm font-medium text-brand focus-ring hover:underline"
        >
          {t("login.forgot")}
        </Link>
      ) : (
        <p className="text-xs text-text-muted">{t("login.forgotAsk")}</p>
      )}

      <TurnstileField siteKey={turnstileKey} action="sign_in" resetOn={state} />

      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton className="w-full" pending={pending}>
        {t("login.submit")}
      </SubmitButton>
      <GuestLink />

      <p className="border-t border-border pt-4 text-center text-sm text-text-secondary">
        {t("login.noAccount")}{" "}
        <Link
          href={
            next
              ? `${ROUTES.register}?next=${encodeURIComponent(next)}`
              : ROUTES.register
          }
          className="font-medium text-brand hover:underline"
        >
          {t("login.registerLink")}
        </Link>
      </p>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function LoginForm(props: Parameters<typeof LoginFormFields>[0]) {
  return (
    <FormDraft form="login">
      <LoginFormFields {...props} />
    </FormDraft>
  );
}
