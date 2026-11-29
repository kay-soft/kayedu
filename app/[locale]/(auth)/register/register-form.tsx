"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import type { Role } from "@prisma/client";

import { signUpAction, type AuthFormState } from "@/app/[locale]/(auth)/actions";
import { useAcceptedInvitation } from "@/app/[locale]/(auth)/invite/use-accepted-invitation";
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
import { inviteSignUpSchema, signUpSchema } from "@/lib/validation/auth";
import { GuestLink } from "@/components/shared/guest-link";

const initialState: AuthFormState = {};

export function RegisterForm({
  next,
  defaultEmail,
  defaultIntent = null,
  invite,
}: {
  next?: string;
  defaultEmail?: string;
  /** Pre-ticked only (a parent arriving from a join link) — still the person's choice to confirm. */
  defaultIntent?: SignupIntentValue | null;
  /**
   * Y3 (D-Y03): a sign-up from a staff invitation — the invitation replaces
   * "I'm joining as", and its email is fixed (the invitation is bound to it).
   */
  invite?: { token: string; email: string; branch: string; role: Role };
}) {
  const t = useTranslations("Auth");
  const tErrors = useTranslations("Auth.errors");
  const tRoles = useTranslations("Roles");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signUpAction, initialState);
  const [intent, setIntent] = useState<SignupIntentValue | null>(defaultIntent);
  // Y1: validated on the client with the server's own schema, submitted through
  // startTransition — a refusal (either side) keeps every field as typed.
  const form = useKeptForm({
    schema: invite ? inviteSignUpSchema : signUpSchema,
    dispatch: formAction,
    serverFieldErrors: state.fieldErrors,
  });
  useAcceptedInvitation(state.accepted);
  const email = invite?.email ?? defaultEmail;
  // From an invitation, "I already have an account" signs in and comes back to it.
  const loginNext = invite ? ROUTES.invite(invite.token) : next;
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
      {invite ? <input type="hidden" name="invite" value={invite.token} /> : null}

      {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}

      {invite ? (
        // The invitation is what they are joining as: no Student/Parent/Teacher choice.
        <p className="rounded-lg border border-border bg-surface-subtle p-3 text-sm font-medium">
          {t("register.joining", { branch: invite.branch, role: tRoles(invite.role) })}
        </p>
      ) : (
        <IntentCards
          value={intent}
          onChange={setIntent}
          error={fieldError("signupIntent")}
        />
      )}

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
        hint={invite ? t("register.inviteEmailHint") : undefined}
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
          defaultValue={email}
          readOnly={Boolean(email)}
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
            loginNext ? `${ROUTES.login}?next=${encodeURIComponent(loginNext)}` : ROUTES.login
          }
          className="font-medium text-brand hover:underline"
        >
          {t("register.loginLink")}
        </Link>
      </p>
    </form>
  );
}
