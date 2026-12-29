"use client";

import { startTransition, useRef, useState, type FormEvent } from "react";
import { Paperclip, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_BILLING_STATE } from "@/app/[locale]/(admin)/admin/billing/action-state";
import { addPaymentProofAction, removePaymentProofAction } from "@/app/[locale]/(admin)/admin/billing/actions";
import { shrinkImageForUpload } from "@/components/center/resize-image";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { BILLING_LIMITS } from "@/lib/billing";
import { MAX_PROOF_BYTES } from "@/lib/storage-paths";
import { useDepartingActionState } from "@/lib/ui/action-feedback";

/** A phone's screenshot stays readable at this size. */
const PROOF_EDGE = 2000;

function useErrorText() {
  const t = useTranslations("AdminBilling.errors");
  return (key: string | null | undefined) => (key ? (t.has(key) ? t(key) : t("failed")) : undefined);
}

/**
 * Submits a payment form that may carry a picture (D-SUB-8): the picture is made
 * small in the browser first, and a second press while that runs does nothing.
 * One that stays too large is said under its field and nothing is sent.
 */
export function useProofSubmit(formAction: (formData: FormData) => void) {
  const [preparing, setPreparing] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const busy = useRef(false);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    const formData = new FormData(event.currentTarget);
    const picture = formData.get("proof");
    setTooLarge(false);
    if (picture instanceof File && picture.size > 0) {
      busy.current = true;
      setPreparing(true);
      const small = await shrinkImageForUpload(picture, MAX_PROOF_BYTES, PROOF_EDGE).catch(() => picture);
      busy.current = false;
      setPreparing(false);
      if (small.size > MAX_PROOF_BYTES) {
        setTooLarge(true);
        return;
      }
      formData.set("proof", small);
    } else {
      formData.delete("proof");
    }
    startTransition(() => formAction(formData));
  };
  return { onSubmit, preparing, proofError: tooLarge ? "proofTooLarge" : null };
}

/** The picture of a transfer, and a note: what KayEdu keeps to remember a payment by. `pictures` is off when files can not be stored. */
export function ProofFields({
  prefix,
  pictures,
  proofError,
  fieldErrors,
}: {
  prefix: string;
  pictures: boolean;
  proofError: string | null;
  fieldErrors?: Record<string, string>;
}) {
  const t = useTranslations("AdminBilling.proof");
  const errorText = useErrorText();
  return (
    <>
      {pictures ? (
        <Field id={`${prefix}-proof`} label={t("picture")} optional hint={t("pictureHint")} error={errorText(proofError ?? fieldErrors?.proof)}>
          <Input id={`${prefix}-proof`} name="proof" type="file" accept="image/png,image/jpeg,image/webp" className="py-2.5" />
        </Field>
      ) : null}
      <Field id={`${prefix}-proof-note`} label={t("note")} optional hint={t("noteHint")} error={errorText(fieldErrors?.proofNote)}>
        <Textarea id={`${prefix}-proof-note`} name="proofNote" rows={2} maxLength={BILLING_LIMITS.proofNoteMax} />
      </Field>
    </>
  );
}

/** Adds one more to a payment already recorded. Given a new `key` after each one, so it starts empty. */
export function AddProofForm({ paymentId, pictures }: { paymentId: string; pictures: boolean }) {
  const t = useTranslations("AdminBilling.proof");
  const errorText = useErrorText();
  const locale = useLocale();
  // Each one kept starts this form over, and each removed takes its row away: the answer is said as it arrives.
  const [state, formAction, pending] = useDepartingActionState(addPaymentProofAction, IDLE_BILLING_STATE, {
    success: () => t("added"),
    error: (key) => errorText(key) ?? key,
  });
  const { onSubmit, preparing, proofError } = useProofSubmit(formAction);
  const waiting = pending || preparing;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <ProofFields prefix="add" pictures={pictures} proofError={proofError} fieldErrors={state.fieldErrors} />
      <Button type="submit" variant="outline" className="h-11 w-full sm:w-auto sm:self-start" disabled={waiting}>
        {waiting ? <Spinner /> : <Paperclip className="size-4" aria-hidden />}
        {t("add")}
      </Button>
    </form>
  );
}

export function RemoveProofButton({ proofId }: { proofId: string }) {
  const t = useTranslations("AdminBilling.proof");
  const errorText = useErrorText();
  const locale = useLocale();
  const [, formAction] = useDepartingActionState(removePaymentProofAction, IDLE_BILLING_STATE, {
    success: () => t("removed"),
    error: (key) => errorText(key) ?? key,
  });
  return (
    <ConfirmAction
      label={t("remove")}
      icon={<Trash2 className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full sm:w-auto md:h-10"
      title={t("removeTitle")}
      description={t("removeDescription")}
      action={formAction}
      fields={{ locale, proofId }}
    />
  );
}
