"use client";

import { startTransition, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";

import {
  acceptInvitationAction,
  type AuthFormState,
} from "@/app/[locale]/(auth)/actions";
import { useAcceptedInvitation } from "@/app/[locale]/(auth)/invite/use-accepted-invitation";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Spinner } from "@/components/ui/spinner";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

const initialState: AuthFormState = {};

/**
 * Y3 (D-Y03): signed in with the invited email, the invitation is accepted
 * **on load** — posted from here, once the page has hydrated, never by
 * rendering the GET (a link scanner or a prefetch runs no effects, so it
 * accepts nothing). While it runs, a status line; a refusal shows why and
 * offers the button again; success says "You're now <role> at <branch>" and
 * lands in the branch.
 */
export function AcceptInvitationForm({ token }: { token: string }) {
  const t = useTranslations("Auth.invite");
  const tErrors = useTranslations("Auth.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(
    acceptInvitationAction,
    initialState,
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const formData = new FormData();
    formData.set("locale", locale);
    formData.set("token", token);
    startTransition(() => formAction(formData));
  }, [formAction, locale, token]);

  useAcceptedInvitation(state.accepted);

  if (!state.error) {
    return (
      <p role="status" className="flex min-h-11 items-center justify-center gap-2 text-sm text-text-secondary">
        <Spinner />
        {pending || !state.accepted ? t("accepting") : t("accepted")}
      </p>
    );
  }

  // Reopened after it was accepted: say so — there is nothing to retry.
  if (state.error === "inviteAlreadyAccepted") {
    return <AnswerMessage answer={state} tone="warning">{tErrors(state.error)}</AnswerMessage>;
  }

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />

      <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>

      <SubmitButton className="w-full">{t("accept")}</SubmitButton>
    </form>
  );
}
