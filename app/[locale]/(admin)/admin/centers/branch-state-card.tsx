"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import type { CenterLifecycleState } from "@prisma/client";
import { Ban, CirclePlay } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_ACTION_STATE } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { transitionCenterLifecycleAction } from "@/app/[locale]/(admin)/admin/centers/actions";
import { LifecycleTransitionForm } from "@/app/[locale]/(admin)/admin/centers/lifecycle-transition-form";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ADMIN_REASON_MAX } from "@/lib/branch-setup";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

type Move = "suspend" | "reactivate";

/** What each dialog says will stop, or come back — one line each. */
const EFFECTS = {
  suspend: ["signIn", "explore", "joining", "kept"],
  reactivate: ["signIn", "explore", "same"],
} as const;

/**
 * BUG4 (note 21): Suspend and Reactivate as buttons of their own, each with a
 * reason and what it stops, and the other moves of the table (`validNext`)
 * under them. The buttons were one line of a "Move to" list before, which is
 * why nobody found them. The server checks the table again.
 */
export function BranchStateCard({
  centerId,
  branchName,
  state,
  validNext,
  suspended,
}: {
  centerId: string;
  branchName: string;
  state: CenterLifecycleState;
  validNext: readonly CenterLifecycleState[];
  /** Why it is suspended now, already in the reader's words; null when it is not, or nobody wrote it down. */
  suspended: { when: string; reason: string | null } | null;
}) {
  const t = useTranslations("AdminCenters.state");
  const tLifecycle = useTranslations("AdminCenters.lifecycle");
  const move: Move | null =
    state === "SUSPENDED" ? "reactivate" : validNext.includes("SUSPENDED") ? "suspend" : null;
  const others = validNext.filter((next) => next !== "SUSPENDED" && !(state === "SUSPENDED" && next === "ACTIVE"));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-text-primary">{t("now", { state: tLifecycle(state) })}</p>
        <p className="text-sm text-text-secondary">{t(`means.${state}`)}</p>
        {suspended ? (
          <p className="break-words text-sm text-text-secondary">
            {suspended.when}
            {suspended.reason ? <span className="block">{t("reasonWas", { reason: suspended.reason })}</span> : null}
          </p>
        ) : null}
      </div>
      {move ? (
        <DialogLauncher
          button={(openDialog) => (
            <Button
              type="button"
              variant={move === "suspend" ? "destructive" : "default"}
              className="h-11 w-full sm:w-auto sm:self-start md:h-10"
              onClick={openDialog}
            >
              {move === "suspend" ? <Ban className="size-4" aria-hidden /> : <CirclePlay className="size-4" aria-hidden />}
              {t(`${move}.button`)}
            </Button>
          )}
          render={(dialog) => <StateDialog {...dialog} centerId={centerId} branchName={branchName} move={move} />}
        />
      ) : null}
      <div className="flex flex-col gap-3 border-t border-border pt-4">
        {others.length > 0 ? <h3 className="text-sm font-medium text-text-primary">{t("otherTitle")}</h3> : null}
        <LifecycleTransitionForm centerId={centerId} current={state} validNext={others} />
      </div>
    </div>
  );
}

function StateDialog({
  open,
  onOpenChange,
  centerId,
  branchName,
  move: asked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  centerId: string;
  branchName: string;
  move: Move;
}) {
  // The answer comes back with the page redrawn in the new state: what this
  // dialog asked stays what it asked.
  const [move] = useState(asked);
  const t = useTranslations("AdminCenters.state");
  const tErrors = useTranslations("AdminCenters.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(transitionCenterLifecycleAction, IDLE_ADMIN_ACTION_STATE);
  const [reason, setReason] = useState("");
  useActionFeedback(state, { success: t(`${move}.done`) });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(`${move}.title`, { branch: branchName })}
      description={t(`${move}.description`)}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t(`${move}.confirm`)}
      submitVariant={move === "suspend" ? "destructive" : "default"}
      submitPending={pending}
      submitDisabled={reason.trim().length === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={centerId} />
      <input type="hidden" name="to" value={move === "suspend" ? "SUSPENDED" : "ACTIVE"} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-text-secondary">
          {EFFECTS[move].map((effect) => (
            <li key={effect}>{t(`${move}.effects.${effect}`)}</li>
          ))}
        </ul>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="branch-state-reason">{t("reason")}</Label>
          <Textarea
            id="branch-state-reason"
            name="reason"
            required
            rows={3}
            maxLength={ADMIN_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
            aria-describedby="branch-state-reason-hint"
            aria-invalid={state.fieldErrors?.reason ? true : undefined}
          />
          <p id="branch-state-reason-hint" className="text-xs text-text-muted">
            {t("reasonHint")}
          </p>
          {state.fieldErrors?.reason ? <FieldError>{tErrors(state.fieldErrors.reason)}</FieldError> : null}
        </div>
      </div>
    </DialogShell>
  );
}
