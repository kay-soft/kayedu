"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  changeEmailAction,
  changePasswordAction,
  signOutOtherDevicesAction,
  updateAccountProfileAction,
  type AccountFormState,
} from "@/app/[locale]/account/actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Field, FieldGrid } from "@/components/shared/field";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { NewPasswordField } from "@/components/shared/new-password-field";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Link } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { ROUTES, confirmPhonePath } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { accountProfileSchema, changeEmailSchema, changePasswordSchema } from "@/lib/validation/account";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";

const IDLE: AccountFormState = {};

/** An `Account.errors` key → copy; a key the namespace lacks reads as "failed". */
function useErrorText() {
  const t = useTranslations("Account.errors");
  return (key: string | undefined) => (key ? (t.has(key) ? t(key) : t("failed")) : undefined);
}

/** Name, the account's phone (Z13) and preferred language — the `User` row only (F2). */
function AccountProfileFormFields({
  firstName,
  lastName,
  firstNameAr,
  lastNameAr,
  phone,
  phoneState,
  asksAboutRecords,
  asksAboutChildren,
  preferredLocale,
  className,
}: {
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name ("" for an account that has none yet — required before save). */
  firstNameAr: string;
  lastNameAr: string;
  /** Z13 (D-Z13): the account's phone (`User.phone`) — the one a sign-up typed. */
  phone: string;
  /** GO2 (D-GO2): whether the saved number was confirmed; null where phones are not verified. */
  phoneState: "confirmed" | "unconfirmed" | null;
  /** GO3: say what the number is used for ("is this you?"). */
  asksAboutRecords: boolean;
  /** GO3B (D-GO3B-10): this account is asked "is this your child?" about its number. */
  asksAboutChildren: boolean;
  preferredLocale: "ar" | "en";
  className?: string;
}) {
  const t = useTranslations("Account.profile");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(updateAccountProfileAction, IDLE);
  useActionFeedback(state, { success: t("saved") });
  // Y1 (D-Y01): client-validated with the server's schema, submitted through
  // startTransition — a refusal keeps every field as typed.
  const form = useKeptForm({ schema: accountProfileSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {/* Y4 (docs/04 §15): the fields sit two by two — name beside name (each
            language its own pair, Z12), phone beside language. */}
        <form onSubmit={form.onSubmit} className="flex flex-col gap-3" noValidate>
          <DraftNote />
          <input type="hidden" name="locale" value={locale} />

          <NamePairFields
            idPrefix="account"
            ownProfile
            values={{ firstName, lastName, firstNameAr, lastNameAr }}
            error={(field) => form.error(field)}
            translateOther={(key) => errorText(key) ?? ""}
          />

          <FieldGrid>
          <div className="flex min-w-0 flex-col gap-1">
          <Field
            id="account-phone"
            label={t("phone")}
            optional
            hint={t(phoneState ? "phoneHintVerified" : "phoneHint")}
            error={errorText(form.error("phone"))}
          >
            <Input
              id="account-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              placeholder="01012345678"
              defaultValue={formatPhone(phone)}
              aria-invalid={form.error("phone") ? true : undefined}
            />
          </Field>
          {asksAboutRecords ? <p className="text-xs text-text-secondary">{t("phoneRecords")}</p> : null}
          {asksAboutChildren ? <p className="text-xs text-text-secondary">{t("phoneChildren")}</p> : null}
          {/* GO2: about the saved number, not the one being typed. */}
          {phoneState ? (
            <p className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 md:min-h-8">
              <Badge variant={phoneState === "confirmed" ? "success" : "warning"}>{t(`phoneState.${phoneState}`)}</Badge>
              {phoneState === "unconfirmed" ? (
                <Link
                  href={confirmPhonePath(ROUTES.account)}
                  className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-brand focus-ring hover:underline md:min-h-8"
                >
                  {t("confirmPhone")}
                </Link>
              ) : null}
            </p>
          ) : null}
          </div>

          <Field
            id="account-preferredLocale"
            label={t("preferredLocale")}
            hint={t("preferredLocaleHint")}
            error={errorText(form.error("preferredLocale"))}
          >
            <Select id="account-preferredLocale" name="preferredLocale" defaultValue={preferredLocale}>
              <option value="ar">{t("localeAr")}</option>
              <option value="en">{t("localeEn")}</option>
            </Select>
          </Field>
          </FieldGrid>

          {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
          <SubmitButton className="w-full sm:w-fit" pending={pending} pendingLabel={t("saving")}>
            {t("save")}
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function AccountProfileForm(props: Parameters<typeof AccountProfileFormFields>[0]) {
  return (
    <FormDraft form="account-profile">
      <AccountProfileFormFields {...props} />
    </FormDraft>
  );
}

/**
 * The sign-in email. `mode` is the server's `emailChangeMode()`: `off` shows
 * the address read-only with "coming soon"; `direct` and `confirm` take the
 * new address and the current password.
 */
function AccountEmailFormFields({
  currentEmail,
  pendingEmail,
  mode,
}: {
  currentEmail: string | null;
  /** Supabase's `new_email` while a confirmation link is outstanding. */
  pendingEmail: string | null;
  mode: "confirm" | "direct" | "off";
}) {
  const t = useTranslations("Account.email");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(changeEmailAction, IDLE);
  useDraftSaved(state.status ? state : null);
  const form = useKeptForm({ schema: changeEmailSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  useActionFeedback(state, {
    success: (status) => (status === "emailChanged" ? t("changed") : status === "emailChangeRequested" ? t("requested") : null),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-text-secondary">{t("current")}</span>
          <span className="text-sm break-all text-text-primary">
            {currentEmail ? <Ltr>{currentEmail}</Ltr> : "—"}
          </span>
        </div>

        {pendingEmail ? (
          <FormMessage tone="info">
            {t("pending")} <Ltr>{pendingEmail}</Ltr>
          </FormMessage>
        ) : null}

        {mode === "off" ? (
          <FormMessage tone="info">{t("comingSoon")}</FormMessage>
        ) : (
          <form onSubmit={form.onSubmit} className="flex flex-col gap-3" noValidate>
            <DraftNote />
            <input type="hidden" name="locale" value={locale} />

            <Field id="account-newEmail" label={t("newEmail")} error={errorText(form.error("newEmail"))}>
              <Input
                id="account-newEmail"
                name="newEmail"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                placeholder="name@example.com"
                required
              />
            </Field>
            <Field
              id="account-email-currentPassword"
              label={t("currentPassword")}
              error={errorText(form.error("currentPassword"))}
            >
              <PasswordField
                id="account-email-currentPassword"
                name="currentPassword"
                autoComplete="current-password"
                required
                aria-invalid={form.error("currentPassword") ? true : undefined}
              />
            </Field>

            {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
            <SubmitButton className="w-full sm:w-fit" pending={pending} pendingLabel={t("submitting")}>
              {t("submit")}
            </SubmitButton>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function AccountEmailForm(props: Parameters<typeof AccountEmailFormFields>[0]) {
  return (
    <FormDraft form="account-email">
      <AccountEmailFormFields {...props} />
    </FormDraft>
  );
}

/** Current password, new + confirm, and "sign out other devices" (ticked by default). */
export function AccountPasswordForm() {
  const t = useTranslations("Account.password");
  const errorText = useErrorText();
  const locale = useLocale();
  const [signOutOthers, setSignOutOthers] = useState(true);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useGuardedActionState(changePasswordAction, IDLE);
  const form = useKeptForm({ schema: changePasswordSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  useActionFeedback(state, {
    success: (status) => (status === "passwordChanged" ? t("changed") : null),
  });
  // A changed password leaves nothing typed behind.
  useEffect(() => {
    if (state.status) formRef.current?.reset();
  }, [state]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form ref={formRef} onSubmit={form.onSubmit} className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="signOutOthers" value={signOutOthers ? "true" : "false"} />

          <Field
            id="account-currentPassword"
            label={t("currentPassword")}
            error={errorText(form.error("currentPassword"))}
          >
            <PasswordField
              id="account-currentPassword"
              name="currentPassword"
              autoComplete="current-password"
              required
              aria-invalid={form.error("currentPassword") ? true : undefined}
            />
          </Field>
          <FieldGrid>
            <Field id="account-newPassword" label={t("newPassword")} error={errorText(form.error("newPassword"))}>
              <NewPasswordField
                id="account-newPassword"
                name="newPassword"
                autoComplete="new-password"
                required
                aria-invalid={form.error("newPassword") ? true : undefined}
              />
            </Field>
            <Field
              id="account-confirmPassword"
              label={t("confirmPassword")}
              error={errorText(form.error("confirmPassword"))}
            >
              <PasswordField
                id="account-confirmPassword"
                name="confirmPassword"
                autoComplete="new-password"
                required
                aria-invalid={form.error("confirmPassword") ? true : undefined}
              />
            </Field>
          </FieldGrid>

          <label
            htmlFor="account-signOutOthers"
            className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm text-text-primary"
          >
            <Checkbox
              id="account-signOutOthers"
              checked={signOutOthers}
              onCheckedChange={(checked) => setSignOutOthers(checked === true)}
              className="mt-0.5"
            />
            <span className="flex flex-col">
              <span>{t("signOutOthers")}</span>
              <span className="text-xs text-text-secondary">{t("signOutOthersHint")}</span>
            </span>
          </label>

          {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
          <SubmitButton className="w-full sm:w-fit" pending={pending} pendingLabel={t("submitting")}>
            {t("submit")}
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

/**
 * "Sign out of all other devices" (Y2, D-Y02) — asks first. Every other
 * session of this account is signed out on its next click; this one stays.
 */
export function AccountSessionsCard() {
  const t = useTranslations("Account.sessions");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(signOutOtherDevicesAction, IDLE);
  useActionFeedback(state, {
    success: (status) => (status === "otherSessionsEnded" ? t("done") : null),
    error: (key) => errorText(key) ?? null,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmAction
          label={t("button")}
          variant="outline"
          triggerClassName="h-11 w-full px-4 sm:w-fit"
          title={t("confirmTitle")}
          description={t("confirmBody")}
          confirmLabel={t("confirm")}
          action={formAction}
          fields={{ locale }}
          disabled={pending}
        />
      </CardContent>
    </Card>
  );
}
