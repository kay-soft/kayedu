"use client";

import { startTransition } from "react";
import { Check, MessageSquareReply, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { answerCatalogRequestAction } from "@/app/[locale]/(admin)/admin/catalog/actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CATALOG_REQUEST_TEXT_MAX } from "@/lib/catalog-requests";
import { useDepartingActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";

type Answer = "ADDED" | "CHANGES_ASKED" | "REJECTED";

const LOOK = {
  ADDED: { Icon: Check, variant: "default" },
  CHANGES_ASKED: { Icon: MessageSquareReply, variant: "outline" },
  REJECTED: { Icon: X, variant: "destructive" },
} as const;

/**
 * KayEdu's three answers to a branch's catalog request (BUG4, note 18). "Added"
 * says it was added by hand; while nothing with that name is in the catalog the
 * dialog says so first. The other two need a message for the branch.
 */
export function CatalogRequestAnswer({ requestId, answers, inCatalog }: { requestId: string; answers: readonly Answer[]; inCatalog: boolean }) {
  const t = useTranslations("AdminCatalog.requests");
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {answers.map((answer) => {
        const { Icon, variant } = LOOK[answer];
        return (
          <DialogLauncher
            key={answer}
            draft={`catalog-answer-${answer}-${requestId}`}
            button={(openDialog) => (
              <Button type="button" variant={variant} className="h-11 w-full sm:w-auto md:h-10" onClick={openDialog}>
                <Icon className="size-4" aria-hidden />
                {t(`answers.${answer}.button`)}
              </Button>
            )}
            render={(dialog) => <AnswerDialog {...dialog} requestId={requestId} answer={answer} inCatalog={inCatalog} />}
          />
        );
      })}
    </div>
  );
}

function AnswerDialog({
  open,
  onOpenChange,
  requestId,
  answer,
  inCatalog,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestId: string;
  answer: Answer;
  inCatalog: boolean;
}) {
  const t = useTranslations("AdminCatalog.requests");
  const locale = useLocale();
  // The request leaves this list with its answer, so the row is gone with it.
  const [state, formAction, pending] = useDepartingActionState(answerCatalogRequestAction, IDLE_ACTION_STATE, {
    success: () => t(`answers.${answer}.done`),
    error: (key) => t(`errors.${key}`),
  });
  const fieldError = state.fieldErrors?.message;
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(`answers.${answer}.title`)}
      description={t(`answers.${answer}.description`)}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
      cancelLabel={t("cancel")}
      submitLabel={t(`answers.${answer}.button`)}
      submitVariant={answer === "REJECTED" ? "destructive" : "default"}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="answer" value={answer} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
        {answer === "ADDED" && !inCatalog ? <FormMessage tone="warning">{t("notInCatalog")}</FormMessage> : null}
        <Field
          id={`answer-${requestId}-message`}
          label={t("message")}
          hint={t("messageHint")}
          optional={answer === "ADDED"}
          error={fieldError ? t(`errors.${fieldError}`) : undefined}
        >
          <Textarea id={`answer-${requestId}-message`} name="message" rows={3} maxLength={CATALOG_REQUEST_TEXT_MAX} required={answer !== "ADDED"} />
        </Field>
      </div>
    </DialogShell>
  );
}
