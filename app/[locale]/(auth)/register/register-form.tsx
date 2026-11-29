"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { signUpAction, type AuthFormState } from "@/app/[locale]/(auth)/actions";
import { IntentCards, type SignupIntentValue } from "@/app/[locale]/(auth)/register/intent-cards";
import { Field } from "@/components/shared/field";
import { CheckEmailNotice } from "@/components/shared/check-email-notice";
import { FormMessage } from "@/components/shared/form-message";
import { NewPasswordField } from "@/components/shared/new-password-field";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { signUpSchema } from "@/lib/validation/auth";
import { GuestLink } from "@/components/shared/guest-link";

const initialState: AuthFormState = {};

export function RegisterForm({
  next,
  defaultEmail,
  defaultIntent = null,
}: {
  next?: string;
  defaultEmail?: string;
  /** Pre-ticked only (a parent arriving from a join link) — still the person's choice to confirm. */
  defaultIntent?: SignupIntentValue | null;
}) {
  const t = useTranslations("Auth");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signUpAction, initialState);
  const [intent, setIntent] = useState<SignupIntentValue | null>(defaultIntent);
  // Y1: validated on the client with the server's own schema, submitted through
  // startTransition — a refusal (either side) keeps every field as typed.
  const form = useKeptForm({ schema: signUpSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const fieldError = (name: string) => {
    const key = form.error(name);
    return key ? tErrors(key) : undefined;
  };

  if (state.status === "emailConfirmationRequired" && state.email) {
    return <CheckEmailNotice email={state.email} />;
  }

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      {next ? <input type="hidden" name="next" value={next} /> : null}

      {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}

      <IntentCards
        value={intent}
        onChange={setIntent}
        error={fieldError("signupIntent")}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="firstName"
          label={t("fields.firstName")}
          error={fieldError("firstName")}
        >
          <Input
            id="firstName"
            name="firstName"
            autoComplete="given-name"
            placeholder={t("fields.firstNamePlaceholder")}
            required
            aria-invalid={form.error("firstName") ? true : undefined}
          />
        </Field>

        <Field
          id="lastName"
          label={t("fields.lastName")}
          error={fieldError("lastName")}
        >
          <Input
            id="lastName"
            name="lastName"
            autoComplete="family-name"
            placeholder={t("fields.lastNamePlaceholder")}
            required
            aria-invalid={form.error("lastName") ? true : undefined}
          />
        </Field>
      </div>

      <Field
        id="email"
        label={t("fields.email")}
        error={fieldError("email")}
      >
        <Input
          id="email"
          name="email"
          type="email"
          spellCheck={false}
          autoCapitalize="none"
          inputMode="email"
          autoComplete="email"
          dir="ltr"
          placeholder="name@example.com"
          defaultValue={defaultEmail}
          readOnly={Boolean(defaultEmail)}
          required
          aria-invalid={form.error("email") ? true : undefined}
        />
      </Field>

      <Field
        id="password"
        label={t("fields.password")}
        error={fieldError("password")}
      >
        <NewPasswordField
          id="password"
          name="password"
          autoComplete="new-password"
          required
          aria-invalid={form.error("password") ? true : undefined}
        />
      </Field>

      <Field
        id="confirmPassword"
        label={t("fields.confirmPassword")}
        error={fieldError("confirmPassword")}
      >
        <PasswordField
          id="confirmPassword"
          name="confirmPassword"
          autoComplete="new-password"
          required
          aria-invalid={form.error("confirmPassword") ? true : undefined}
        />
      </Field>

      <SubmitButton className="w-full" pending={pending}>
        {t("register.submit")}
      </SubmitButton>
      <GuestLink />

      <p className="border-t border-border pt-4 text-center text-sm text-text-secondary">
        {t("register.haveAccount")}{" "}
        <Link
          href={
            next ? `${ROUTES.login}?next=${encodeURIComponent(next)}` : ROUTES.login
          }
          className="font-medium text-brand hover:underline"
        >
          {t("register.loginLink")}
        </Link>
      </p>
    </form>
  );
}
