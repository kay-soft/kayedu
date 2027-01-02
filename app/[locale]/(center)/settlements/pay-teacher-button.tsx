"use client";

import { HandCoins } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createSessionSettlementAction,
  payAllForTeacherAction,
} from "@/app/[locale]/(center)/settlements/actions";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { PayoutConfirm } from "@/components/center/payout-confirm";
import { AnswerMessage } from "@/components/shared/answer-message";
import { formatMoney, formatNumber } from "@/lib/format";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_SETTLEMENT_STATE, type SettlementActionState } from "@/lib/validation/settlements";

function useSettlementErrors() {
  const tErrors = useTranslations("Settlements.errors");
  return (error: string) => (tErrors.has(error) ? tErrors(error) : tErrors("forbidden"));
}

/**
 * **Pay teacher (Y12, D-Y12 item 2)** — one closed session's teacher share,
 * paid in one step. The confirm names the teacher and the amount; the form
 * posts that amount back (`expectedTotal`), so a share that moved since the
 * page loaded is refused, never paid unseen. It also asks how it was paid: one
 * method, or a split that makes the exact amount (BUG1, D-BUG1-2). On success
 * the row re-renders as Settled with its Print slip link (the action
 * revalidates the page), and a toast says what was paid.
 */
export function PayTeacherButton({
  sessionId,
  amount,
  teacherName,
  methods,
  className,
}: {
  sessionId: string;
  /** Piastres — the session's payable teacher share. */
  amount: number;
  teacherName: string;
  /** The branch's active payment methods. */
  methods: PaymentMethodOption[];
  className?: string;
}) {
  const t = useTranslations("Settlements");
  const locale = useLocale();
  const errorText = useSettlementErrors();
  const [state, formAction] = useGuardedActionState(createSessionSettlementAction, IDLE_SETTLEMENT_STATE);
  usePaidToast(state);
  const money = formatMoney(amount, locale);

  return (
    <div className="flex flex-col items-stretch gap-2 md:items-end">
      {state.error ? <AnswerMessage answer={state} className="text-xs">{errorText(state.error)}</AnswerMessage> : null}
      <PayoutConfirm
        methods={methods}
        total={amount}
        label={t("payTeacher")}
        icon={<HandCoins className="size-4" aria-hidden />}
        variant="default"
        tone="default"
        triggerClassName={className ?? "w-full md:w-auto"}
        title={t("payConfirmTitle", { teacher: teacherName, amount: money })}
        description={t("payConfirmBody")}
        confirmLabel={t("payConfirm", { amount: money })}
        action={formAction}
        fields={{ locale, sessionId, expectedTotal: String(amount) }}
      />
    </div>
  );
}

/**
 * **"Pay all for <teacher>" (Y12, D-Y12 item 4)** — every session the list
 * shows for this teacher, one paid settlement each, all or none. The ids and
 * the total the confirm showed are posted back; anything that moved since
 * refuses the whole batch (`listChanged`). One split covers the total, and the
 * server divides it over the sessions, oldest first (BUG1, D-BUG1-3).
 */
export function PayAllForTeacherButton({
  teacherId,
  teacherName,
  sessionIds,
  total,
  methods,
}: {
  teacherId: string;
  teacherName: string;
  sessionIds: string[];
  total: number;
  methods: PaymentMethodOption[];
}) {
  const t = useTranslations("Settlements.held");
  const locale = useLocale();
  const errorText = useSettlementErrors();
  const [state, formAction] = useGuardedActionState(payAllForTeacherAction, IDLE_SETTLEMENT_STATE);
  usePaidToast(state);
  const money = formatMoney(total, locale);
  const count = formatNumber(sessionIds.length, locale);

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      {state.error ? <AnswerMessage answer={state} className="text-xs">{errorText(state.error)}</AnswerMessage> : null}
      <PayoutConfirm
        methods={methods}
        total={total}
        label={t("payAll", { teacher: teacherName })}
        icon={<HandCoins className="size-4" aria-hidden />}
        variant="default"
        tone="default"
        triggerClassName="w-full sm:w-auto"
        title={t("payAllTitle", { teacher: teacherName, amount: money, count: sessionIds.length, countLabel: count })}
        description={t("payAllBody")}
        confirmLabel={t("payAllConfirm", { amount: money })}
        action={formAction}
        fields={{ locale, teacherId, sessionIds: sessionIds.join(","), expectedTotal: String(total) }}
      />
    </div>
  );
}

function usePaidToast(state: SettlementActionState) {
  const t = useTranslations("Settlements");
  const locale = useLocale();
  useActionFeedback(state, {
    success: (status, result) =>
      status === "paid" && result.paid
        ? result.paid.sessions === 1
          ? t("paidToast", { amount: formatMoney(result.paid.total, locale) })
          : t("paidAllToast", {
              count: result.paid.sessions,
              countLabel: formatNumber(result.paid.sessions, locale),
              amount: formatMoney(result.paid.total, locale),
            })
        : null,
  });
}
