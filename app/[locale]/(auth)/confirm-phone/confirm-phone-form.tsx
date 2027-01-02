"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { confirmPhoneAction, sendPhoneCodeAction } from "@/app/[locale]/(auth)/phone-actions";
import { CodeWaitText, useSecondsLeft } from "@/components/auth/code-wait";
import { PhoneCodeField } from "@/components/auth/phone-code-field";
import { TestCodeBox } from "@/components/auth/test-code-box";
import { TurnstileField } from "@/components/auth/turnstile-field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { SubmitButton } from "@/components/shared/submit-button";
import { useRouter } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import type { CodeWait } from "@/lib/phone-code/wait";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { IDLE_CONFIRM_PHONE_STATE, IDLE_SEND_CODE_STATE, confirmPhoneSchema } from "@/lib/validation/phone-code";

type Props = {
  phone: string;
  next: string;
  fromAccount: boolean;
  /** A code sent before this page was opened can still be typed. */
  codeWaiting: boolean;
  /** Until a code may be asked, when the page was opened. */
  startWait?: CodeWait;
  turnstileKey: string | null;
};

/**
 * Send the code, then type it (GO2). A confirmed phone says so in a toast and
 * goes on. FIX2: "Send a new code" waits for the server's own time, which a
 * refresh does not change, and each request passes the robot check.
 */
export function ConfirmPhoneForm({ phone, next, fromAccount, codeWaiting, startWait, turnstileKey }: Props) {
  const t = useTranslations("PhoneCode");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const router = useRouter();
  const [sent, send, sending] = useGuardedActionState(sendPhoneCodeAction, IDLE_SEND_CODE_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(sent, { success: (status) => (status === "sent" ? tToast("codeSent") : null) });
  const [state, confirm, confirming] = useGuardedActionState(confirmPhoneAction, IDLE_CONFIRM_PHONE_STATE);
  useActionFeedback(state, { success: (status) => (status === "confirmed" ? t("confirmed") : null) });
  const [code, setCode] = useState("");
  // Once a code went out its form stays, whatever "Send a new code" answers.
  const [asked, setAsked] = useState(codeWaiting);
  if (sent.status === "sent" && !asked) setAsked(true);
  const wait = sent === IDLE_SEND_CODE_STATE ? startWait : sent.wait;
  const left = useSecondsLeft(wait);
  const form = useKeptForm({ schema: confirmPhoneSchema, dispatch: confirm, serverFieldErrors: state.fieldErrors });
  const codeError = form.error("code");

  const done = useRef(false);
  useEffect(() => {
    if (state.status !== "confirmed" || done.current) return;
    done.current = true;
    router.replace(state.href ?? "/");
    router.refresh();
  }, [state, router]);

  const sendCode = (formData: FormData) => {
    formData.set("locale", locale);
    startTransition(() => send(formData));
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">
        {t.rich(!asked ? "willSendTo" : sent.onScreen ? "testModeFor" : "sentTo", { phone: () => <Ltr className="font-semibold text-text-primary">{formatPhone(phone)}</Ltr> })}
      </p>
      {sent.error ? <AnswerMessage answer={sent}>{tErrors(sent.error)}</AnswerMessage> : null}

      {asked ? (
        <>
          {sent.onScreen ? <TestCodeBox code={sent.onScreen} onUse={setCode} /> : null}
          <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="next" value={next} />
            <PhoneCodeField id="phone-code" value={code} onChange={setCode} error={codeError ? tErrors(codeError) : undefined} />
            {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
            <SubmitButton className="w-full" pending={confirming || state.status === "confirmed"}>
              {t("confirm")}
            </SubmitButton>
          </form>
        </>
      ) : null}

      <form action={sendCode} className="flex flex-col gap-3">
        <CodeWaitText wait={wait} left={left} />
        <TurnstileField siteKey={turnstileKey} action="phone_code" resetOn={sent} />
        <SubmitButton className="w-full" variant={asked ? "outline" : undefined} pending={sending} disabled={left > 0}>
          {t(asked ? "sendAgain" : "send")}
        </SubmitButton>
      </form>

      <div className="flex flex-col gap-1 border-t border-border pt-4">
        {fromAccount ? (
          <LinkButton href={next} variant="ghost" className="w-full">
            {t("back")}
          </LinkButton>
        ) : (
          <>
            <LinkButton href={next} variant="ghost" className="w-full">
              {t("skip")}
            </LinkButton>
            <p className="text-center text-xs text-text-muted">{t("skipHint")}</p>
            <LinkButton href={ROUTES.account} variant="ghost" className="w-full">
              {t("wrongNumber")}
            </LinkButton>
          </>
        )}
      </div>
    </div>
  );
}
