"use client";

import { startTransition } from "react";
import { RefreshCw, UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  cancelInvitationAction,
  inviteParentAction,
  regenerateInvitationAction,
  unlinkChildAction,
} from "@/app/[locale]/account/family-actions";
import { ParentCodeContent, type ParentCodeCopy } from "@/components/family/parent-code-content";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PHONE_INPUT_MAX } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useOneTimeAction } from "@/lib/ui/one-time-window";
import { IDLE_FAMILY_STATE, type FamilyActionState } from "@/lib/validation/parents";

/**
 * Account → Family's controls (F3, docs/04 §11.22). Every write goes through
 * `family-actions.ts`, which takes the actor from the session.
 */

/** The student's own code, in the one-time window (BUG3, note 15): the same from Invite a parent, New code and onboarding. */
export function useStudentCodeAction(
  action: (state: FamilyActionState, formData: FormData) => Promise<FamilyActionState>,
  copy: ParentCodeCopy,
  onShown?: () => void,
) {
  const t = useTranslations("Family.invite");
  return useOneTimeAction(action, IDLE_FAMILY_STATE, {
    window: (answer) =>
      answer.status === "issued" && answer.code
        ? {
            title: t("issuedTitle"),
            description: t("issuedDescription"),
            doneLabel: t("done"),
            content: <ParentCodeContent code={answer.code} copy={copy} />,
          }
        : null,
    onShown,
  });
}

/** "Invite a parent": the declared parent, then the code, once. */
export function InviteParentButton({
  disabled,
  disabledReason,
  copy,
}: {
  disabled: boolean;
  disabledReason: string;
  copy: ParentCodeCopy;
}) {
  const t = useTranslations("Family.student");
  return (
    <div className="flex flex-col gap-1.5">
      <DialogLauncher
        button={(open) => (
          <Button
            type="button"
            onClick={open}
            disabled={disabled}
            aria-describedby={disabled ? "invite-parent-reason" : undefined}
            className="w-full sm:w-fit"
          >
            <UserPlus className="size-4" aria-hidden />
            {t("invite")}
          </Button>
        )}
        render={(dialog) => <InviteParentDialog {...dialog} copy={copy} />}
      />
      {disabled ? (
        <p id="invite-parent-reason" className="text-xs text-text-secondary">
          {disabledReason}
        </p>
      ) : null}
    </div>
  );
}

function InviteParentDialog({
  open,
  onOpenChange,
  copy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  copy: ParentCodeCopy;
}) {
  const t = useTranslations("Family.invite");
  const tErrors = useTranslations("Family.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useStudentCodeAction(inviteParentAction, copy, () => onOpenChange(false));
  const fieldError = (name: string) => (state.fieldErrors?.[name] ? tErrors(state.fieldErrors[name]) : undefined);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      cancelLabel={t("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        {/* Z12 (D-Z12): the parent's name in English and in Arabic, both required here. */}
        <NamePairFields
          idPrefix="invite"
          parent
          error={(field) => state.fieldErrors?.[field]}
          translateOther={(key) => tErrors(key)}
        />
        <Field id="invite-phone" label={t("phone")} hint={t("phoneHint")} error={fieldError("parentPhone")}>
          <Input
            id="invite-phone"
            name="parentPhone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            dir="ltr"
            placeholder="01012345678"
            required
            maxLength={PHONE_INPUT_MAX}
          />
        </Field>
      </div>
    </DialogShell>
  );
}

/**
 * "New code" on a pending invitation: confirm, then the new code once. The new
 * code is a new invitation, so this row is gone with the answer: the window that
 * shows it stands beside the page (BUG3, note 15).
 */
export function RegenerateInvitationButton({ invitationId, copy }: { invitationId: string; copy: ParentCodeCopy }) {
  const t = useTranslations("Family.student");
  return (
    <DialogLauncher
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className="w-full sm:w-auto">
          <RefreshCw className="size-4" aria-hidden />
          {t("newCode")}
        </Button>
      )}
      render={(dialog) => <RegenerateDialog {...dialog} invitationId={invitationId} copy={copy} />}
    />
  );
}

function RegenerateDialog({
  open,
  onOpenChange,
  invitationId,
  copy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invitationId: string;
  copy: ParentCodeCopy;
}) {
  const t = useTranslations("Family.student");
  const tErrors = useTranslations("Family.errors");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [state, formAction, pending] = useStudentCodeAction(regenerateInvitationAction, copy, () => onOpenChange(false));

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("newCodeTitle")}
      description={t("newCodeDescription")}
      cancelLabel={tShared("keep")}
      submitLabel={t("newCode")}
      submitPending={pending}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="invitationId" value={invitationId} />
      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
    </DialogShell>
  );
}

export function CancelInvitationButton({ invitationId }: { invitationId: string }) {
  const t = useTranslations("Family.student");
  const tErrors = useTranslations("Family.errors");
  const tToasts = useTranslations("Toasts");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(cancelInvitationAction, IDLE_FAMILY_STATE);
  useActionFeedback(state, {
    success: (status) => (status === "revoked" ? tToasts("familyInvitationCancelled") : null),
    error: (key) => tErrors(key),
  });
  return (
    <ConfirmAction
      label={t("cancel")}
      variant="outline"
      triggerClassName="w-full sm:w-auto"
      title={t("cancelTitle")}
      description={t("cancelDescription")}
      action={formAction}
      fields={{ locale, invitationId }}
    />
  );
}

export function UnlinkChildButton({ linkId, childName }: { linkId: string; childName: string }) {
  const t = useTranslations("Family.parent");
  const tErrors = useTranslations("Family.errors");
  const tToasts = useTranslations("Toasts");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(unlinkChildAction, IDLE_FAMILY_STATE);
  useActionFeedback(state, {
    success: (status) => (status === "revoked" ? tToasts("familyUnlinked") : null),
    error: (key) => tErrors(key),
  });
  return (
    <ConfirmAction
      label={t("unlink")}
      variant="outline"
      triggerClassName="w-full sm:w-auto"
      title={t("unlinkTitle", { name: childName })}
      description={t("unlinkDescription", { name: childName })}
      action={formAction}
      fields={{ locale, linkId }}
    />
  );
}

