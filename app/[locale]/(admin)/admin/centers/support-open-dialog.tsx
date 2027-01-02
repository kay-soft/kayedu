"use client";

import { startTransition, useState, type FormEvent } from "react";
import { LifeBuoy } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_ADMIN_ACTION_STATE } from "@/app/[locale]/(admin)/admin/centers/action-state";
import { startSupportAction } from "@/app/[locale]/(admin)/admin/centers/support-actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SUPPORT_REASON_MAX, SUPPORT_SESSION_MINUTES } from "@/lib/support-mode";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

/**
 * "Open as support" (Y20, D-Y20) on `/admin/centers/[id]`: a dialog that
 * says what support mode is and asks for the reason (required — kept on the
 * session, shown on KayEdu's audit pages, never in an audit row). Success
 * lands on the branch's Dashboard (the action redirects).
 */
export function SupportOpenButton({ centerId, branchName }: { centerId: string; branchName: string }) {
  const t = useTranslations("AdminSupport.open");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" className="h-11 w-full sm:w-auto md:h-10" onClick={openDialog}>
          <LifeBuoy className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <SupportOpenDialog {...dialog} centerId={centerId} branchName={branchName} />}
    />
  );
}

function SupportOpenDialog({
  open,
  onOpenChange,
  centerId,
  branchName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  centerId: string;
  branchName: string;
}) {
  const t = useTranslations("AdminSupport.open");
  const tErrors = useTranslations("AdminSupport.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(startSupportAction, IDLE_ADMIN_ACTION_STATE);
  const [reason, setReason] = useState("");
  const errorText = (key: string) => (tErrors.has(key) ? tErrors(key) : tErrors("generic"));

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
      title={t("title", { branch: branchName })}
      description={t("description", { minutes: SUPPORT_SESSION_MINUTES })}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t("confirm")}
      submitPending={pending}
      submitDisabled={reason.trim().length === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={centerId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-text-secondary">
          <li>{t("rules.owner")}</li>
          <li>{t("rules.money")}</li>
          <li>{t("rules.audit")}</li>
          <li>{t("rules.ends", { minutes: SUPPORT_SESSION_MINUTES })}</li>
        </ul>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="support-reason">{t("reason")}</Label>
          <Textarea
            id="support-reason"
            name="reason"
            required
            rows={3}
            maxLength={SUPPORT_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
            aria-describedby="support-reason-hint"
            aria-invalid={state.fieldErrors?.reason ? true : undefined}
          />
          <p id="support-reason-hint" className="text-xs text-text-muted">
            {t("reasonHint", { max: SUPPORT_REASON_MAX })}
          </p>
          {state.fieldErrors?.reason ? <FieldError>{errorText(state.fieldErrors.reason)}</FieldError> : null}
        </div>
      </div>
    </DialogShell>
  );
}
