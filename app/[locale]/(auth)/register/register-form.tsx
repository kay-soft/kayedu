"use client";

import { useLocale, useTranslations } from "next-intl";

import type { Role } from "@prisma/client";

import { signUpAction, type AuthFormState } from "@/app/[locale]/(auth)/actions";
import { useAcceptedInvitation } from "@/app/[locale]/(auth)/invite/use-accepted-invitation";
import { IntentCards, type SignupIntentValue } from "@/app/[locale]/(auth)/register/intent-cards";
import { Under15Question, type Under15Answer } from "@/app/[locale]/(auth)/register/under-15-question";
import { AcceptTermsBox } from "@/components/legal/accept-terms-box";
import { Field } from "@/components/shared/field";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { CheckEmailNotice } from "@/components/shared/check-email-notice";
import { FormMessage } from "@/components/shared/form-message";
import { NewPasswordField } from "@/components/shared/new-password-field";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { inviteSignUpSchema, signUpSchema } from "@/lib/validation/auth";
import { GuestLink } from "@/components/shared/guest-link";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved, useDraftState } from "@/lib/client/form-draft";
import { TurnstileField } from "@/components/auth/turnstile-field";

const initialState: AuthFormState = {};

function RegisterFormFields({
  next,
  defaultEmail,
  defaultIntent = null,
  subjects = [],
  invite,
  phoneLinks,
  childLinks,
  confirmsPhone,
  turnstileKey,
}: {
  next?: string;
  defaultEmail?: string;
  /** Pre-ticked only (a parent arriving from a join link) — still the person's choice to confirm. */
  defaultIntent?: SignupIntentValue | null;
  /** AA4 (T35): the catalog's subjects, for a teacher's optional "Subject you teach". */
  subjects?: { value: string; label: string }[];
  /**
   * Y3 (D-Y03): a sign-up from a staff invitation — the invitation replaces
   * "I'm joining as", and its email is fixed (the invitation is bound to it).
   */
  invite?: { token: string; email: string; branch: string; role: Role };
  /** SIGNUP_PHONE_AUTOLINK (D-UI2-2, GO3): off, nobody is asked "is this you?" and the form does not say so. */
  phoneLinks: boolean;
  /** GO3B (D-GO3B-10): a parent is asked "is this your child?" about the number (PARENT_PHONE_AUTOLINK). */
  childLinks: boolean;
  /** GO2 (D-GO2): the number is confirmed with a WhatsApp code after this form. */
  confirmsPhone: boolean;
  turnstileKey: string | null;
}) {
  const t = useTranslations("Auth");
  const tErrors = useTranslations("Auth.errors");
  const tRoles = useTranslations("Roles");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signUpAction, initialState);
  useDraftSaved(state.status ? state : null);
  // AA3: kept across a language switch, like every other field here.
  const [intent, setIntent] = useDraftState<SignupIntentValue | null>("signupIntent", defaultIntent);
  // GO1 (D-GO1-6): a student's own answer; nothing is picked for them.
  const [under15, setUnder15] = useDraftState<Under15Answer | null>("under15", null);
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
      <DraftNote />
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

      {/* GO1 (D-GO1-6): one question, only for a student. No birth date. */}
      {!invite && intent === "STUDENT" ? (
        <Under15Question value={under15} onChange={setUnder15} error={fieldError("under15")} />
      ) : null}

      {/* AA4 (T35): only a teacher is asked, and may leave it for later. */}
      {!invite && intent === "TEACHER" && subjects.length > 0 ? (
        <Field
          id="defaultSubjectId"
          label={t("register.subject")}
          hint={t("register.subjectHint")}
          optional
          error={fieldError("defaultSubjectId")}
        >
          <Select id="defaultSubjectId" name="defaultSubjectId" defaultValue="">
            <option value="">{t("register.subjectNone")}</option>
            {subjects.map((subject) => (
              <option key={subject.value} value={subject.value}>
                {subject.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      {/* Z12 (D-Z12): the name in English and in Arabic, both required. */}
      <NamePairFields
        idPrefix="register"
        ownProfile
        error={(field) => form.error(field)}
        translateOther={(key) => tErrors(key)}
      />

      {/* Z13 (D-Z13): the account's phone — required. */}
      <div className="flex flex-col gap-1">
      <Field id="phone" label={t("fields.phone")} hint={t(confirmsPhone ? "register.phoneHintConfirm" : "register.phoneHintPlain")} error={fieldError("phone")}>
        <Input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          dir="ltr"
          placeholder="01012345678"
          required
          aria-invalid={form.error("phone") ? true : undefined}
        />
      </Field>
      {/* GO3: what the number is used for — while the questions are on (SIGNUP_PHONE_AUTOLINK),
          and never for a parent, who is asked about her children instead (D-GO3-8, D-GO3B-10). */}
      {phoneLinks && intent !== "PARENT" ? <p className="text-xs text-text-secondary">{t("register.phoneRecords")}</p> : null}
      {childLinks && intent === "PARENT" ? <p className="text-xs text-text-secondary">{t("register.phoneChildren")}</p> : null}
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

      {/* GO1 (D-GO1-4): everyone who creates an account, invited staff included. */}
      <AcceptTermsBox id="acceptTerms" error={fieldError("acceptTerms")} />

      <TurnstileField siteKey={turnstileKey} action="sign_up" resetOn={state} />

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

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function RegisterForm(props: Parameters<typeof RegisterFormFields>[0]) {
  return (
    <FormDraft form="register">
      <RegisterFormFields {...props} />
    </FormDraft>
  );
}
