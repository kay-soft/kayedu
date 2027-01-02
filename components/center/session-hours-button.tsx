"use client";

import { useState } from "react";
import { Timer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { changeSessionHoursAction } from "@/app/[locale]/(center)/sessions/actions";
import { SlotConflictNotice, useSlotConflicts } from "@/components/center/slot-conflict-notice";
import { useBusyTimes } from "@/components/center/use-busy-times";
import { ActionBarButton } from "@/components/shared/action-bar";
import { DialogLauncher } from "@/components/shared/dialog-shell";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import {
  initialHoursDraft,
  SessionHoursDialog,
  type SessionHoursDraft,
} from "@/components/shared/session-hours-dialog";
import { sameHours, type SessionHoursView } from "@/lib/session-hours";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";

/** Whose time and rooms the new hours are checked against. */
export type SessionHoursSlot = { teacherId: string; roomIds: string[]; classGroupId: string | null };

/**
 * A branch session's Change hours / Overtime dialog (AA6, T17, T21): the shared
 * `SessionHoursDialog` with the branch's action, its live conflict preview for
 * the new window (the same WARN list and tick as Reschedule) and the pickers'
 * busy marks. Mount a fresh one each time it opens.
 */
export function BranchSessionHoursDialog({
  open,
  onOpenChange,
  mode,
  session,
  slot,
  onReschedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "hours" | "overtime";
  session: SessionHoursView;
  slot: SessionHoursSlot;
  onReschedule?: (draft: SessionHoursDraft) => void;
}) {
  const t = useTranslations("Sessions.hours");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const [draft, setDraft] = useState(() => initialHoursDraft(session, mode));
  const [state, formAction, pending] = useGuardedActionState(changeSessionHoursAction, IDLE_SESSION_STATE);
  useActionFeedback(state, {
    success: (status) => {
      if (status !== "hoursChanged") return null;
      onOpenChange(false);
      return t("saved");
    },
  });

  // BUG2 (note 4): the last answer, while the day and times are still what it was given for.
  const { answer, question } = useSlotAnswer(state, draft);
  // Another date is a reschedule: its clashes are that dialog's to show.
  const checked = draft.date === session.date && !sameHours(session, draft);
  const conflicts = useSlotConflicts(
    checked
      ? { kind: "session", locale, sessionId: session.sessionId, startTime: draft.startTime, endTime: draft.endTime }
      : null,
    answer.error ? answer : undefined,
  );
  const busy = useBusyTimes({
    kind: "date",
    date: session.date,
    roomIds: slot.roomIds,
    teacherId: slot.teacherId,
    excludeClassGroupId: slot.classGroupId,
    excludeSessionId: session.sessionId,
  });

  return (
    <SessionHoursDialog
      open={open}
      onOpenChange={onOpenChange}
      mode={mode}
      session={session}
      draft={draft}
      onDraftChange={setDraft}
      formAction={formAction}
      pending={pending}
      hiddenFields={
        <>
          <input type="hidden" name="locale" value={locale} />
          <SlotQuestionField question={question} />
        </>
      }
      errorText={(key) => tErrors(key, { names: answer.errorNames ?? "" })}
      answer={answer}
      error={answer.error}
      fieldErrors={answer.fieldErrors}
      busy={busy.intervals}
      conflictsBlocked={conflicts.blocked}
      conflictNotice={
        <SlotConflictNotice
          idPrefix={`session-hours-${session.sessionId}`}
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      }
      onReschedule={onReschedule}
    />
  );
}

/** The reception desk's **Overtime**, under End session on a live card (T21). */
export function OvertimeButton({
  session,
  slot,
  className,
}: {
  session: SessionHoursView;
  slot: SessionHoursSlot;
  className?: string;
}) {
  const t = useTranslations("Sessions.hours");
  return (
    <DialogLauncher
      button={(openDialog) => (
        <ActionBarButton className={className} onClick={openDialog}>
          <Timer className="size-4" aria-hidden />
          {t("overtime")}
        </ActionBarButton>
      )}
      render={(dialog) => <BranchSessionHoursDialog {...dialog} mode="overtime" session={session} slot={slot} />}
    />
  );
}
