"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Building2, Presentation } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { IDLE_BILLING_STATE } from "@/app/[locale]/(admin)/admin/billing/action-state";
import { giveSubscriptionAction } from "@/app/[locale]/(admin)/admin/billing/actions";
import { ProofFields, useProofSubmit } from "@/app/[locale]/(admin)/admin/billing/payment-proof";
import { searchUsersTypeAheadAction } from "@/app/[locale]/(admin)/admin/users/actions";
import { TypeAheadSearch } from "@/components/center/type-ahead-search";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { PlanPrice } from "@/components/shared/plan-price";
import { SoftLink } from "@/components/shared/soft-link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Radio } from "@/components/ui/radio";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  BILLING_LIMITS,
  DEFAULT_TRIAL_DAYS,
  PLATFORM_PAYMENT_METHODS,
  TRIAL_DAYS,
  isBillingDay,
  organizationDue,
  organizationSubscription,
  premiumPaymentPeriod,
  shiftDay,
  type BillingPlan,
} from "@/lib/billing";
import { formatDay, formatMoney, formatNumber } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres, piastresToInputValue } from "@/lib/money";
import { PREMIUM_WORKSPACES, YEARLY_PLAN_MONTHS, planByKey, planMonthPrice, plansFor, type PlanKey, type Plans } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { dayMarker } from "@/lib/scheduling";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";

export type SubscriptionCenter = { id: string; name: string; otherName: string | null; plan: BillingPlan | null; paidThrough: string | null };
/** A center with no plan yet may also start with a free trial (D-SUB-11). */
type Paying = "paid" | "unpaid" | "trial";
export type SubscriptionTeacher = { id: string; name: string; email: string | null; premiumUntilIso: string | null };

/**
 * The form of Give a subscription (D-SUB-4). The summary is worked out by the
 * same pure rules the server uses (`organizationSubscription`,
 * `premiumPaymentPeriod`); the server reads the stored plan again and decides.
 */
export function GiveSubscription({
  kind,
  centers,
  centerId,
  teacher,
  plans,
  todayIso,
  pictures,
}: {
  kind: "center" | "teacher";
  centers: SubscriptionCenter[];
  centerId: string;
  teacher: SubscriptionTeacher | null;
  plans: Plans;
  todayIso: string;
  /** A picture of the transfer can be kept (file storage is on). */
  pictures: boolean;
}) {
  const t = useTranslations("AdminBilling.give");
  const tPay = useTranslations("AdminBilling.payment");
  const tMethod = useTranslations("AdminBilling.methods");
  const tErrors = useTranslations("AdminBilling.errors");
  const locale = useLocale();
  const router = useRouter();
  const [state, formAction, pending] = useGuardedActionState(giveSubscriptionAction, IDLE_BILLING_STATE);

  const offered = plansFor(plans, kind === "center" ? "center" : "premium");
  const [chosenCenter, setChosenCenter] = useState(centerId);
  const [packageKey, setPackageKey] = useState<PlanKey>(offered[0].key);
  const [price, setPrice] = useState(piastresToInputValue(offered[0].price));
  const [startDay, setStartDay] = useState(todayIso);
  const [chosenPaying, setPaying] = useState<Paying>("paid");
  const [trialLength, setTrialLength] = useState(String(DEFAULT_TRIAL_DAYS));
  const { onSubmit, preparing, proofError } = useProofSubmit(formAction);

  useActionFeedback(state, { success: () => t("done") });
  useEffect(() => {
    if (state.status === "given" && state.href) router.push(state.href);
  }, [state, router]);

  const said = (key: string | null | undefined) => (key ? (tErrors.has(key) ? tErrors(key) : tErrors("failed")) : undefined);
  const err = (key: string) => said(state.fieldErrors?.[key]);
  const day = (value: string) => formatDay(dayMarker(value), locale);

  const center = kind === "center" ? (centers.find((row) => row.id === chosenCenter) ?? null) : null;
  const payer = center ?? teacher;
  const mayTry = center !== null && center.plan === null;
  const paying: Paying = chosenPaying === "trial" && !mayTry ? "unpaid" : chosenPaying;
  const paid = paying === "paid";
  const trialDays = paying === "trial" ? Number(trialLength) : null;
  const plan = planByKey(plans, packageKey);
  const charged = kind === "center" || paid;
  const amount = charged ? parseEgpToPiastres(price, MAX_PRICE_PIASTRES) : plan.price;
  const yearly = kind === "teacher" && plan.months === YEARLY_PLAN_MONTHS;

  const given = organizationSubscription({
    months: plan.months,
    price: amount || plan.price,
    monthPrice: planMonthPrice(plans, "center"),
    startDay: isBillingDay(startDay) ? startDay : todayIso,
    trialDays,
    current: center?.plan ? { plan: center.plan, latestPeriodTo: center.paidThrough } : null,
  });
  const premium = premiumPaymentPeriod(teacher?.premiumUntilIso ? new Date(teacher.premiumUntilIso) : null, plan.months);
  const period = kind === "center" ? given : premium;

  const standing = center
    ? !center.plan
      ? t("newCenter")
      : center.paidThrough
        ? t("centerPaid", { date: day(center.paidThrough) })
        : t("centerDue", { date: day(organizationDue(center.plan, null).nextDue) })
    : teacher
      ? premium.extend
        ? t("teacherPremium", { date: day(shiftDay(premium.from, -1)) })
        : t("teacherFree")
      : null;

  const summary: { label: string; value: ReactNode }[] = [
    { label: t("for"), value: payer ? <bdi>{payer.name}</bdi> : t("choose") },
    ...(trialDays ? [{ label: t("trialUntil"), value: day(shiftDay(given.firstDue, -1)) }] : []),
    ...(kind === "center" && !paid
      ? [{ label: center?.plan ? t("nextDue") : t("firstDue"), value: day(given.firstDue) }]
      : [{ label: t("covers"), value: t("coversValue", { from: day(period.from), to: day(period.to) }) }]),
    ...(kind === "teacher" ? [{ label: t("until"), value: day(premium.to) }] : []),
    ...(kind === "center" && paid ? [{ label: t("nextDue"), value: day(shiftDay(given.to, 1)) }] : []),
    {
      label: charged && paid ? t("received") : t("total"),
      value: !charged ? t("noCharge") : amount ? formatMoney(amount, locale) : "—",
    },
  ];

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle as="h2">{t("who")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <nav aria-label={t("kindLabel")} className={SEGMENTED_GROUP}>
              <SoftLink href={ROUTES.adminBillingNew} aria-current={kind === "center" ? "true" : undefined} className={segmentClass(kind === "center", "gap-2")}>
                <Building2 className="size-4" aria-hidden />
                {t("center")}
              </SoftLink>
              <SoftLink
                href={`${ROUTES.adminBillingNew}?kind=teacher`}
                aria-current={kind === "teacher" ? "true" : undefined}
                className={segmentClass(kind === "teacher", "gap-2")}
              >
                <Presentation className="size-4" aria-hidden />
                {t("teacher")}
              </SoftLink>
            </nav>

            {kind === "center" ? (
              <Field id="give-center" label={t("centerLabel")} error={err("payerId")}>
                <Combobox
                  id="give-center"
                  options={centers.map((row) => ({ value: row.id, label: row.name, altLabel: row.otherName }))}
                  value={chosenCenter}
                  onValueChange={setChosenCenter}
                  placeholder={t("centerPlaceholder")}
                  emptyLabel={t("centerNone")}
                  clearLabel={t("clear")}
                  openLabel={t("show")}
                />
              </Field>
            ) : teacher ? (
              <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-col">
                  <span className="font-semibold break-words text-text-primary">{teacher.name}</span>
                  {teacher.email ? (
                    <span className="truncate text-sm text-text-secondary">
                      <Ltr>{teacher.email}</Ltr>
                    </span>
                  ) : null}
                </div>
                <LinkButton href={`${ROUTES.adminBillingNew}?kind=teacher`} soft className="w-full sm:w-auto">
                  {t("change")}
                </LinkButton>
              </div>
            ) : (
              <>
                <TypeAheadSearch
                  label={t("teacherLabel")}
                  placeholder={t("teacherPlaceholder")}
                  submitLabel={t("search")}
                  search={searchUsersTypeAheadAction}
                  onSubmitValue={() => {}}
                  onSelect={(result) => router.replace(ROUTES.adminBillingNewTeacher(result.id), { scroll: false })}
                />
                {err("payerId") ? <FormMessage>{err("payerId")}</FormMessage> : null}
              </>
            )}
            {standing ? <FormMessage tone="info">{standing}</FormMessage> : null}
          </CardContent>
        </Card>

        <form
          id="give-form"
          noValidate
          className="flex min-w-0 flex-col gap-6"
          onSubmit={onSubmit}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="payerId" value={payer?.id ?? ""} />
          <input type="hidden" name="paid" value={paid ? "yes" : "no"} />
          <input type="hidden" name="trialDays" value={trialDays ?? ""} />

          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("package")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <fieldset className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <legend className="sr-only">{t("package")}</legend>
                {offered.map((option) => (
                  <Choice
                    key={option.key}
                    name="package"
                    value={option.key}
                    checked={option.key === packageKey}
                    onChoose={() => {
                      setPackageKey(option.key);
                      setPrice(piastresToInputValue(option.price));
                    }}
                  >
                    <PlanPrice plan={option} plans={plans} size="sm" />
                  </Choice>
                ))}
              </fieldset>
              {err("package") ? <FormMessage>{err("package")}</FormMessage> : null}
              {yearly ? <p className="text-sm text-text-secondary">{t("yearly", { count: formatNumber(PREMIUM_WORKSPACES.yearly, locale) })}</p> : null}
              {kind === "center" && !center?.plan ? (
                <Field id="give-start" label={t("startDay")} error={err("startDay")} className="sm:max-w-xs">
                  <DatePicker id="give-start" name="startDay" defaultValue={startDay} todayIso={todayIso} onValueChange={setStartDay} />
                </Field>
              ) : (
                <input type="hidden" name="startDay" value={todayIso} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2">{t("paidTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <fieldset className={cn("grid gap-3 sm:grid-cols-2", mayTry && "xl:grid-cols-3")}>
                <legend className="sr-only">{t("paidTitle")}</legend>
                {(["paid", "unpaid", ...(mayTry ? (["trial"] as const) : [])] as const).map((value) => {
                  const words = value === "unpaid" && kind === "teacher" ? "free" : value;
                  return (
                    <Choice key={words} name="paidChoice" value={words} checked={paying === value} onChoose={() => setPaying(value)}>
                      <span className="text-sm font-semibold text-text-primary">{t(words)}</span>
                      <span className="text-sm text-text-secondary">{t(`${words}Hint`)}</span>
                    </Choice>
                  );
                })}
              </fieldset>
              {trialDays ? (
                <Field id="give-trial" label={t("trialLength")} hint={t("trialLengthHint")} className="sm:max-w-xs">
                  <Select id="give-trial" value={trialLength} onValueChange={setTrialLength}>
                    {TRIAL_DAYS.map((value) => (
                      <option key={value} value={String(value)}>
                        {t("trialDays", { count: value })}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              {charged ? (
                <Field id="give-price" label={t("price")} hint={t(kind === "center" ? "priceHintCenter" : "priceHintTeacher")} error={err("price")}>
                  <MoneyInput id="give-price" name="price" autoComplete="off" className="sm:max-w-xs" value={price} onChange={(event) => setPrice(event.currentTarget.value)} />
                </Field>
              ) : (
                <input type="hidden" name="price" value={piastresToInputValue(plan.price)} />
              )}
              {paid ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field id="give-method" label={tPay("method")} error={err("method")}>
                    <Select id="give-method" name="method" defaultValue={PLATFORM_PAYMENT_METHODS[0]}>
                      {PLATFORM_PAYMENT_METHODS.map((value) => (
                        <option key={value} value={value}>
                          {tMethod(value)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="give-paid-at" label={tPay("paidAt")} error={err("paidAt")}>
                    <DatePicker id="give-paid-at" name="paidAt" defaultValue={todayIso} todayIso={todayIso} />
                  </Field>
                  <Field id="give-reference" label={tPay("reference")} optional hint={tPay("referenceHint")} error={err("reference")}>
                    <Input id="give-reference" name="reference" autoComplete="off" maxLength={BILLING_LIMITS.referenceMax} />
                  </Field>
                  <ProofFields prefix="give" pictures={pictures} proofError={proofError} fieldErrors={state.fieldErrors} />
                </div>
              ) : null}
            </CardContent>
          </Card>
        </form>
      </div>

      <Card className="lg:sticky lg:top-4">
        <CardHeader>
          <CardTitle as="h2">{t("summary")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {charged ? <PlanPrice plan={plan} plans={plans} price={amount || plan.price} /> : null}
          <dl className="flex flex-col gap-3" aria-live="polite">
            {summary.map((row) => (
              <div key={row.label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-text-secondary">{row.label}</dt>
                <dd className="text-sm font-medium break-words text-text-primary">{row.value}</dd>
              </div>
            ))}
          </dl>
          {kind === "center" && paying === "unpaid" ? <p className="text-sm text-warning-fg">{t("waiting")}</p> : null}
          {state.error ? <AnswerMessage answer={state}>{said(state.error)}</AnswerMessage> : null}
          <Button type="submit" form="give-form" className="h-11 w-full" disabled={!payer || pending || preparing || state.status === "given"}>
            {pending || preparing ? <Spinner /> : null}
            {t("submit")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/** One card of a choice: the whole card is the target, and the ring says which is chosen. */
function Choice({ name, value, checked, onChoose, children }: { name: string; value: string; checked: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-4 transition-ui hover:bg-surface-hover has-focus-visible:ring-2 has-focus-visible:ring-ring",
        checked ? "border-brand bg-brand/5" : "border-border",
      )}
    >
      <Radio name={name} value={value} checked={checked} onChange={onChoose} className="mt-0.5 size-4 shrink-0 accent-brand" />
      <span className="flex min-w-0 flex-col gap-1">{children}</span>
    </label>
  );
}
