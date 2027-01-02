"use client";

import { useLocale, useTranslations } from "next-intl";

import { acceptTermsAction } from "@/app/[locale]/(restricted)/accept-terms/actions";
import { AcceptTermsBox } from "@/components/legal/accept-terms-box";
import { SubmitButton } from "@/components/shared/submit-button";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useKeptForm } from "@/lib/ui/use-kept-form";
import { acceptTermsSchema, IDLE_ACCEPT_TERMS_STATE } from "@/lib/validation/auth";

/** One box and one button (GO1). `version` is the text the person was shown. */
export function AcceptTermsForm({ version, next }: { version: string; next?: string }) {
  const t = useTranslations("Auth.acceptTerms");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(acceptTermsAction, IDLE_ACCEPT_TERMS_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, {
    redirected: (href) => (href.includes(ROUTES.login) || href.includes(ROUTES.acceptTerms) ? null : tToast("agreed")),
    error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("failed")),
  });
  const form = useKeptForm({ schema: acceptTermsSchema, dispatch: formAction, serverFieldErrors: state.fieldErrors });
  const error = form.error("acceptTerms");

  return (
    <form onSubmit={form.onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="version" value={version} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <AcceptTermsBox id="accept-terms" error={error ? (tErrors.has(error) ? tErrors(error) : tErrors("required")) : undefined} />
      <SubmitButton className="h-11 w-full" pending={pending} pendingLabel={t("submitting")}>
        {t("submit")}
      </SubmitButton>
    </form>
  );
}
