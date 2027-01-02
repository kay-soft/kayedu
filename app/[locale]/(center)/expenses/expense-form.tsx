"use client";

import { startTransition, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { createExpenseAction } from "@/app/[locale]/(center)/expenses/actions";
import { Field } from "@/components/shared/field";
import { ErrorSummary } from "@/components/shared/error-summary";
import { AnswerMessage } from "@/components/shared/answer-message";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { SubmitButton } from "@/components/shared/submit-button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import { IDLE_ACTION_STATE, type ActionState } from "@/lib/validation/form";
import { expenseCreateSchema } from "@/lib/validation/analytics";
import { defaultPayoutMethodId } from "@/lib/validation/paid-with";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { DraftNote } from "@/components/shared/draft-note";
import { FormDraft } from "@/lib/client/form-draft";

export type ExpenseCategoryOption = { value: string; label: string };

/**
 * Add-expense form (spec §4.1 item 6: category, amount, how it was paid
 * (BUG1), date, note). One
 * submit records an append-and-audit `Expense` row (`createExpenseAction`) —
 * there is no in-place edit, matching the money-adjacent "correct by
 * void/delete, not silent overwrite" spirit (CLAUDE.md rule 2).
 */
function ExpenseFormFields({
  categories,
  methods,
  rowCount,
  todayIso,
}: {
  categories: ExpenseCategoryOption[];
  /** The branch's active payment methods; the form starts on Cash. */
  methods: PaymentMethodOption[];
  /** Remounts the form (clearing it) after a successful create. */
  rowCount: number;
  /** The centre's calendar day (R7b), computed on the server — never the browser's. */
  todayIso: string;
}) {
  const t = useTranslations("Expenses");
  const tErrors = useTranslations("Expenses.errors");
  const tPaidWith = useTranslations("PaidWith");
  const locale = useLocale();
  // A saved form is over: the next one is empty and has its own number, also
  // when the list's filter hides the new row and the row count stays the same.
  const [saved, setSaved] = useState(0);
  const [state, formAction] = useGuardedActionState(async (previous: ActionState, formData: FormData) => {
    const next = await createExpenseAction(previous, formData);
    if (next.status) setSaved((count) => count + 1);
    return next;
  }, IDLE_ACTION_STATE);
  // The action's own schema, run before the round trip (docs/04 §14.2).
  const { clientErrors, check } = useClientValidation(expenseCreateSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: tToast("expenseAdded") });

  return (
    // `startTransition` with the form's own FormData, not `<form action>`: React
    // 19 resets an uncontrolled form once its action returns, so a refused
    // amount cleared everything typed (DES, docs/04 §14.7). A success still
    // empties it — the key follows the row count.
    <form
      key={`expense-${rowCount}-${saved}`}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
    if (!check(event.currentTarget, formData)) return;
        startTransition(() => formAction(formData));
      }}
      className="flex flex-col gap-4"
      noValidate
    >
      <DraftNote />
      <input type="hidden" name="locale" value={locale} />
      <MutationIdField />

      <ErrorSummary fieldErrors={fieldErrors} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Field
          id="expense-categoryId"
          label={t("fields.category")}
          optional
          error={fieldErrors?.categoryId ? tErrors(fieldErrors.categoryId) : undefined}
        >
          <Select id="expense-categoryId" name="categoryId" defaultValue="">
            <option value="">{t("fields.categoryNone")}</option>
            {categories.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          id="expense-amount"
          label={t("fields.amount")}
          hint={t("fields.amountHint")}
          error={fieldErrors?.amount ? tErrors(fieldErrors.amount) : undefined}
        >
          <MoneyInput
            id="expense-amount"
            name="amount"
            required
          />
        </Field>

        <Field
          id="expense-paymentMethodId"
          label={tPaidWith("label")}
          error={fieldErrors?.paymentMethodId ? tErrors(fieldErrors.paymentMethodId) : undefined}
        >
          <Select
            id="expense-paymentMethodId"
            name="paymentMethodId"
            defaultValue={defaultPayoutMethodId(methods)}
            options={methods.map((method) => ({ value: method.id, label: method.name }))}
            aria-invalid={fieldErrors?.paymentMethodId ? true : undefined}
          />
        </Field>

        <Field
          id="expense-date"
          label={t("fields.date")}
          error={fieldErrors?.date ? tErrors(fieldErrors.date) : undefined}
        >
          <DatePicker
            id="expense-date"
            name="date"
            defaultValue={todayIso}
            todayIso={todayIso}
            required
          />
        </Field>

        <Field
          id="expense-note"
          label={t("fields.note")}
          optional
          error={fieldErrors?.note ? tErrors(fieldErrors.note) : undefined}
        >
          <Input id="expense-note" name="note" maxLength={200} placeholder={t("fields.notePlaceholder")} />
        </Field>
      </div>

      {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <SubmitButton className="w-full sm:w-auto sm:self-start">{t("add")}</SubmitButton>
    </form>
  );
}

/** AA3: what is typed here survives a language switch (docs/02 §8). */
export function ExpenseForm(props: Parameters<typeof ExpenseFormFields>[0]) {
  return (
    <FormDraft form="expense">
      <ExpenseFormFields {...props} />
    </FormDraft>
  );
}
