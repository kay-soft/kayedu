"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { Ban, PauseCircle, Pencil, Plus, ReceiptText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_BILLING_STATE, type BillingActionState } from "@/app/[locale]/(admin)/admin/billing/action-state";
import {
  recordOrganizationPaymentAction,
  recordPremiumPaymentAction,
  setBillingPlanAction,
  suspendOrganizationAction,
  voidPlatformPaymentAction,
} from "@/app/[locale]/(admin)/admin/billing/actions";
import { ProofFields, useProofSubmit } from "@/app/[locale]/(admin)/admin/billing/payment-proof";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  BILLING_CYCLES,
  BILLING_DEFAULT_GRACE_DAYS,
  BILLING_LIMITS,
  PLATFORM_PAYMENT_METHODS,
  premiumPaymentPeriod,
  type BillingPlan,
} from "@/lib/billing";
import { markFormsSaved } from "@/lib/client/unsaved-forms";
import { formatDay, formatMoney, formatNumber } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { piastresToInputValue } from "@/lib/money";
import { PREMIUM_PACKAGE_MONTHS, YEARLY_PLAN_MONTHS, premiumPackagePrice, type Plans } from "@/lib/plans";
import { dayMarker } from "@/lib/scheduling";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";

/**
 * The billing page's dialogs (Y21, D-Y21). Each posts an `actions.ts` Server
 * Action, which re-checks everything in `lib/db/billing.ts` — these only make
 * the rules visible and pre-fill what the plan already says. Money is typed in
 * EGP; the server parses it once into piastres (rule 2).
 */

type Dialog = { open: boolean; onOpenChange: (open: boolean) => void };

function useErrorText() {
  const t = useTranslations("AdminBilling.errors");
  return (key: string | null | undefined) => (key ? (t.has(key) ? t(key) : t("failed")) : undefined);
}

function submitWith(formAction: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  };
}

/** Closes the dialog once the action answered with a status (the toast says what happened). */
function useCloseOnSuccess(state: BillingActionState, onOpenChange: (open: boolean) => void) {
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);
}

/**
 * Records a payment, says so, and opens its own page: the receipt to send, and
 * what is kept with it (D-SUB-7). Done as the answer arrives, not in an effect:
 * on a list filtered by status the paid row, and this dialog in it, are gone by
 * the next render (`useDepartingActionState`'s reason).
 */
function useRecordPayment(action: typeof recordOrganizationPaymentAction, recorded: string) {
  const router = useRouter();
  const result = useGuardedActionState(async (previous: BillingActionState, formData: FormData) => {
    const answer = await action(previous, formData);
    if (answer.status === "recorded") {
      markFormsSaved();
      if (answer.href) router.push(answer.href);
    }
    return answer;
  }, IDLE_BILLING_STATE);
  useActionFeedback(result[0], { success: () => recorded });
  return result;
}

/** A trigger sized for a row (compact from md) or a page header. */
function triggerClass(compact?: boolean) {
  return compact ? "h-11 w-full md:h-10 md:w-auto" : "h-11 w-full sm:w-auto";
}

const day = (value: string, locale: string) => formatDay(dayMarker(value), locale);

// ── An organization's plan ─────────────────────────────────────────────────

export function BillingPlanButton({
  organizationId,
  organizationName,
  plan,
  notes,
  todayIso,
  compact,
}: {
  organizationId: string;
  organizationName: string;
  plan: BillingPlan | null;
  notes: string | null;
  todayIso: string;
  compact?: boolean;
}) {
  const t = useTranslations("AdminBilling.plan");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className={triggerClass(compact)} onClick={openDialog}>
          {plan ? <Pencil className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {plan ? t("edit") : t("set")}
        </Button>
      )}
      render={(dialog) => (
        <BillingPlanDialog {...dialog} organizationId={organizationId} organizationName={organizationName} plan={plan} notes={notes} todayIso={todayIso} />
      )}
    />
  );
}

function BillingPlanDialog({
  open,
  onOpenChange,
  organizationId,
  organizationName,
  plan,
  notes,
  todayIso,
}: Dialog & { organizationId: string; organizationName: string; plan: BillingPlan | null; notes: string | null; todayIso: string }) {
  const t = useTranslations("AdminBilling.plan");
  const tCycle = useTranslations("AdminBilling.cycles");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(setBillingPlanAction, IDLE_BILLING_STATE);
  const [cycle, setCycle] = useState<string>(plan?.cycle ?? "MONTHLY");
  useActionFeedback(state, { success: () => t("saved", { name: organizationName }) });
  useCloseOnSuccess(state, onOpenChange);
  const err = (key: string) => errorText(state.fieldErrors?.[key]);
  const billingDays = Array.from({ length: BILLING_LIMITS.billingDayMax }, (_, index) => index + 1);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={plan ? t("editTitle", { name: organizationName }) : t("setTitle", { name: organizationName })}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("save")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="organizationId" value={organizationId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="plan-price" label={t("monthlyPrice")} error={err("monthlyPrice")}>
            <Input
              id="plan-price"
              name="monthlyPrice"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={plan ? piastresToInputValue(plan.monthlyPrice) : ""}
            />
          </Field>
          <Field id="plan-cycle" label={t("cycle")} error={err("cycle")}>
            <Select id="plan-cycle" name="cycle" value={cycle} onValueChange={setCycle}>
              {BILLING_CYCLES.map((value) => (
                <option key={value} value={value}>
                  {tCycle(value)}
                </option>
              ))}
            </Select>
          </Field>
          {cycle === "CUSTOM" ? (
            <Field id="plan-custom" label={t("customMonths")} hint={t("monthsHint", { max: BILLING_LIMITS.monthsMax })} error={err("customMonths")}>
              <Input id="plan-custom" name="customMonths" inputMode="numeric" autoComplete="off" defaultValue={plan?.customMonths ?? ""} />
            </Field>
          ) : null}
          {cycle !== "MONTHLY" ? (
            <Field id="plan-period-price" label={t("periodPrice")} optional hint={t("periodPriceHint")} error={err("periodPrice")}>
              <MoneyInput
                id="plan-period-price"
                name="periodPrice"
                autoComplete="off"
                defaultValue={plan?.periodPrice ? piastresToInputValue(plan.periodPrice) : ""}
              />
            </Field>
          ) : null}
          <Field id="plan-day" label={t("billingDay")} hint={t("billingDayHint")} error={err("billingDay")}>
            <Select id="plan-day" name="billingDay" defaultValue={String(plan?.billingDay ?? 1)}>
              {billingDays.map((value) => (
                <option key={value} value={String(value)}>
                  {formatNumber(value, locale)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="plan-start" label={t("startDate")} hint={plan?.trialFrom ? t("trialHint") : undefined} error={err("startDate")}>
            <DatePicker id="plan-start" name="startDate" defaultValue={plan?.startDate ?? todayIso} todayIso={todayIso} />
          </Field>
          <Field id="plan-upfront" label={t("upfrontMonths")} optional hint={t("upfrontHint")} error={err("upfrontMonths")}>
            <Input id="plan-upfront" name="upfrontMonths" inputMode="numeric" autoComplete="off" defaultValue={plan?.upfrontMonths ?? ""} />
          </Field>
          <Field id="plan-grace" label={t("graceDays")} hint={t("graceHint")} error={err("graceDays")}>
            <Input
              id="plan-grace"
              name="graceDays"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={String(plan?.graceDays ?? BILLING_DEFAULT_GRACE_DAYS)}
            />
          </Field>
        </div>
        <Field id="plan-notes" label={t("notes")} optional hint={t("notesHint")} error={err("notes")}>
          <Textarea id="plan-notes" name="notes" rows={3} maxLength={BILLING_LIMITS.notesMax} defaultValue={notes ?? ""} />
        </Field>
      </div>
    </DialogShell>
  );
}

// ── Payment fields shared by both payment dialogs ───────────────────────────

function PaymentFields({
  prefix,
  todayIso,
  defaultAmount,
  amount,
  onAmountChange,
  pictures,
  proofError,
  fieldErrors,
}: {
  prefix: string;
  pictures: boolean;
  proofError: string | null;
  todayIso: string;
  defaultAmount?: string;
  amount?: string;
  onAmountChange?: (value: string) => void;
  fieldErrors?: Record<string, string>;
}) {
  const t = useTranslations("AdminBilling.payment");
  const tMethod = useTranslations("AdminBilling.methods");
  const errorText = useErrorText();
  const err = (key: string) => errorText(fieldErrors?.[key]);
  return (
    <>
      <Field id={`${prefix}-amount`} label={t("amount")} error={err("amount")}>
        <Input
          id={`${prefix}-amount`}
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          {...(onAmountChange
            ? { value: amount ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement>) => onAmountChange(event.currentTarget.value) }
            : { defaultValue: defaultAmount ?? "" })}
        />
      </Field>
      <Field id={`${prefix}-paid`} label={t("paidAt")} error={err("paidAt")}>
        <DatePicker id={`${prefix}-paid`} name="paidAt" defaultValue={todayIso} todayIso={todayIso} />
      </Field>
      <Field id={`${prefix}-method`} label={t("method")} error={err("method")}>
        <Select id={`${prefix}-method`} name="method" defaultValue={PLATFORM_PAYMENT_METHODS[0]}>
          {PLATFORM_PAYMENT_METHODS.map((value) => (
            <option key={value} value={value}>
              {tMethod(value)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${prefix}-reference`} label={t("reference")} optional hint={t("referenceHint")} error={err("reference")}>
        <Input id={`${prefix}-reference`} name="reference" autoComplete="off" maxLength={BILLING_LIMITS.referenceMax} />
      </Field>
      <ProofFields prefix={prefix} pictures={pictures} proofError={proofError} fieldErrors={fieldErrors} />
    </>
  );
}

// ── An organization's payment ──────────────────────────────────────────────

export function RecordOrganizationPaymentButton({
  organizationId,
  organizationName,
  next,
  todayIso,
  pictures,
  compact,
}: {
  organizationId: string;
  organizationName: string;
  next: { from: string; to: string; months: number; amount: number };
  todayIso: string;
  /** A picture of the transfer can be kept (file storage is on). */
  pictures: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("AdminBilling.payment");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant={compact ? "outline" : "default"} className={triggerClass(compact)} onClick={openDialog}>
          <ReceiptText className="size-4" aria-hidden />
          {t("record")}
        </Button>
      )}
      render={(dialog) => (
        <OrganizationPaymentDialog {...dialog} organizationId={organizationId} organizationName={organizationName} next={next} todayIso={todayIso} pictures={pictures} />
      )}
    />
  );
}

function OrganizationPaymentDialog({
  open,
  onOpenChange,
  organizationId,
  organizationName,
  next,
  todayIso,
  pictures,
}: Dialog & {
  organizationId: string;
  organizationName: string;
  next: { from: string; to: string; months: number; amount: number };
  todayIso: string;
  pictures: boolean;
}) {
  const t = useTranslations("AdminBilling.payment");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useRecordPayment(recordOrganizationPaymentAction, t("recorded", { name: organizationName }));
  const { onSubmit, preparing, proofError } = useProofSubmit(formAction);
  useCloseOnSuccess(state, onOpenChange);
  const err = (key: string) => errorText(state.fieldErrors?.[key]);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("organizationTitle", { name: organizationName })}
      description={t("organizationDescription", {
        months: next.months,
        amount: formatMoney(next.amount, locale),
        from: day(next.from, locale),
        to: day(next.to, locale),
      })}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("submit")}
      submitPending={pending || preparing}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="organizationId" value={organizationId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="org-pay-from" label={t("periodFrom")} error={err("periodFrom")}>
            <DatePicker id="org-pay-from" name="periodFrom" defaultValue={next.from} todayIso={todayIso} />
          </Field>
          <Field id="org-pay-to" label={t("periodTo")} error={err("periodTo")}>
            <DatePicker id="org-pay-to" name="periodTo" defaultValue={next.to} todayIso={todayIso} />
          </Field>
          <PaymentFields
            prefix="org-pay"
            todayIso={todayIso}
            defaultAmount={piastresToInputValue(next.amount)}
            pictures={pictures}
            proofError={proofError}
            fieldErrors={state.fieldErrors}
          />
        </div>
      </div>
    </DialogShell>
  );
}

// ── A premium payment ──────────────────────────────────────────────────────

export function RecordPremiumPaymentButton({
  userId,
  teacherName,
  premiumUntilIso,
  todayIso,
  plans,
  pictures,
  compact,
}: {
  userId: string;
  teacherName: string;
  premiumUntilIso: string | null;
  todayIso: string;
  /** The packages at the prices in force. */
  plans: Plans;
  /** A picture of the transfer can be kept (file storage is on). */
  pictures: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("AdminBilling.premiumPayment");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant={compact ? "outline" : "default"} className={triggerClass(compact)} onClick={openDialog}>
          <ReceiptText className="size-4" aria-hidden />
          {t("record")}
        </Button>
      )}
      render={(dialog) => (
        <PremiumPaymentDialog {...dialog} userId={userId} teacherName={teacherName} premiumUntilIso={premiumUntilIso} todayIso={todayIso} plans={plans} pictures={pictures} />
      )}
    />
  );
}

function PremiumPaymentDialog({
  open,
  onOpenChange,
  userId,
  teacherName,
  premiumUntilIso,
  todayIso,
  plans,
  pictures,
}: Dialog & { userId: string; teacherName: string; premiumUntilIso: string | null; todayIso: string; plans: Plans; pictures: boolean }) {
  const t = useTranslations("AdminBilling.premiumPayment");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useRecordPayment(recordPremiumPaymentAction, t("recorded", { name: teacherName }));
  const [months, setMonths] = useState("1");
  // The package's price in force, until the admin types what was really paid.
  const packageAmount = (value: string) => piastresToInputValue(premiumPackagePrice(plans, Number(value)) ?? 0);
  const [amount, setAmount] = useState(packageAmount("1"));
  const [edited, setEdited] = useState(false);
  const { onSubmit, preparing, proofError } = useProofSubmit(formAction);
  useCloseOnSuccess(state, onOpenChange);

  // A preview only: the server works the period out again from the stored premium.
  const period = premiumPaymentPeriod(premiumUntilIso ? new Date(premiumUntilIso) : null, Number(months));

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { name: teacherName })}
      description={t("description")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tShared("cancel")}
      submitLabel={t("submit")}
      submitPending={pending || preparing}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="premium-months" label={t("months")} error={errorText(state.fieldErrors?.months)}>
            <Select
              id="premium-months"
              name="months"
              value={months}
              onValueChange={(value) => {
                setMonths(value);
                if (!edited) setAmount(packageAmount(value));
              }}
            >
              {PREMIUM_PACKAGE_MONTHS.map((value) => (
                <option key={value} value={String(value)}>
                  {t("monthsOption", {
                    count: value,
                    formatted: formatNumber(value, locale),
                    price: formatMoney(premiumPackagePrice(plans, value) ?? 0, locale),
                  })}
                </option>
              ))}
            </Select>
          </Field>
          <PaymentFields
            prefix="premium-pay"
            todayIso={todayIso}
            amount={amount}
            onAmountChange={(value) => {
              setEdited(true);
              setAmount(value);
            }}
            pictures={pictures}
            proofError={proofError}
            fieldErrors={state.fieldErrors}
          />
        </div>
        <p className="rounded-lg bg-info-bg px-3 py-2 text-sm text-info-fg" aria-live="polite">
          {t(period.extend ? "previewExtend" : "previewGrant", { from: day(period.from, locale), to: day(period.to, locale) })}
          {Number(months) === YEARLY_PLAN_MONTHS ? <> {t("previewYearly")}</> : null}
        </p>
      </div>
    </DialogShell>
  );
}

// ── Void ───────────────────────────────────────────────────────────────────

export function VoidPaymentButton({ paymentId, amount, premium }: { paymentId: string; amount: number; premium: boolean }) {
  const t = useTranslations("AdminBilling.void");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full border-danger/30 text-danger-fg hover:bg-danger-bg md:h-10 md:w-auto"
          onClick={openDialog}
        >
          <Ban className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => <VoidDialog {...dialog} paymentId={paymentId} amount={amount} premium={premium} />}
    />
  );
}

function VoidDialog({ open, onOpenChange, paymentId, amount, premium }: Dialog & { paymentId: string; amount: number; premium: boolean }) {
  const t = useTranslations("AdminBilling.void");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(voidPlatformPaymentAction, IDLE_BILLING_STATE);
  const [reason, setReason] = useState("");
  useActionFeedback(state, { success: () => t("done") });
  useCloseOnSuccess(state, onOpenChange);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { amount: formatMoney(amount, locale) })}
      description={premium ? t("descriptionPremium") : t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("keep")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
      submitDisabled={reason.trim().length === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <Field id="void-reason" label={t("reason")} hint={t("reasonHint", { max: BILLING_LIMITS.voidReasonMax })} error={errorText(state.fieldErrors?.reason)}>
          <Textarea
            id="void-reason"
            name="reason"
            rows={3}
            maxLength={BILLING_LIMITS.voidReasonMax}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
        </Field>
      </div>
    </DialogShell>
  );
}

// ── Suspend (an overdue organization) ───────────────────────────────────────

export function SuspendOrganizationButton({
  organizationId,
  organizationName,
  branches,
  compact,
}: {
  organizationId: string;
  organizationName: string;
  /** Each live branch's name and whether it would move to Suspended. */
  branches: { id: string; name: string; suspendable: boolean }[];
  compact?: boolean;
}) {
  const t = useTranslations("AdminBilling.suspend");
  const none = branches.every((branch) => !branch.suspendable);
  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button
          type="button"
          variant="outline"
          className={cn(triggerClass(compact), "border-danger/30 text-danger-fg hover:bg-danger-bg")}
          onClick={openDialog}
          disabled={none}
          title={none ? t("noneSuspendable") : undefined}
        >
          <PauseCircle className="size-4" aria-hidden />
          {t("open")}
        </Button>
      )}
      render={(dialog) => (
        <SuspendDialog {...dialog} organizationId={organizationId} organizationName={organizationName} branches={branches} />
      )}
    />
  );
}

function SuspendDialog({
  open,
  onOpenChange,
  organizationId,
  organizationName,
  branches,
}: Dialog & { organizationId: string; organizationName: string; branches: { id: string; name: string; suspendable: boolean }[] }) {
  const t = useTranslations("AdminBilling.suspend");
  const tShared = useTranslations("Shared");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(suspendOrganizationAction, IDLE_BILLING_STATE);
  useActionFeedback(state, { success: (_status, result) => t("done", { count: result.suspended ?? 0 }) });
  useCloseOnSuccess(state, onOpenChange);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { name: organizationName })}
      description={t("description")}
      formProps={{ onSubmit: submitWith(formAction), noValidate: true }}
      cancelLabel={tShared("keep")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="organizationId" value={organizationId} />
      <div className="flex flex-col gap-3">
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
        <ul className="flex flex-col gap-2">
          {branches.map((branch) => (
            <li key={branch.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="min-w-0 truncate text-text-primary">{branch.name}</span>
              <span className={cn("shrink-0 text-xs", branch.suspendable ? "text-danger-fg" : "text-text-muted")}>
                {branch.suspendable ? t("willSuspend") : t("staysAsIs")}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </DialogShell>
  );
}
