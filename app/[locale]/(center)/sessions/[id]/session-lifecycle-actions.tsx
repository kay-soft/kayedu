"use client";

import { useState } from "react";
import { CalendarClock, ClockPlus, DoorOpen, XCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  cancelSessionAction,
  rescheduleSessionAction,
  updateSessionRoomsAction,
} from "@/app/[locale]/(center)/sessions/actions";
import { RoomSetPicker, type RoomOption } from "@/components/center/room-set-picker";
import { BranchSessionHoursDialog } from "@/components/center/session-hours-button";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { TimeRangeFields } from "@/components/center/time-range-fields";
import { useBusyTimes } from "@/components/center/use-busy-times";
import { useOfferToast } from "@/components/center/use-offer-toast";
import { useRoomsFree } from "@/components/center/use-rooms-free";
import { ActionBarButton } from "@/components/shared/action-bar";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { PaidStudentsNotice } from "@/components/shared/paid-students-notice";
import type { SessionHoursDraft } from "@/components/shared/session-hours-dialog";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { DatePicker } from "@/components/ui/date-picker";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { movedEnd } from "@/lib/room-times";
import { effectiveRoomIds, type RoomLinkPair } from "@/lib/rooms";
import { isValidTimeRange } from "@/lib/scheduling";
import type { SessionHoursView } from "@/lib/session-hours";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** Errors `SlotConflictNotice` already explains — never shown twice. */
const CONFLICT_ERRORS = new Set(["conflict", "conflictsNeedConfirmation"]);

type RoomSetProps = {
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  roomId: string;
  extraRoomIds: string[];
  noneLabel: string;
};

/**
 * The session's verbs on its detail page (spec §7 acceptance criterion 11,
 * closing the gap flagged since M5 — docs/02 §11): **Reschedule**, **Change
 * hours** (AA6, T17, T21 — the same session within two hours of its start, its
 * own branch cut, its payments kept or voided), **Edit rooms** (R3 — this one
 * session's room set) and **Cancel** — as the buttons
 * of the page's `ActionBar` (R6, docs/04 §11.15), so they share the bar's
 * height, spacing and wrapping with Delete beside them. Reschedule and Edit
 * rooms open the shared `DialogShell`; Cancel — red like every destructive
 * action but the same size — opens a confirmation first (SYS: cancelling
 * cannot be undone, so it asks, the way End session and Delete session do).
 *
 * Cancelling never touches money or attendance rows (CLAUDE.md rule 2); a
 * manager who needs that too uses the roster's own void/correct controls,
 * unchanged. `canCancel`/`canReschedule`/`canChangeHours` only hide controls —
 * the server actions re-check every permission. (AA14: Change hours is its own
 * right, so a receptionist may see it alone.)
 *
 * Reschedule copies the session's room set by default and may pick another
 * (primary + rooms linked to it); "Edit rooms" changes the set in place for
 * this session only — never the class's, so the class's enrolment cap is
 * unchanged. Both preview teacher/room clashes live in `SlotConflictNotice`
 * and need the confirmation under WARN. BUG2: both mark every room that is busy
 * from the session's start to its end in red, before one is chosen, with the
 * next time it can hold this session; the session never counts as its own clash.
 *
 * `locked` (M15) covers both terminal states a session can reach here:
 * CANCELLED (it never happened) and RESCHEDULED (it moved to a replacement,
 * `rescheduledToId` — the replacement's own detail page is where cancel/
 * reschedule become available again, not this one).
 */
export function SessionLifecycleActions({
  sessionId,
  date,
  startTime,
  endTime,
  locked,
  canCancel,
  canReschedule,
  canChangeHours,
  roomSet,
  teacherId,
  classGroupId,
  hours,
  canVoid,
  canRefund,
}: {
  sessionId: string;
  date: string;
  startTime: string;
  endTime: string;
  locked: boolean;
  canCancel: boolean;
  canReschedule: boolean;
  canChangeHours: boolean;
  roomSet: RoomSetProps;
  /** AA6 — what Change hours opens on. */
  hours: SessionHoursView;
  /** AA6 — whether the paid students a move is refused over link to their Void / Refund. */
  canVoid: boolean;
  canRefund: boolean;
  /** Y5 — whose time the reschedule picker checks (with the room set). */
  teacherId: string;
  /** Y5 — the session's class, whose own sessions never clash with it (null: a one-time session). */
  classGroupId: string | null;
}) {
  const t = useTranslations("Sessions.lifecycle");
  const tHours = useTranslations("Sessions.hours");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();

  const [cancelState, cancelFormAction, cancelPending] = useGuardedActionState(cancelSessionAction, IDLE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(cancelState, { success: () => tToast("sessionCancelled") });
  const [open, setOpen] = useState<"reschedule" | "hours" | "rooms" | "cancel" | null>(null);
  // AA6 — what was typed in Change hours, when it turned out to be a reschedule.
  const [typed, setTyped] = useState<SessionHoursDraft | null>(null);
  // Change hours reads the day's busy times as it mounts, so only once asked for.
  const [hoursAsked, setHoursAsked] = useState(false);
  // Each open mounts a fresh dialog, so a form never shows the last attempt.
  const [generation, setGeneration] = useState(0);
  function openDialog(kind: "reschedule" | "hours" | "rooms", from: SessionHoursDraft | null = null) {
    setTyped(from);
    setHoursAsked(kind === "hours");
    setGeneration((current) => current + 1);
    setOpen(kind);
  }

  if (locked || (!canCancel && !canReschedule && !canChangeHours)) return null;

  return (
    <>
      {canReschedule ? (
        <ActionBarButton onClick={() => openDialog("reschedule")}>
          <CalendarClock className="size-4" aria-hidden />
          {t("reschedule")}
        </ActionBarButton>
      ) : null}
      {canChangeHours ? (
        <ActionBarButton onClick={() => openDialog("hours")}>
          <ClockPlus className="size-4" aria-hidden />
          {tHours("button")}
        </ActionBarButton>
      ) : null}
      {canReschedule ? (
        <ActionBarButton onClick={() => openDialog("rooms")}>
          <DoorOpen className="size-4" aria-hidden />
          {t("rooms")}
        </ActionBarButton>
      ) : null}
      {canCancel ? (
        <>
          <ActionBarButton variant="destructive" onClick={() => setOpen("cancel")}>
            <XCircle className="size-4" aria-hidden />
            {t("cancel")}
          </ActionBarButton>
          <DialogShell
            open={open === "cancel"}
            onOpenChange={(next) => setOpen(next ? "cancel" : null)}
            size="narrow"
            title={t("cancelTitle")}
            description={t("cancelBody")}
            formProps={{ action: cancelFormAction }}
            cancelLabel={t("cancelKeep")}
            submitLabel={t("cancelConfirm")}
            submitVariant="destructive"
            submitPending={cancelPending}
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="sessionId" value={sessionId} />
            {cancelState.error ? <AnswerMessage answer={cancelState}>{tErrors(cancelState.error)}</AnswerMessage> : null}
          </DialogShell>
        </>
      ) : null}
      {cancelState.error && open !== "cancel" ? (
        <div className="col-span-2 sm:basis-full">
          <AnswerMessage answer={cancelState}>{tErrors(cancelState.error)}</AnswerMessage>
        </div>
      ) : null}

      {generation > 0 ? (
        <>
          <RescheduleDialog
            key={`reschedule-${generation}`}
            open={open === "reschedule"}
            onOpenChange={(next) => setOpen(next ? "reschedule" : null)}
            sessionId={sessionId}
            date={typed?.date ?? date}
            startTime={typed?.startTime ?? startTime}
            endTime={typed?.endTime ?? endTime}
            roomSet={roomSet}
            teacherId={teacherId}
            classGroupId={classGroupId}
            canVoid={canVoid}
            canRefund={canRefund}
          />
          {hoursAsked ? (
            <BranchSessionHoursDialog
              key={`hours-${generation}`}
              open={open === "hours"}
              onOpenChange={(next) => setOpen(next ? "hours" : null)}
              mode="hours"
              session={hours}
              slot={{ teacherId, roomIds: effectiveRoomIds(roomSet.roomId || null, roomSet.extraRoomIds), classGroupId }}
              onReschedule={canReschedule ? (from) => openDialog("reschedule", from) : undefined}
            />
          ) : null}
          <SessionRoomsDialog
            key={`rooms-${generation}`}
            open={open === "rooms"}
            onOpenChange={(next) => setOpen(next ? "rooms" : null)}
            sessionId={sessionId}
            date={date}
            startTime={startTime}
            endTime={endTime}
            classGroupId={classGroupId}
            roomSet={roomSet}
          />
        </>
      ) : null}
    </>
  );
}

function FormErrors({ state }: { state: SessionActionState }) {
  const tErrors = useTranslations("Sessions.errors");
  if (state.error && !CONFLICT_ERRORS.has(state.error)) {
    return <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>;
  }
  return null;
}

/**
 * The staff Reschedule dialog. Y10 (D-Y10): also the **approve-with-edit**
 * dialog for a teacher's reschedule request — with `request`, it opens on the
 * proposed date and time, says so, and posts to the Approvals action, which
 * moves the session and approves the request in one transaction. The fields,
 * the live conflict notice and the busy times are the same either way.
 */
export function RescheduleDialog({
  open,
  onOpenChange,
  sessionId,
  date,
  startTime,
  endTime,
  roomSet,
  teacherId,
  classGroupId,
  request,
  canVoid = true,
  canRefund = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  date: string;
  startTime: string;
  endTime: string;
  roomSet: RoomSetProps;
  teacherId: string;
  classGroupId: string | null;
  /** AA6 (T17) — the Void / Refund links beside the students a paid session names (the row decides for itself). */
  canVoid?: boolean;
  canRefund?: boolean;
  /** Y10: approving a teacher's request — its id, the Approvals action and the dialog's own wording. */
  request?: {
    id: string;
    action: (state: SessionActionState, formData: FormData) => Promise<SessionActionState>;
    title: string;
    description: string;
    submitLabel: string;
  };
}) {
  const t = useTranslations("Sessions.lifecycle");
  const tErrors = useTranslations("Sessions.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  // AA14 (U4): another day, time or room than the teacher asked for goes to them first.
  const offerToast = useOfferToast(() => onOpenChange(false));
  const [state, formAction, pending] = useGuardedActionState(
    request ? offerToast(request.action) : rescheduleSessionAction,
    IDLE_SESSION_STATE,
  );
  useActionFeedback(state, { success: (status) => (status === "rescheduled" ? t("rescheduled") : null) });

  const [draft, setDraft] = useState({
    date,
    startTime,
    endTime,
    roomId: roomSet.roomId || null,
    extraRoomIds: roomSet.extraRoomIds,
  });
  // BUG2 (note 4): the last answer, while the day, times and rooms are still what it was given for.
  const { answer, question } = useSlotAnswer(state, draft);
  const checkable = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) && isValidTimeRange(draft.startTime, draft.endTime);
  const conflicts = useSlotConflicts(
    checkable
      ? {
          kind: "session",
          locale,
          sessionId,
          date: draft.date,
          startTime: draft.startTime,
          endTime: draft.endTime,
          roomId: draft.roomId,
          extraRoomIds: draft.extraRoomIds,
        }
      : null,
    answer.error ? answer : undefined,
  );
  const fieldError = (name: string) =>
    answer.fieldErrors?.[name] ? tErrors(answer.fieldErrors[name]) : undefined;
  // BUG2 (note 2): every room that is busy at the new time (this session, and its class, excluded).
  const roomsFree = useRoomsFree(
    open && checkable
      ? {
          rooms: effectiveRoomIds(draft.roomId, draft.extraRoomIds),
          request: { kind: "session", date: draft.date, startTime: draft.startTime, endTime: draft.endTime },
          sessionId,
          classGroupId,
        }
      : null,
  );
  // Y5: the target date's bookings of this teacher and the chosen rooms (this session excluded).
  const busy = useBusyTimes(
    /^\d{4}-\d{2}-\d{2}$/.test(draft.date)
      ? {
          kind: "date",
          date: draft.date,
          roomIds: effectiveRoomIds(draft.roomId, draft.extraRoomIds),
          teacherId,
          excludeClassGroupId: classGroupId,
          excludeSessionId: sessionId,
        }
      : null,
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={request?.title ?? t("rescheduleTitle")}
      description={request?.description ?? t("rescheduleDescription")}
      formProps={{ action: formAction, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={request?.submitLabel ?? t("save")}
      submitPending={pending}
      submitDisabled={conflicts.blocked || (request !== undefined && state.status === "rescheduled")}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <SlotQuestionField question={question} />
      {request ? <input type="hidden" name="requestId" value={request.id} /> : null}

      <div className="flex flex-col gap-3">
        {answer.error === "hasPayments" && answer.paidStudents ? (
          // AA6 (T17): D-07 stands — void or refund first — and this is who.
          <PaidStudentsNotice
            message={tErrors("hasPayments")}
            students={answer.paidStudents}
            sessionHref={request ? ROUTES.centerSession(sessionId) : undefined}
            canVoid={canVoid}
            canRefund={canRefund}
            onFollow={() => onOpenChange(false)}
          />
        ) : (
          <FormErrors state={answer} />
        )}
        {answer.status === "rescheduled" ? (
          <div className="flex flex-col gap-2">
            {answer.conflicts && answer.conflicts.length > 0 ? (
              <FormMessage tone="warning">
                {t("rescheduledWithConflict", { count: answer.conflicts.length })}
              </FormMessage>
            ) : (
              <FormMessage tone="info">{t("rescheduled")}</FormMessage>
            )}
            {answer.newSessionId ? (
              <Link
                href={ROUTES.centerSession(answer.newSessionId)}
                className="text-sm font-medium text-brand hover:underline"
              >
                {t("viewNewSession")}
              </Link>
            ) : null}
          </div>
        ) : null}

        {/* Y4 (docs/04 §15): no cards — the date and the two times share one row,
            the rooms follow; a card of two fields is not a card. */}
        <FieldGrid cols={3}>
            <Field id="reschedule-date" label={t("fields.date")} error={fieldError("date")}>
              <DatePicker
                id="reschedule-date"
                name="date"
                defaultValue={date}
                onValueChange={(value: string) => setDraft((current) => ({ ...current, date: value }))}
                required
              />
            </Field>
            <TimeRangeFields
              idPrefix="reschedule-time"
              startLabel={t("fields.startTime")}
              endLabel={t("fields.endTime")}
              start={draft.startTime}
              end={draft.endTime}
              onChange={({ start, end }) => setDraft((current) => ({ ...current, startTime: start, endTime: end }))}
              error={fieldError("startTime") ?? fieldError("endTime")}
              busy={busy.intervals}
              required
              className="@lg:col-span-2"
            />
        </FieldGrid>
        <div>
            <RoomSetPicker
              idPrefix="reschedule"
              rooms={roomSet.rooms}
              links={roomSet.roomLinks}
              defaultRoomId={roomSet.roomId}
              defaultExtraIds={roomSet.extraRoomIds}
              noneLabel={roomSet.noneLabel}
              roomError={fieldError("roomId")}
              extraError={fieldError("extraRoomIds")}
              onChange={(next) => setDraft((current) => ({ ...current, ...next }))}
              free={roomsFree}
              onUseTime={(_row, startTime) => setDraft((current) => ({ ...current, startTime, endTime: movedEnd(current, startTime) }))}
            />
        </div>

        <SlotConflictNotice
          idPrefix="reschedule"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}

function SessionRoomsDialog({
  open,
  onOpenChange,
  sessionId,
  date,
  startTime,
  endTime,
  classGroupId,
  roomSet,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  /** BUG2 — the session's own day and time: the rooms busy then are red. */
  date: string;
  startTime: string;
  endTime: string;
  classGroupId: string | null;
  roomSet: RoomSetProps;
}) {
  const t = useTranslations("Sessions.lifecycle");
  const tErrors = useTranslations("Sessions.errors");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(updateSessionRoomsAction, IDLE_SESSION_STATE);
  useActionFeedback(state, { success: () => t("roomsSaved") });
  const [draft, setDraft] = useState<{ roomId: string | null; extraRoomIds: string[] } | null>(null);
  const chosen = draft ?? { roomId: roomSet.roomId || null, extraRoomIds: roomSet.extraRoomIds };
  const { answer, question } = useSlotAnswer(state, chosen);
  const conflicts = useSlotConflicts(
    draft ? { kind: "session", locale, sessionId, ...draft } : null,
    answer.error ? answer : undefined,
  );
  const roomsFree = useRoomsFree(
    open
      ? {
          rooms: effectiveRoomIds(chosen.roomId, chosen.extraRoomIds),
          request: { kind: "session", date, startTime, endTime },
          sessionId,
          classGroupId,
        }
      : null,
  );
  const fieldError = (name: string) =>
    answer.fieldErrors?.[name] ? tErrors(answer.fieldErrors[name]) : undefined;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("roomsTitle")}
      description={t("roomsHint")}
      formProps={{ action: formAction, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("saveRooms")}
      submitPending={pending}
      submitDisabled={conflicts.blocked}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <SlotQuestionField question={question} />

      <div className="flex flex-col gap-3">
        <FormErrors state={answer} />
        {answer.status === "roomsUpdated" && answer.conflicts && answer.conflicts.length > 0 ? (
          <FormMessage tone="warning">{t("roomsSavedWithConflict", { count: answer.conflicts.length })}</FormMessage>
        ) : null}

        <div>
            <RoomSetPicker
              idPrefix="session-rooms"
              rooms={roomSet.rooms}
              links={roomSet.roomLinks}
              defaultRoomId={roomSet.roomId}
              defaultExtraIds={roomSet.extraRoomIds}
              noneLabel={roomSet.noneLabel}
              roomError={fieldError("roomId")}
              extraError={fieldError("extraRoomIds")}
              onChange={setDraft}
              free={roomsFree}
            />
        </div>

        <SlotConflictNotice
          idPrefix="session-rooms"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}
