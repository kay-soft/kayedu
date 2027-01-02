"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_BILLING_STATE } from "@/app/[locale]/(admin)/admin/billing/action-state";
import { setPlanPricesAction } from "@/app/[locale]/(admin)/admin/billing/actions";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { PlanPrice } from "@/components/shared/plan-price";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { parseEgpToPiastres, piastresToInputValue } from "@/lib/money";
import { PLAN_AUDIENCES, PLAN_PRICE_LIMITS, planOffer, planPriceErrors, plansFor, type PlanKey, type Plans } from "@/lib/plans";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** Edit prices (D-SUB-1): all five together, each with what the website will show while it is typed. */
export function EditPricesButton({ plans }: { plans: Plans }) {
  const t = useTranslations("AdminBilling.prices");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-auto md:h-10" onClick={openDialog}>
          <Pencil className="size-4" aria-hidden />
          {t("edit")}
        </Button>
      )}
      render={(dialog) => <PricesDialog {...dialog} plans={plans} />}
    />
  );
}

function PricesDialog({ open, onOpenChange, plans }: { open: boolean; onOpenChange: (open: boolean) => void; plans: Plans }) {
  const t = useTranslations("AdminBilling.prices");
  const tErrors = useTranslations("AdminBilling.errors");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(setPlanPricesAction, IDLE_BILLING_STATE);
  const [typed, setTyped] = useState(() => Object.fromEntries(plans.map((plan) => [plan.key, piastresToInputValue(plan.price)])) as Record<PlanKey, string>);
  useActionFeedback(state, { success: () => t("saved") });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);

  // What the website will show. The server checks the same rules again.
  const next: Plans = plans.map((plan) => ({ ...plan, price: parseEgpToPiastres(typed[plan.key], PLAN_PRICE_LIMITS.max) ?? 0 }));
  const wrong = planPriceErrors(next);
  const said = (key: string | undefined) => (key ? (tErrors.has(key) ? tErrors(key) : tErrors("failed")) : undefined);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("dialogTitle")}
      description={t("dialogDescription")}
      formProps={{
        noValidate: true,
        onSubmit: (event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("save")}
      submitPending={pending}
      submitDisabled={Object.keys(wrong).length > 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-6">
        {state.error ? <AnswerMessage answer={state}>{said(state.error)}</AnswerMessage> : null}
        {PLAN_AUDIENCES.map((audience) => (
          <fieldset key={audience} className="flex min-w-0 flex-col gap-4">
            <legend className="mb-3 text-base font-semibold text-text-primary">{t(audience)}</legend>
            {plansFor(next, audience).map((plan) => (
              <div key={plan.key} className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 sm:items-start">
                <Field id={`price-${plan.key}`} label={t("field", { months: plan.months })} error={said(wrong[plan.key] ?? state.fieldErrors?.[plan.key])}>
                  <MoneyInput
                    id={`price-${plan.key}`}
                    name={plan.key}
                    autoComplete="off"
                    value={typed[plan.key]}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setTyped((before) => ({ ...before, [plan.key]: value }));
                    }}
                  />
                </Field>
                <div className="flex flex-col gap-1.5 rounded-lg bg-surface-subtle p-3">
                  <span className="text-xs text-text-secondary">{t("shown")}</span>
                  {plan.price > 0 ? <PlanPrice plan={plan} plans={next} size="sm" /> : <span className="text-sm text-text-muted">—</span>}
                  {plan.months > 1 && plan.price > 0 && !wrong[plan.key] && planOffer(next, audience, plan.months, plan.price).saving === 0 ? (
                    <span className="text-xs text-text-secondary">{t("noOffer")}</span>
                  ) : null}
                </div>
              </div>
            ))}
          </fieldset>
        ))}
      </div>
    </DialogShell>
  );
}
