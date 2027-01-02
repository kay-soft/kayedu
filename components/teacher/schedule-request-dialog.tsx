"use client";

import { type ReactNode } from "react";
import { CalendarClock, CalendarX, CircleStop } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { TimeRangeFields } from "@/components/center/time-range-fields";
import {
  ConfirmDaysLine,
  DayHoursLine,
  RoomWishField,
  useBranchHoursError,
  useRoomAvailability,
  wishedRooms,
} from "@/components/teacher/room-availability";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { movedEnd } from "@/lib/room-times";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Textarea } from "@/components/ui/textarea";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_TEACHER_STATE, type TeacherActionState } from "@/lib/validation/teacher";
import { useDraftState } from "@/lib/client/form-draft";

type RequestAction = (state: TeacherActionState, formData: FormData) => Promise<TeacherActionState>;

export type ScheduleRequestTarget =
  | { kind: "reschedule"; sessionId: string; date: string; startTime: string; endTime: string }
  | { kind: "cancel"; sessionId: string }
  | { kind: "endClass"; classGroupId: string; /** The class's current end, formatted for the hint. */ endDateLabel: string };

/**
 * "Ask the branch" (Y10, D-Y10; docs/04 §11.41): a teacher — or their assistant
 * with `requests.manage` — asks the branch to **reschedule** or **cancel** one
 * of the teacher's sessions, or to **end** one of their classes after a last
 * date. AA14 (U3): a move shows the branch's hours that day and which rooms are
 * free, and may name one. One narrow dialog per kind, a full-screen sheet on a phone (the
 * shell's own rule), with the one line that says why it is a request: the
 * branch owns the rooms and the students, and nothing changes until it
 * approves. The caller passes its own Server Action (the teacher's or the
 * assistant's); this only draws the trigger and the form.
 */
export function ScheduleRequestDialog({
  target,
  centerId,
  teacherId,
  todayIso,
  context,
  action,
  compact,
}: {
  target: ScheduleRequestTarget;
  /** The row's branch — re-resolved by the action, never trusted. */
  centerId: string;
  /** The assistant's pages only: whose request it is (re-resolved by the action). */
  teacherId?: string;
  todayIso: string;
  /** What the request is about, as the dialog's first line ("Physics · Secondary 3 — Sun 7 Dec, 16:00"). */
  context: string;
  action: RequestAction;
  /** A row's small trigger (a session list) rather than a page's. */
  compact?: boolean;
}) {
  const t = useTranslations("ScheduleRequests");

  const icon =
    target.kind === "reschedule" ? <CalendarClock className="size-4" aria-hidden /> : target.kind === "cancel" ? <CalendarX className="size-4" aria-hidden /> : <CircleStop className="size-4" aria-hidden />;

  return (
    // Each open mounts a fresh form, so it never shows the last attempt.
    <DialogLauncher
      draft={`${target.kind}-${target.kind === "endClass" ? target.classGroupId : target.sessionId}`}
      button={(openDialog) => (
        <Button
          type="button"
          variant="outline"
          size={compact ? "sm" : "default"}
          className={compact ? "h-11 w-full max-sm:px-2 max-sm:leading-tight max-sm:whitespace-normal sm:w-auto md:h-9" : "h-11 w-full sm:w-auto"}
          onClick={openDialog}
        >
          {icon}
          {t(`${target.kind}.trigger`)}
        </Button>
      )}
      render={(dialog) => (
        <RequestForm
          {...dialog}
          target={target}
          centerId={centerId}
          teacherId={teacherId}
          todayIso={todayIso}
          context={context}
          action={action}
        />
      )}
    />
  );
}

function RequestForm({
  open,
  onOpenChange,
  target,
  centerId,
  teacherId,
  todayIso,
  context,
  action,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ScheduleRequestTarget;
  centerId: string;
  teacherId?: string;
  todayIso: string;
  context: string;
  action: RequestAction;
}) {
  const t = useTranslations("ScheduleRequests");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(async (previous: TeacherActionState, formData: FormData) => {
    const next = await action(previous, formData);
    if (next.status === "created") onOpenChange(false);
    return next;
  }, IDLE_TEACHER_STATE);
  useActionFeedback(state, { success: (status) => (status === "created" ? t("sent") : null) });

  const [times, setTimes] = useDraftState(
    "times",
    target.kind === "reschedule" ? { start: target.startTime, end: target.endTime } : { start: "", end: "" },
  );
  const [date, setDate] = useDraftState("day", target.kind === "reschedule" ? target.date : "");
  const [room, setRoom] = useDraftState("room", "");
  const [lastDate, setLastDate] = useDraftState("lastDay", "");
  const moves = target.kind === "reschedule";
  const availability = useRoomAvailability({
    // Only a move takes a room and a time.
    centerId: moves ? centerId : "",
    teacherId,
    rooms: wishedRooms(room),
    request: moves
      ? { kind: "session", date, startTime: times.start, endTime: times.end, ownSessionId: target.sessionId }
      : null,
  });
  // BUG2 (note 4): the last answer, while the day, times and room are still what it was given for.
  const { answer, question } = useSlotAnswer(state, { date, times, room, lastDate });
  const hoursError = useBranchHoursError(answer);
  const fieldError = (name: string): string | undefined => {
    const key = answer.fieldErrors?.[name];
    if (!key) return undefined;
    return t.has(`errors.${key}`) ? t(`errors.${key}`) : t("errors.failed");
  };
  const reasonRequired = target.kind !== "reschedule";

  let fields: ReactNode;
  if (target.kind === "reschedule") {
    fields = (
      <>
      <FieldGrid cols={3}>
        <Field id="schedule-request-date" label={t("reschedule.date")} error={fieldError("date")}>
          <DatePicker
            id="schedule-request-date"
            name="date"
            defaultValue={target.date}
            todayIso={todayIso}
            minIso={todayIso}
            required
            aria-invalid={fieldError("date") ? true : undefined}
            onValueChange={setDate}
          />
          <DayHoursLine day={date} hours={availability.hours} />
        </Field>
        <TimeRangeFields
          idPrefix="schedule-request-time"
          startLabel={t("reschedule.startTime")}
          endLabel={t("reschedule.endTime")}
          start={times.start}
          end={times.end}
          onChange={setTimes}
          busy={availability.busy}
          error={fieldError("startTime") ?? fieldError("endTime")}
          required
          className="@lg:col-span-2"
        />
      </FieldGrid>
      <RoomWishField
        idPrefix="schedule-request"
        availability={availability}
        value={room}
        onChange={setRoom}
        error={fieldError("preferredRoomId")}
        onUseTime={(_row, start) => setTimes({ start, end: movedEnd({ startTime: times.start, endTime: times.end }, start) })}
      />
      </>
    );
  } else if (target.kind === "endClass") {
    fields = (
      <Field id="schedule-request-last" label={t("endClass.lastDate")} hint={t("endClass.lastDateHint", { end: target.endDateLabel })} error={fieldError("lastDate")}>
        <DatePicker id="schedule-request-last" name="lastDate" todayIso={todayIso} minIso={todayIso} required aria-invalid={fieldError("lastDate") ? true : undefined} onValueChange={setLastDate} />
      </Field>
    );
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(`${target.kind}.title`)}
      description={context}
      formProps={{ action: formAction, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("send")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="centerId" value={centerId} />
      <input type="hidden" name="kind" value={target.kind} />
      <SlotQuestionField question={question} />
      {teacherId ? <input type="hidden" name="teacherId" value={teacherId} /> : null}
      {target.kind === "endClass" ? (
        <input type="hidden" name="classGroupId" value={target.classGroupId} />
      ) : (
        <input type="hidden" name="sessionId" value={target.sessionId} />
      )}
      <div className="flex flex-col gap-3">
        <FormMessage tone="info">{t("branchDecides")}</FormMessage>
        {hoursError ? (
          <AnswerMessage answer={answer}>{hoursError}</AnswerMessage>
        ) : answer.error ? (
          <AnswerMessage answer={answer}>{t.has(`errors.${answer.error}`) ? t(`errors.${answer.error}`) : t("errors.failed")}</AnswerMessage>
        ) : null}
        {fields}
        <Field
          id="schedule-request-reason"
          label={reasonRequired ? t("reason") : t("reasonOptional")}
          error={fieldError("reason")}
        >
          <Textarea
            id="schedule-request-reason"
            name="reason"
            rows={3}
            maxLength={300}
            required={reasonRequired}
            placeholder={t(`${target.kind}.reasonPlaceholder`)}
          />
        </Field>
        <ConfirmDaysLine days={availability.confirmDays} />
      </div>
    </DialogShell>
  );
}
