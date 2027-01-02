"use client";

import { useState } from "react";
import { MailCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { requestResetAction, resetByCodeAction } from "@/app/[locale]/(auth)/reset-actions";
import { CodeWaitText, useSecondsLeft } from "@/components/auth/code-wait";
import { PhoneCodeField } from "@/components/auth/phone-code-field";
import { TestCodeBox } from "@/components/auth/test-code-box";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { DraftNote } from "@/components/shared/draft-note";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { NewPasswordField } from "@/components/shared/new-password-field";
import { PasswordField } from "@/components/shared/password-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormDraft, useDraftSaved } from "@/lib/client/form-draft";
import { formatPhone } from "@/lib/phone";
import type { CodeWait } from "@/lib/phone-code/wait";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { IDLE_NEW_PASSWORD_STATE, IDLE_REQUEST_RESET_STATE, codeResetSchema, requestResetSchema } from "@/lib/validation/phone-code";

/**
 * Both steps of "Forgot password?" (GO2). The first asks for a phone or an
 * email, and answers the same way whether or not an account exists. By email
 * that is the end: the link does the rest. By phone the code and the new
 * password follow here. FIX2: the wait before another code, and why, are the
 * same words with and without an account; somebody who has a code already (the
 * page was refreshed) goes on to type it.
 */
type Way = "both" | "email" | "phone";
type Props = { way: Way; turnstileKey: string | null };

function ForgotPasswordFormFields({ way, turnstileKey, onAgain }: Props & { onAgain: () => void }) {
  const t = useTranslations("Auth.forgot");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(requestResetAction, IDLE_REQUEST_RESET_STATE);
  useDraftSaved(state.status ? state : null);
  const form = useKeptForm({ schema: requestResetSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const error = form.error("contact");
  const left = useSecondsLeft(state.wait);
  const [typing, setTyping] = useState(false);

  if (state.status === "emailAsked") {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-info/30 bg-info-bg/60 p-4 text-sm" role="status">
        <MailCheck className="mt-0.5 size-5 shrink-0 text-info-fg" aria-hidden />
        <div className="min-w-0">
          <p className="font-semibold text-text-primary">{t("emailAsked.title")}</p>
          <p className="mt-1 text-text-secondary">{t("emailAsked.body")}</p>
        </div>
      </div>
    );
  }
  if ((state.status === "codeAsked" || typing) && state.phone) {
    return <CodeStep phone={state.phone} onScreen={state.onScreen} wait={state.wait} onAgain={onAgain} />;
  }

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      <Field id="contact" label={t(`contact.${way}`)} error={error ? tErrors(error) : undefined}>
        <Input
          id="contact"
          name="contact"
          type={way === "phone" ? "tel" : way === "email" ? "email" : "text"}
          inputMode={way === "phone" ? "tel" : way === "email" ? "email" : undefined}
          autoComplete={way === "phone" ? "tel" : way === "email" ? "email" : "username"}
          autoCapitalize="none"
          spellCheck={false}
          dir="ltr"
          placeholder={way === "phone" ? "01012345678" : "name@example.com"}
          required
        />
      </Field>
      <CodeWaitText wait={state.wait} left={left} />
      <TurnstileField siteKey={turnstileKey} action="reset" resetOn={state} />
      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton className="w-full" pending={pending}>
        {t("submit")}
      </SubmitButton>
      {state.wait && state.phone ? (
        <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setTyping(true)}>
          {t("haveCode")}
        </Button>
      ) : null}
    </form>
  );
}

function CodeStep({ phone, onScreen, wait, onAgain }: { phone: string; onScreen?: string; wait?: CodeWait; onAgain: () => void }) {
  const t = useTranslations("Auth.forgot");
  const tFields = useTranslations("Auth.fields");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [code, setCode] = useState("");
  const left = useSecondsLeft(wait);
  const [state, formAction, pending] = useGuardedActionState(resetByCodeAction, IDLE_NEW_PASSWORD_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, {
    success: (status) => (status === "emailToo" ? tToast("passwordChanged") : null),
    redirected: () => tToast("passwordChanged"),
  });
  const form = useKeptForm({ schema: codeResetSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const fieldError = (name: string) => {
    const key = form.error(name);
    return key ? tErrors(key) : undefined;
  };

  if (state.status === "emailToo") return <FormMessage tone="info">{t("emailToo")}</FormMessage>;

  return (
    <div className="flex flex-col gap-4">
      <FormMessage tone="info">
        {t.rich("codeAsked", { phone: () => <Ltr className="font-medium">{formatPhone(phone)}</Ltr> })}
      </FormMessage>
      {onScreen ? <TestCodeBox code={onScreen} onUse={setCode} /> : null}
      <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="phone" value={phone} />
        <PhoneCodeField id="reset-code" value={code} onChange={setCode} error={fieldError("code")} />
        <NewPasswordPair idPrefix="reset" error={fieldError} labels={{ password: t("newPassword"), confirm: tFields("confirmPassword") }} />
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        <SubmitButton className="w-full" pending={pending}>
          {t("save")}
        </SubmitButton>
      </form>
      <div className="flex flex-col gap-3">
        <CodeWaitText wait={wait} left={left} />
        <Button type="button" variant="outline" className="h-11 w-full" onClick={onAgain} disabled={left > 0}>
          {t("again")}
        </Button>
        <Button type="button" variant="ghost" className="h-11 w-full" onClick={onAgain}>
          {t("another")}
        </Button>
      </div>
    </div>
  );
}

/** The new password, typed twice — the two halves of a reset share it. */
export function NewPasswordPair({
  idPrefix,
  error,
  labels,
}: {
  idPrefix: string;
  error: (name: string) => string | undefined;
  labels: { password: string; confirm: string };
}) {
  return (
    <>
      <Field id={`${idPrefix}-password`} label={labels.password} error={error("password")}>
        <NewPasswordField
          id={`${idPrefix}-password`}
          name="password"
          autoComplete="new-password"
          required
          aria-invalid={error("password") ? true : undefined}
        />
      </Field>
      <Field id={`${idPrefix}-confirmPassword`} label={labels.confirm} error={error("confirmPassword")}>
        <PasswordField
          id={`${idPrefix}-confirmPassword`}
          name="confirmPassword"
          autoComplete="new-password"
          required
          aria-invalid={error("confirmPassword") ? true : undefined}
        />
      </Field>
    </>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). Never the code or a password. */
export function ForgotPasswordForm(props: Props) {
  // "Ask for another code" starts the form over: a new round, a new form.
  const [round, setRound] = useState(0);
  return (
    <FormDraft form="forgot-password">
      <ForgotPasswordFormFields key={round} {...props} onAgain={() => setRound((n) => n + 1)} />
    </FormDraft>
  );
}
