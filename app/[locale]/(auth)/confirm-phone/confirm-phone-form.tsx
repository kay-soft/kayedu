"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { confirmPhoneAction, sendPhoneCodeAction } from "@/app/[locale]/(auth)/phone-actions";
import { PhoneCodeField } from "@/components/auth/phone-code-field";
import { TestCodeBox } from "@/components/auth/test-code-box";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { SubmitButton } from "@/components/shared/submit-button";
import { notify } from "@/components/ui/toast";
import { useRouter } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { IDLE_CONFIRM_PHONE_STATE, IDLE_SEND_CODE_STATE, confirmPhoneSchema } from "@/lib/validation/phone-code";

/** Send the code, then type it (GO2). A confirmed phone says so in a toast and goes on. */
export function ConfirmPhoneForm({ phone, next, fromAccount }: { phone: string; next: string; fromAccount: boolean }) {
  const t = useTranslations("PhoneCode");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const router = useRouter();
  const [sent, send, sending] = useGuardedActionState(sendPhoneCodeAction, IDLE_SEND_CODE_STATE);
  const [state, confirm, confirming] = useGuardedActionState(confirmPhoneAction, IDLE_CONFIRM_PHONE_STATE);
  const [code, setCode] = useState("");
  // Once a code went out its form stays, whatever "Send a new code" answers.
  const [asked, setAsked] = useState(false);
  if (sent.status === "sent" && !asked) setAsked(true);
  const form = useKeptForm({ schema: confirmPhoneSchema, dispatch: confirm, serverFieldErrors: state.fieldErrors });
  const codeError = form.error("code");

  const done = useRef(false);
  useEffect(() => {
    if (state.status !== "confirmed" || done.current) return;
    done.current = true;
    notify("success", t("confirmed"));
    router.replace(state.href ?? "/");
    router.refresh();
  }, [state, router, t]);

  const sendCode = () => {
    const formData = new FormData();
    formData.set("locale", locale);
    startTransition(() => send(formData));
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">
        {t.rich(!asked ? "willSendTo" : sent.onScreen ? "testModeFor" : "sentTo", { phone: () => <Ltr className="font-semibold text-text-primary">{formatPhone(phone)}</Ltr> })}
      </p>
      {sent.error ? <FormMessage>{tErrors(sent.error)}</FormMessage> : null}

      {asked ? (
        <>
          {sent.onScreen ? <TestCodeBox code={sent.onScreen} onUse={setCode} /> : null}
          <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="next" value={next} />
            {state.error ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}
            <PhoneCodeField id="phone-code" value={code} onChange={setCode} error={codeError ? tErrors(codeError) : undefined} />
            <SubmitButton className="w-full" pending={confirming || state.status === "confirmed"}>
              {t("confirm")}
            </SubmitButton>
          </form>
        </>
      ) : null}

      <form action={sendCode}>
        <SubmitButton className="w-full" variant={asked ? "outline" : undefined} pending={sending}>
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
