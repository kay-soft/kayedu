"use client";

import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { joinClassByLinkAction } from "@/app/[locale]/(auth)/join-link-actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { LinkButton } from "@/components/shared/link-button";
import { SubmitButton } from "@/components/shared/submit-button";
import { JoinSummaryList } from "@/components/student/join-summary-list";
import type { JoinSummary } from "@/lib/join-summary";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_JOIN_CLASS_STATE } from "@/lib/validation/private-students";

/**
 * **Join** by a teacher's registration link at a branch (ADD6): the class as
 * every join shows it, and before the button who gets what — a name and a grade
 * for the center, the number for the teacher. A student who is registered there
 * already reads that the center keeps what it has.
 */
export function ClassJoinForm({ token, summary, standing }: { token: string; summary: JoinSummary; standing: "new" | "private" | "center" }) {
  const t = useTranslations("JoinLink.class");
  const tErrors = useTranslations("JoinLink.errors");
  const locale = useLocale();
  const [state, action] = useGuardedActionState(joinClassByLinkAction, IDLE_JOIN_CLASS_STATE);
  useActionFeedback(state, { success: () => t("joined") });

  if (state.status) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-success/30 bg-success-bg p-4">
        <p className="flex items-start gap-2 text-sm font-medium text-success-fg">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t("joined")}</span>
        </p>
        {state.href ? (
          <LinkButton href={state.href} className="w-full sm:w-fit">
            {t("openClass")}
          </LinkButton>
        ) : null}
      </div>
    );
  }

  // The server's own words when the page was older than the student's details.
  const shown = state.study && state.study.length > 0 ? { ...summary, study: state.study } : summary;
  const warned = (shown.clashes?.length ?? 0) + (shown.study?.length ?? 0) > 0;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />
      <JoinSummaryList summary={shown} />
      <div className="flex items-start gap-2 rounded-xl border border-border bg-surface-subtle p-3 text-sm text-text-primary">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">{standing === "center" ? t("givesCenter") : t("gives")}</p>
          <p className="text-xs text-text-secondary">{t("givesMore")}</p>
        </div>
      </div>
      {state.error ? <AnswerMessage answer={state} tone={state.error === "studyMismatch" ? "warning" : "error"}>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("failed")}</AnswerMessage> : null}
      <SubmitButton className="h-11 w-full" pendingLabel={t("joining")}>
        {warned ? t("joinAnyway") : t("join")}
      </SubmitButton>
    </form>
  );
}
