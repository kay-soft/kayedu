"use client";

import { useState } from "react";
import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { changeRevisionBookingAction } from "@/app/[locale]/(center)/sessions/actions";
import { JoiningNotAllowed, JoiningReportNotice, useJoiningConfirmation, useJoiningWords } from "@/components/center/joining-change";
import { ActionBarButton } from "@/components/shared/action-bar";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Select } from "@/components/ui/select";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";

type Mode = "INSTANT" | "APPROVAL" | "OFF";
const MODES: readonly Mode[] = ["INSTANT", "APPROVAL", "OFF"];

/**
 * BUG2 (note 3, D-BUG2-5) — "Online booking" on a revision's page: Instant,
 * Needs approval or Off, until the revision starts. Until now it was fixed when
 * the revision was made. Turning approval off, or booking off, answers the
 * requests that are waiting, after one confirmation with their number.
 */
export function RevisionBookingButton({ sessionId, mode }: { sessionId: string; mode: Mode }) {
  const t = useTranslations("Sessions.revisionBooking");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <ActionBarButton onClick={openDialog}>
          <Globe className="size-4" aria-hidden />
          {t("button")}
        </ActionBarButton>
      )}
      render={(dialog) => <RevisionBookingDialog {...dialog} sessionId={sessionId} mode={mode} />}
    />
  );
}

function RevisionBookingDialog({
  open,
  onOpenChange,
  sessionId,
  mode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  mode: Mode;
}) {
  const t = useTranslations("Sessions.revisionBooking");
  const tModes = useTranslations("Sessions.newSession.revision.modes");
  const tErrors = useTranslations("Sessions.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [state, send, pending] = useGuardedActionState(changeRevisionBookingAction, IDLE_SESSION_STATE);
  const joiningWords = useJoiningWords();
  useActionFeedback(state, {
    success: (_status, answer) => [t("saved"), joiningWords(answer.joined)].filter(Boolean).join(" "),
  });
  const joining = useJoiningConfirmation(state, send, pending);
  const [chosen, setChosen] = useState<Mode>(mode);
  const joiningError = state.error === "joiningNeedsConfirmation" || state.error === "joiningNotAllowed";

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      formProps={{ ...joining.formProps, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={tCommon("save")}
      submitPending={pending}
      submitDisabled={chosen === mode}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <div className="flex flex-col gap-3">
        {state.error && !joiningError ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        <JoiningNotAllowed state={state} />
        <JoiningReportNotice report={state.joined} />
        <Field id="revision-booking-mode" label={t("field")}>
          <Select id="revision-booking-mode" name="bookingMode" value={chosen} onValueChange={(next) => setChosen(next as Mode)}>
            {MODES.map((value) => (
              <option key={value} value={value}>
                {tModes(value)}
              </option>
            ))}
          </Select>
        </Field>
        {joining.dialog}
      </div>
    </DialogShell>
  );
}
