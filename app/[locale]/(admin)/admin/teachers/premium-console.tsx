"use client";

import { useCallback } from "react";
import { Search, UserX } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  IDLE_PREMIUM_ACTION_STATE,
  type PremiumAccountView,
  type PremiumActionState,
} from "@/app/[locale]/(admin)/admin/teachers/action-state";
import {
  extendPremiumAction,
  grantPremiumAction,
  lookupPremiumAccountAction,
  revokePremiumAction,
} from "@/app/[locale]/(admin)/admin/teachers/actions";
import { TeacherWorkspacesList } from "@/components/admin/workspace-view-open";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EmptyState } from "@/components/shared/empty-state";
import { DetailRow } from "@/components/shared/field";
import { FILTER_ROW_CLASS, FilterBarAction, FilterField } from "@/components/shared/filter-bar";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FieldError } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { PremiumStatusBadge, premiumDayLabel } from "@/components/shared/premium-status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/**
 * The Teachers page's one control (W6, D-W35): an exact-email lookup, then the
 * matched account's status and its actions — Grant (no period now or ahead),
 * Extend and Revoke (premium now, or starting later — AA2). One state for the lookup and every write, so the
 * card always shows the account as the server last answered it. No list, no
 * partial search: an unknown email gets the same neutral line every time.
 *
 * AA2 (T34, T57): both forms are the filter row (`FILTER_ROW_CLASS`) — Find and
 * Grant / Extend sit in its action slot, level with the fields and as tall;
 * the hint and any error go under the row. Grant and Extend take a **Start
 * date** and an **End date**.
 */
export function PremiumConsole({ todayIso, latestIso }: { todayIso: string; latestIso: string }) {
  const t = useTranslations("AdminPremium");
  const locale = useLocale();

  const run = useCallback(async (previous: PremiumActionState, formData: FormData) => {
    switch (formData.get("intent")) {
      case "grant":
        return grantPremiumAction(previous, formData);
      case "extend":
        return extendPremiumAction(previous, formData);
      case "revoke":
        return revokePremiumAction(previous, formData);
      default:
        return lookupPremiumAccountAction(previous, formData);
    }
  }, []);
  const [state, dispatch] = useGuardedActionState(run, IDLE_PREMIUM_ACTION_STATE);
  useActionFeedback(state, { success: (status) => t(`saved.${status}`) });

  const lookupError = state.fieldErrors?.email;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("lookup.title")}</CardTitle>
          <CardDescription>{t("lookup.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={dispatch} noValidate className="flex flex-col gap-2">
            <input type="hidden" name="intent" value="lookup" />
            <input type="hidden" name="locale" value={locale} />
            <div className={FILTER_ROW_CLASS}>
              <FilterField label={t("lookup.label")} htmlFor="premium-lookup-email" className="sm:max-w-md sm:flex-1">
                <Input
                  id="premium-lookup-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  spellCheck={false}
                  dir="ltr"
                  required
                  aria-invalid={lookupError ? true : undefined}
                  aria-describedby={lookupError ? "premium-lookup-error premium-lookup-hint" : "premium-lookup-hint"}
                />
              </FilterField>
              <FilterBarAction>
                <SubmitButton pendingLabel={t("lookup.searching")}>
                  <Search className="size-4" aria-hidden />
                  {t("lookup.submit")}
                </SubmitButton>
              </FilterBarAction>
            </div>
            <p id="premium-lookup-hint" className="text-xs text-text-secondary">{t("lookup.hint")}</p>
            {lookupError ? <FieldError id="premium-lookup-error">{t(`errors.${lookupError}`)}</FieldError> : null}
          </form>
        </CardContent>
      </Card>

      <div aria-live="polite" className="flex flex-col gap-3">
        {state.error && state.account === undefined ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
        {state.account === null ? (
          <EmptyState compact icon={<UserX />} title={t("noMatch")} />
        ) : state.account ? (
          <AccountCard
            key={state.account.userId}
            account={state.account}
            state={state}
            dispatch={dispatch}
            todayIso={todayIso}
            latestIso={latestIso}
          />
        ) : null}
      </div>
    </div>
  );
}

function AccountCard({
  account,
  state,
  dispatch,
  todayIso,
  latestIso,
}: {
  account: PremiumAccountView;
  state: PremiumActionState;
  dispatch: (formData: FormData) => void;
  todayIso: string;
  latestIso: string;
}) {
  const t = useTranslations("AdminPremium");
  const locale = useLocale();
  const { status } = account;
  // A period that has not ended — running, or starting later (AA2) — is extended, never granted over.
  const held = status.kind === "active" || status.kind === "scheduled";
  const startDay = (held ? status.startDay : null) ?? todayIso;
  const max = premiumDayLabel(latestIso, locale);
  const startError = state.fieldErrors?.startDay;
  const endError = state.fieldErrors?.endDay ?? state.fieldErrors?.userId;

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words">{account.name}</span>
          <PremiumStatusBadge status={status} />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl>
          <DetailRow label={t("account.email")} value={account.email} ltr />
          {held && status.startDay ? <DetailRow label={t("account.from")} value={premiumDayLabel(status.startDay, locale)} /> : null}
          {held ? <DetailRow label={t("account.until")} value={premiumDayLabel(status.endDay, locale)} /> : null}
          {held ? (
            <DetailRow
              label={t("account.plan")}
              value={
                account.yearlyUntilDay
                  ? t("account.planYearly", { date: premiumDayLabel(account.yearlyUntilDay, locale) })
                  : t("account.planStandard")
              }
            />
          ) : null}
        </dl>

        {/* Grant or Extend: one form, a start and an end (AA2). Keyed on the
            stored period, so the pickers start again from what was saved. */}
        <form
          key={held ? `${status.startDay}:${status.endDay}:${account.yearlyUntilDay}` : "grant"}
          action={dispatch}
          className="flex flex-col gap-2"
        >
          <input type="hidden" name="intent" value={held ? "extend" : "grant"} />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="userId" value={account.userId} />
          <div className={FILTER_ROW_CLASS}>
            <FilterField label={t("startLabel")} htmlFor="premium-start-day" className="sm:min-w-48 sm:max-w-64 sm:flex-1">
              <DatePicker
                id="premium-start-day"
                name="startDay"
                defaultValue={startDay}
                todayIso={todayIso}
                required
                aria-invalid={startError ? true : undefined}
              />
            </FilterField>
            <FilterField
              label={held ? t("extend.label") : t("grant.label")}
              htmlFor="premium-end-day"
              className="sm:min-w-48 sm:max-w-64 sm:flex-1"
            >
              <DatePicker
                id="premium-end-day"
                name="endDay"
                todayIso={todayIso}
                required
                aria-invalid={endError ? true : undefined}
              />
            </FilterField>
            <FilterBarAction>
              <SubmitButton>{held ? t("extend.submit") : t("grant.submit")}</SubmitButton>
            </FilterBarAction>
          </div>
          <p className="text-xs text-text-secondary">{t("endDayHint", { max })}</p>
          {/* BUG6 (D-BUG6-2): a yearly plan allows more workspaces. A 12-month payment on Billing marks it by itself. */}
          <label
            htmlFor="premium-yearly"
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2 text-sm text-text-primary"
          >
            <Checkbox id="premium-yearly" name="yearly" value="on" className="mt-0.5" />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{t("yearly.label")}</span>
              <span className="text-xs text-text-secondary">{held ? t("yearly.hintExtend") : t("yearly.hintGrant")}</span>
            </span>
          </label>
          {startError ? <FieldError>{t(`errors.${startError}`, { max })}</FieldError> : null}
          {endError ? <FieldError>{t(`errors.${endError}`, { max })}</FieldError> : null}
        </form>

        {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}

        {held ? (
          <div className="flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-text-secondary">{t("revoke.hint")}</p>
            <ConfirmAction
              label={t("revoke.trigger")}
              variant="outline"
              triggerClassName="h-11 w-full sm:w-auto"
              title={t("revoke.title")}
              description={t("revoke.description", { name: account.name })}
              confirmLabel={t("revoke.confirm")}
              action={dispatch}
              fields={{ intent: "revoke", locale, userId: account.userId }}
            />
          </div>
        ) : null}

        {/* AA10 (T37, D-AA10-10): the teacher's own workspaces, each opened read-only as a support session. */}
        <section aria-labelledby="premium-workspaces-title" className="flex flex-col gap-2 border-t border-border-subtle pt-4">
          <h3 id="premium-workspaces-title" className="text-sm font-semibold text-text-primary">
            {t("workspaces.title")}
          </h3>
          <p className="text-xs text-text-secondary">{t("workspaces.hint")}</p>
          <TeacherWorkspacesList workspaces={account.workspaces} />
        </section>
      </CardContent>
    </Card>
  );
}
