"use client";

import { startTransition, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { DialogShell } from "@/components/shared/dialog-shell";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { RESERVATION_COOLDOWN_DAYS } from "@/lib/capacity";
import { formatNumber } from "@/lib/format";
import { joiningToken, joiningTotal, type JoiningNumbers, type JoiningReport } from "@/lib/joining-options";
import { ROUTES } from "@/lib/routes";

/** What the two actions that change a joining option answer (`lib/db/joining-options.ts`). */
type JoiningState = { error?: string; joining?: JoiningNumbers; joined?: JoiningReport };

/**
 * BUG2 (note 3, docs/04 §11.15) — **one confirmation, with the numbers, before
 * a joining option that answers waiting requests is saved.** Edit class and a
 * revision's Online booking send their form through `formProps`; the server
 * refuses with how many requests the change would approve or decline, this asks
 * once, and the same form is sent again with those numbers. If more students
 * asked in between, the new numbers are asked about.
 *
 * The form is sent from `onSubmit`, not only `action`: React empties a form
 * after its action, and "Go back" has to find every field as it was chosen. A
 * button with its own action (Delete) carries `data-own-action`.
 */
export function useJoiningConfirmation(
  state: JoiningState,
  send: (formData: FormData) => void,
  pending: boolean,
): { formProps: { action: (formData: FormData) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }; dialog: ReactNode } {
  const sent = useRef<FormData | null>(null);
  // The numbers already agreed to: a clash asked about next does not ask for them again.
  const agreed = useRef<string | null>(null);
  const [closed, setClosed] = useState<JoiningState | null>(null);
  const numbers = state.error === "joiningNeedsConfirmation" && closed !== state ? (state.joining ?? null) : null;

  function submit(formData: FormData) {
    // An agreement is for the save it was given for: once that went through, the next one asks again.
    if (!state.error) agreed.current = null;
    if (agreed.current) formData.set("confirmJoining", agreed.current);
    sent.current = formData;
    startTransition(() => send(formData));
  }

  function confirm(shown: JoiningNumbers) {
    if (!sent.current) return;
    agreed.current = joiningToken(shown);
    const again = new FormData();
    sent.current.forEach((value, key) => again.append(key, value));
    submit(again);
  }

  return {
    formProps: {
      action: submit,
      onSubmit: (event) => {
        if ((event.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-own-action")) return;
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      },
    },
    dialog: (
      <JoiningConfirmDialog numbers={numbers} pending={pending} onClose={() => setClosed(state)} onConfirm={confirm} />
    ),
  };
}

function JoiningConfirmDialog({
  numbers,
  pending,
  onClose,
  onConfirm,
}: {
  numbers: JoiningNumbers | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (numbers: JoiningNumbers) => void;
}) {
  const t = useTranslations("Joining");
  const approves = numbers !== null && numbers.approveEnrolments + numbers.approveBookings > 0;
  const declines = numbers !== null && numbers.declineEnrolments + numbers.declineBookings > 0;

  return (
    <DialogShell
      open={numbers !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="narrow"
      title={t("title", { count: numbers ? joiningTotal(numbers) : 0 })}
      cancelLabel={t("goBack")}
      submitLabel={t("confirm")}
      submitPending={pending}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          // Opened from the form it asks about: React hands a portal's submit on to it.
          event.stopPropagation();
          if (numbers) onConfirm(numbers);
        },
      }}
    >
      <div className="flex flex-col gap-3 text-sm text-text-secondary">
        <ul className="flex flex-col gap-1 font-medium text-text-primary">
          {numbers
            ? (["approveEnrolments", "approveBookings", "declineEnrolments", "declineBookings"] as const)
                .filter((key) => numbers[key] > 0)
                .map((key) => <li key={key}>{t(key, { count: numbers[key] })}</li>)
            : null}
        </ul>
        {approves ? <p>{t("approveHint")}</p> : null}
        {declines ? <p>{t("declineHint")}</p> : null}
        {numbers && numbers.declineEnrolments > 0 ? <p>{t("cooldownHint", { count: RESERVATION_COOLDOWN_DAYS })}</p> : null}
      </div>
    </DialogShell>
  );
}

/** After the save: how many were approved or declined, and which still wait and why. */
export function JoiningReportNotice({ report }: { report?: JoiningReport }) {
  const t = useTranslations("Joining");
  const locale = useLocale();
  if (!report) return null;
  const waiting = report.left.reduce((sum, row) => sum + row.count, 0);

  return (
    <div className="flex flex-col gap-2">
      {report.approved > 0 ? <FormMessage tone="success">{t("approved", { count: report.approved })}</FormMessage> : null}
      {report.declined > 0 ? <FormMessage tone="success">{t("declined", { count: report.declined })}</FormMessage> : null}
      {waiting > 0 ? (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg">
          <p className="font-medium">{t("left", { count: waiting })}</p>
          <ul className="flex flex-col gap-1 ps-5">
            {report.left.map((row) => (
              <li key={row.reason} className="list-disc text-text-primary">
                {t("leftRow", { number: formatNumber(row.count, locale), reason: t(`reasons.${row.reason}`) })}
              </li>
            ))}
          </ul>
          <LinkButton href={ROUTES.centerApprovals} className="w-full sm:w-fit">
            {t("openApprovals")}
          </LinkButton>
        </div>
      ) : null}
    </div>
  );
}

/** "3 requests are waiting…" — for someone who may not answer them. */
export function JoiningNotAllowed({ state }: { state: JoiningState }) {
  const t = useTranslations("Joining");
  if (state.error !== "joiningNotAllowed" || !state.joining) return null;
  return <FormMessage>{t("notAllowed", { count: joiningTotal(state.joining) })}</FormMessage>;
}
