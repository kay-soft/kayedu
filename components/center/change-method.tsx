"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { correctPaymentMethodAction } from "@/app/[locale]/(center)/method-correction-actions";
import { PaidWithFields } from "@/components/center/paid-with-fields";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { MethodCorrections } from "@/components/shared/method-corrections";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { PaidWithText } from "@/components/shared/paid-with-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { METHOD_REASON_MAX, type CorrectableRow, type RowMethod } from "@/lib/method-correction";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_METHOD_CORRECTION, type MethodCorrectionActionState } from "@/lib/validation/method-correction";

/** Where the form goes: a branch's action by default, a private workspace's own with its ids. */
export type ChangeMethodScope = {
  action: (state: MethodCorrectionActionState, formData: FormData) => Promise<MethodCorrectionActionState>;
  fields: Record<string, string>;
};

/** Is there another method to change it to? A branch with one method, and a workspace's hidden Cash, have none. */
export function hasOtherMethod(row: Pick<CorrectableRow, "parts">, methods: readonly PaymentMethodOption[]): boolean {
  return row.parts.length === 1 ? methods.some((method) => method.id !== row.parts[0].paymentMethodId) : methods.length > 0;
}

/**
 * **Change payment method** (BUG1B, D-BUG1B; docs/04 §11.66) — how a recorded
 * amount was paid, on a closed session and a paid settlement too. It shows the
 * method now and the amount, which cannot be typed; the right method is never
 * chosen for the person; and a short reason is required. If someone else
 * corrected the row meanwhile, the dialog stays open and says the method it has.
 */
export function ChangeMethodDialog({
  open,
  onOpenChange,
  row,
  methods,
  about,
  scope,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: CorrectableRow;
  methods: PaymentMethodOption[];
  /** Whose money it is, in a few words: a student, a teacher, an expense. */
  about?: string;
  scope?: ChangeMethodScope;
}) {
  const t = useTranslations("MethodCorrection");
  const tErrors = useTranslations("MethodCorrection.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const router = useRouter();
  const [state, formAction, pending] = useGuardedActionState(
    async (previous: MethodCorrectionActionState, formData: FormData) => {
      const next = await (scope?.action ?? correctPaymentMethodAction)(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_METHOD_CORRECTION,
  );
  useActionFeedback(state, { success: t("saved") });
  // The row moved under this dialog: fetch it, so the next press is about what it says now.
  useEffect(() => {
    if (state.error === "changedMeanwhile") router.refresh();
  }, [state, router]);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("action")}
      description={[about, t("sameAmount", { amount: formatMoney(row.total, locale) })].filter(Boolean).join(" · ")}
      formProps={{ action: formAction }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="kind" value={row.kind} />
      <input type="hidden" name="id" value={row.id} />
      <input type="hidden" name="seen" value={row.seen} />
      {Object.entries(scope?.fields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <MutationIdField />
      <CorrectionFields row={row} methods={methods} state={state} error={state.error ? tErrors(state.error) : null} />
    </DialogShell>
  );
}

/** Mounted with each opening, so a dialog opened again starts empty; a refusal keeps what was typed. */
function CorrectionFields({
  row,
  methods,
  state,
  error,
}: {
  row: CorrectableRow;
  methods: PaymentMethodOption[];
  state: MethodCorrectionActionState;
  error: string | null;
}) {
  const t = useTranslations("MethodCorrection");
  const tErrors = useTranslations("MethodCorrection.errors");
  const [reason, setReason] = useState("");
  // An answer from before this opening is not about it.
  const [first] = useState(state);
  const fresh = state !== first;
  const now = fresh && state.now ? state.now : row.parts;
  const paidWithError = fresh ? state.fieldErrors?.paidWith : undefined;
  const reasonError = fresh ? state.fieldErrors?.reason : undefined;
  return (
    <div className="flex flex-col gap-4">
      {fresh && error ? <AnswerMessage answer={state}>{error}</AnswerMessage> : null}
      <p className="text-sm text-text-secondary" data-method-now>
        {t.rich("now", { method: () => <span className="font-medium text-text-primary"><PaidWithText parts={now} /></span> })}
      </p>
      <PaidWithFields
        methods={methods}
        total={row.total}
        label={t("newMethod")}
        current={row.parts}
        mayDivide={row.kind === "settlement"}
        error={paidWithError ? tErrors(paidWithError) : null}
        onEdit={() => {}}
      />
      <Field id="method-reason" label={t("reason")} hint={t("reasonHint")} error={reasonError ? tErrors(reasonError) : undefined}>
        <Input
          id="method-reason"
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          maxLength={METHOD_REASON_MAX}
          autoComplete="off"
        />
      </Field>
    </div>
  );
}

/**
 * A list row's method under its name: what it was before, then the button. The
 * one way a screen shows both; it renders nothing for a row never corrected
 * that this person may not change.
 */
export function MethodRecord({
  method,
  methods,
  about,
  timeZone,
  scope,
  className,
  buttonClassName,
}: {
  method: RowMethod;
  /** The active methods to choose from. */
  methods: PaymentMethodOption[];
  about?: string;
  timeZone: string;
  scope?: ChangeMethodScope;
  className?: string;
  buttonClassName?: string;
}) {
  const changeable = method.change !== null && hasOtherMethod(method.change, methods);
  if (!changeable && method.corrections.length === 0) return null;
  return (
    <div className={cn("flex min-w-0 flex-col items-start gap-1", className)}>
      <MethodCorrections corrections={method.corrections} timeZone={timeZone} />
      {method.change ? (
        <ChangeMethodButton row={method.change} methods={methods} about={about} scope={scope} className={buttonClassName} />
      ) : null}
    </div>
  );
}

/** The row's own button, for a list whose rows have no menu. Shows nothing when there is no other method. */
export function ChangeMethodButton({
  row,
  methods,
  about,
  scope,
  className,
  compact = false,
}: {
  row: CorrectableRow;
  methods: PaymentMethodOption[];
  about?: string;
  scope?: ChangeMethodScope;
  className?: string;
  /** In a table's narrow column the words are the button's tooltip; on a card they are written. */
  compact?: boolean;
}) {
  const t = useTranslations("MethodCorrection");
  const [open, setOpen] = useState(false);
  if (!hasOtherMethod(row, methods)) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className={cn("h-11 px-4 md:h-10", compact && "w-full tbl:w-10 tbl:px-0", className)}
        aria-label={about ? t("actionFor", { name: about }) : undefined}
        title={compact ? t("action") : undefined}
        onClick={() => setOpen(true)}
      >
        <ArrowLeftRight className="size-4" aria-hidden />
        {compact ? <span className="tbl:sr-only">{t("action")}</span> : t("action")}
      </Button>
      <ChangeMethodDialog open={open} onOpenChange={setOpen} row={row} methods={methods} about={about} scope={scope} />
    </>
  );
}
