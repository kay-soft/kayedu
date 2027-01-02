"use client";

import { startTransition, useEffect } from "react";
import { Send, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { askToBringStudentsAction, stopBringingStudentsAction } from "@/app/[locale]/(teacher)/teacher/centers/bring-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_BRING_STATE } from "@/lib/validation/private-students";

/** ADD6: ask one branch to let me bring my own students, with a note. */
export function AskToBringButton({ centerId, branch }: { centerId: string; branch: string }) {
  const t = useTranslations("BringStudents");
  return (
    <DialogLauncher
      draft="ask-to-bring"
      button={(openDialog) => (
        <Button variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <Send className="size-4" aria-hidden />
          {t("ask")}
        </Button>
      )}
      render={(dialog) => <AskDialog centerId={centerId} branch={branch} {...dialog} />}
    />
  );
}

function AskDialog({ centerId, branch, open, onOpenChange }: { centerId: string; branch: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("BringStudents");
  const tErrors = useTranslations("BringStudents.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [state, ask, pending] = useGuardedActionState(askToBringStudentsAction, IDLE_BRING_STATE);
  useActionFeedback(state, { success: t("asked", { branch }) });
  useEffect(() => {
    if (state.status === "asked") onOpenChange(false);
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const message = (key: string) => (tErrors.has(key) ? tErrors(key) : tErrors("failed"));
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("askTitle", { branch })}
      description={t("askBody")}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => ask(formData));
        },
      }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("askSubmit")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{message(state.error)}</AnswerMessage> : null}
        <Field id="bring-note" label={t("note")} hint={t("noteHint")} error={state.fieldErrors?.note ? message(state.fieldErrors.note) : undefined}>
          <Textarea id="bring-note" name="note" rows={3} maxLength={300} dir="auto" />
        </Field>
      </div>
    </DialogShell>
  );
}

/** ADD6: the teacher stops bringing students to one branch. Those who are there stay private. */
export function StopBringingButton({ centerId, branch }: { centerId: string; branch: string }) {
  const t = useTranslations("BringStudents");
  const tErrors = useTranslations("BringStudents.errors");
  const locale = useLocale();
  const [state, stop] = useGuardedActionState(stopBringingStudentsAction, IDLE_BRING_STATE);
  useActionFeedback(state, { success: t("stopped"), error: (key) => (tErrors.has(key) ? tErrors(key) : tErrors("failed")) });
  return (
    <ConfirmAction
      label={t("stop")}
      icon={<X className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full px-4 sm:w-auto"
      title={t("stopTitle", { branch })}
      description={t("stopBody")}
      confirmLabel={t("stop")}
      action={stop}
      fields={{ locale, centerId }}
    />
  );
}
