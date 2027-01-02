"use client";

import { useState } from "react";
import { Link2, Unlink } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { linkAccountAction, unlinkAccountAction } from "@/app/[locale]/(center)/account-link-actions";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogShell } from "@/components/shared/dialog-shell";
import { DetailRow, Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPhone } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACCOUNT_LINK_STATE } from "@/lib/validation/account-link";

/**
 * Z13 (D-Z13 decision 4): "Linked account" on a student's or teacher's page —
 * the login this branch's record belongs to (its email, else its phone), with
 * **Unlink**; or "Not linked yet" with **Link to an account** (an exact phone
 * or email, a confirm step that repeats only what was typed, then Link).
 * Shown with the page's own permission; the actions re-check it.
 */
export function LinkedAccountPanel({
  relation,
  recordId,
  account,
  canManage,
  canLink = true,
}: {
  relation: "student" | "teacher";
  /** This branch's record: a student profile id, or a TEACHER membership id. */
  recordId: string;
  account: { linked: false } | { linked: true; email: string | null; phone: string | null; contactHidden?: true };
  canManage: boolean;
  /** ADD6: a teacher's private student: an account is not linked here by hand. */
  canLink?: boolean;
}) {
  const t = useTranslations("AccountLink");
  const locale = useLocale();
  const [unlinkState, unlinkAction] = useGuardedActionState(unlinkAccountAction, IDLE_ACCOUNT_LINK_STATE);
  useActionFeedback(unlinkState, { success: () => t("unlinked") });

  const hidden = account.linked && account.contactHidden;
  const shown = account.linked && !hidden ? (account.email ?? (account.phone ? formatPhone(account.phone) : t("noContact"))) : null;

  return (
    <div className="flex flex-col gap-3">
      <DetailRow label={t("label")} value={hidden ? t("linkedOnly") : (shown ?? t("notLinked"))} ltr={Boolean(shown)} />
      {unlinkState.error ? <AnswerMessage answer={unlinkState}>{t(`errors.${unlinkState.error}`)}</AnswerMessage> : null}
      {canManage ? (
        account.linked ? (
          <ConfirmAction
            label={t("unlink")}
            icon={<Unlink className="size-4" aria-hidden />}
            variant="outline"
            triggerClassName="h-11 w-full md:h-10 md:w-fit"
            title={t("unlinkTitle")}
            description={t("unlinkBody")}
            action={unlinkAction}
            fields={{ locale, relation, recordId }}
          />
        ) : canLink ? (
          <LinkAccountDialog relation={relation} recordId={recordId} />
        ) : null
      ) : null}
    </div>
  );
}

function LinkAccountDialog({ relation, recordId }: { relation: "student" | "teacher"; recordId: string }) {
  const [open, setOpen] = useState(false);
  // Closing the dialog starts the next one at the lookup again: the form
  // (and its action state, where the confirm step lives) is remounted.
  const [attempt, setAttempt] = useState(0);
  return (
    <LinkAccountForm
      key={attempt}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setAttempt((value) => value + 1);
      }}
      relation={relation}
      recordId={recordId}
    />
  );
}

function LinkAccountForm({
  open,
  onOpenChange,
  relation,
  recordId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  relation: "student" | "teacher";
  recordId: string;
}) {
  const t = useTranslations("AccountLink");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(linkAccountAction, IDLE_ACCOUNT_LINK_STATE);
  // Linked: the page revalidates and shows the account — this dialog goes with it.
  useActionFeedback(state, { success: (status) => (status === "linked" ? t("linked") : null) });

  const confirmed = state.status === "found" ? state.found : undefined;
  const fieldError = state.fieldErrors?.account;
  const shownContact = confirmed ? (confirmed.kind === "phone" ? formatPhone(confirmed.value) : confirmed.value) : null;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      trigger={
        <Button type="button" variant="outline" className="h-11 w-full md:h-10 md:w-fit">
          <Link2 className="size-4" aria-hidden />
          {t("link")}
        </Button>
      }
      title={t("linkTitle")}
      description={t("linkBody")}
      cancelLabel={tShared("cancel")}
      submitLabel={confirmed ? t("linkConfirm") : t("find")}
      submitPending={pending}
      formProps={{ action: formAction }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="relation" value={relation} />
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="intent" value={confirmed ? "link" : "find"} />
      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
      {confirmed ? (
        <>
          <input type="hidden" name="account" value={confirmed.value} />
          <FormMessage tone="info">
            {t.rich("found", { contact: () => <Ltr>{shownContact}</Ltr> })}
          </FormMessage>
          <p className="text-sm text-text-secondary">{t("foundNext")}</p>
        </>
      ) : (
        <Field
          id={`link-account-${recordId}`}
          label={t("accountField")}
          hint={t("accountHint")}
          error={fieldError ? t(`errors.${fieldError}`) : undefined}
        >
          <Input
            id={`link-account-${recordId}`}
            name="account"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            placeholder="01012345678"
            required
            aria-invalid={fieldError ? true : undefined}
          />
        </Field>
      )}
    </DialogShell>
  );
}
