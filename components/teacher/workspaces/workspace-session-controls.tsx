"use client";

import { startTransition, useState, type FormEvent } from "react";
import { Ban, CalendarPlus, CalendarSync, ClockPlus, Timer, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  cancelWorkspaceSessionAction,
  changeWorkspaceSessionHoursAction,
  createWorkspaceSessionAction,
  deleteWorkspaceSessionAction,
  rescheduleWorkspaceSessionAction,
} from "@/app/[locale]/(teacher)/teacher/workspaces/actions";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SlotConflictNotice } from "@/components/shared/slot-conflicts";
import { OwnScheduleNotice } from "@/components/shared/own-schedule-notice";
import { SlotQuestionField } from "@/components/shared/slot-question";
import { useWorkspaceSlot } from "@/components/teacher/workspaces/use-workspace-slot";
import { OWN_OVERLAP_ERROR } from "@/lib/validation/own-schedule";
import { TimeRangeFields } from "@/components/center/time-range-fields";
import { useWorkspaceMessage } from "@/components/teacher/workspaces/use-workspace-message";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { PaidStudentsNotice } from "@/components/shared/paid-students-notice";
import {
  initialHoursDraft,
  SessionHoursDialog,
  type SessionHoursDraft,
} from "@/components/shared/session-hours-dialog";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { ROUTES } from "@/lib/routes";
import { sameHours, type SessionHoursView } from "@/lib/session-hours";
import { useActionFeedback, useDepartingActionState, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_WORKSPACE_STATE } from "@/lib/validation/workspaces";
import { useDraftState } from "@/lib/client/form-draft";

/**
 * A workspace's session controls (W8a, docs/04 §11.37) — the engine's own
 * rules for each verb: a new session (an extra one for a class, or a
 * one-time session with a title and a price and the forced 0 cut),
 * reschedule (a new session, the original kept and linked — M15), cancel
 * (refused once it has records it cannot drop) and delete (an extra or
 * one-time session that never ran). AA6 (T17, T21): **Change hours** before it
 * starts and **Overtime** once it is live — the same session, no cut (a
 * workspace's is 0). The workspace's conflict policy is WARN: a clash is listed
 * and needs the one tick. Reschedule, Cancel and Delete take their own row off
 * the list, so their answer comes from `useDepartingActionState`.
 */

export type WorkspaceClassOption = { id: string; label: string };

function dialogBanner(error: string | undefined): boolean {
  return Boolean(error) && error !== "conflictsNeedConfirmation" && error !== "scheduleConflict" && error !== OWN_OVERLAP_ERROR;
}

export function NewWorkspaceSessionButton({
  workspaceId,
  classes,
  catalog,
  noneLabel,
  defaultSubjectId,
  todayIso,
  earliestIso,
  defaultClassId,
}: {
  workspaceId: string;
  classes: WorkspaceClassOption[];
  /** AA4 — a one-time session's own system, grade and subject. */
  catalog: CatalogPickerData;
  noneLabel: string;
  defaultSubjectId?: string | null;
  todayIso: string;
  /** AA5 — the earliest date a session may be added for (7 days back). */
  earliestIso: string;
  defaultClassId?: string;
}) {
  const t = useTranslations("Workspaces.sessions");
  return (
    <DialogLauncher
      draft="new-session"
      button={(open) => (
        <Button type="button" variant={defaultClassId ? "outline" : "default"} onClick={open} className="h-11 w-full px-4 sm:w-fit">
          <CalendarPlus className="size-4" aria-hidden />
          {defaultClassId ? t("addExtra") : t("new")}
        </Button>
      )}
      render={(dialog) => (
        <NewSessionDialog
          {...dialog}
          workspaceId={workspaceId}
          classes={classes}
          catalog={catalog}
          noneLabel={noneLabel}
          defaultSubjectId={defaultSubjectId}
          todayIso={todayIso}
          earliestIso={earliestIso}
          defaultClassId={defaultClassId}
        />
      )}
    />
  );
}

function NewSessionDialog({
  open,
  onOpenChange,
  workspaceId,
  classes,
  catalog,
  noneLabel,
  defaultSubjectId,
  todayIso,
  earliestIso,
  defaultClassId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  classes: WorkspaceClassOption[];
  catalog: CatalogPickerData;
  noneLabel: string;
  defaultSubjectId?: string | null;
  todayIso: string;
  earliestIso: string;
  defaultClassId?: string;
}) {
  const t = useTranslations("Workspaces.sessions");
  const tNew = useTranslations("Sessions.newSession");
  const tFields = useTranslations("Classes.fields");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  const [kind, setKind] = useDraftState<"extra" | "oneOff">("kind", defaultClassId || classes.length > 0 ? "extra" : "oneOff");
  const [state, dispatch, pending] = useGuardedActionState(createWorkspaceSessionAction, IDLE_WORKSPACE_STATE);
  // AA5 (D-AA5-2): the teacher's own workspace may be backdated like a branch,
  // after the same red warning; a page older than the day still warns.
  const [date, setDate] = useDraftState("sessionDate", "");
  const [time, setTime] = useDraftState("sessionTime", { start: "", end: "" });
  const [classId, setClassId] = useDraftState("sessionClass", defaultClassId ?? classes[0]?.id ?? "");
  // BUG2 (note 4): the clashes and (AA10, T32) the teacher's own sessions
  // elsewhere, for the day and time the form shows now.
  const { answer, question, conflicts, own } = useWorkspaceSlot(state, workspaceId, {
    kind: "newSession",
    classGroupId: kind === "extra" || defaultClassId ? classId : null,
    date,
    startTime: time.start,
    endTime: time.end,
  });
  const errors = answer.fieldErrors ?? {};
  const [sentDate, setSentDate] = useState("");
  const refusedAsPast = state.fieldErrors?.date === "pastDate" && date === sentDate;
  const past = date !== "" && (date < todayIso || refusedAsPast);
  useActionFeedback(state, {
    success: (status) => {
      if (status !== "created") return null;
      onOpenChange(false);
      return t("created");
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSentDate(date);
    const formData = new FormData(event.currentTarget);
    own.apply(formData);
    startTransition(() => dispatch(formData));
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="default"
      title={t("newTitle")}
      description={t("newDescription")}
      cancelLabel={t("cancel")}
      submitLabel={t("create")}
      submitPending={pending}
      submitDisabled={conflicts.blocked || own.blocked}
      formProps={{ onSubmit: submit, noValidate: true }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="kind" value={kind} />
      <SlotQuestionField question={question} />
      <div className="flex flex-col gap-3">
        {dialogBanner(answer.error) ? <AnswerMessage answer={answer}>{message(answer.error)}</AnswerMessage> : null}
        <FieldGrid>
        {defaultClassId ? (
          <input type="hidden" name="classId" value={defaultClassId} />
        ) : (
          <Field id="ws-session-kind" label={t("kind")}>
            <Select id="ws-session-kind" value={kind} onValueChange={(value) => setKind(value === "oneOff" ? "oneOff" : "extra")}>
              {classes.length > 0 ? <option value="extra">{t("kindExtra")}</option> : null}
              <option value="oneOff">{t("kindOneOff")}</option>
            </Select>
          </Field>
        )}
        {!defaultClassId && kind === "extra" ? (
          <Field id="ws-session-class" label={t("class")} error={message(errors.classId)}>
            <Select id="ws-session-class" name="classId" value={classId} onValueChange={setClassId}>
              {classes.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        </FieldGrid>
        {kind === "oneOff" ? (
          <FieldGrid>
            <Field id="ws-session-title" label={t("titleField")} error={message(errors.title)}>
              <Input id="ws-session-title" name="title" maxLength={120} required autoComplete="off" />
            </Field>
            <Field id="ws-session-price" label={tFields("price")} hint={t("cutNote")} error={message(errors.price)}>
              <MoneyInput id="ws-session-price" name="price" defaultValue="0.00" />
            </Field>
          </FieldGrid>
        ) : null}
        {/* AA4 (D-AA4-4): a session with no class names its own education system. */}
        {kind === "oneOff" ? (
          <FieldGrid cols={3}>
            <CatalogPickerFields
              idPrefix="ws-session"
              data={catalog}
              preferredSubjectId={defaultSubjectId}
              noneLabel={noneLabel}
              errors={{
                educationSystemId: message(errors.educationSystemId),
                gradeId: message(errors.gradeId),
                subjectId: message(errors.subjectId),
              }}
            />
          </FieldGrid>
        ) : null}
        <FieldGrid cols={3}>
        <Field id="ws-session-date" label={t("date")} error={refusedAsPast ? undefined : message(errors.date)}>
          <DatePicker
            id="ws-session-date"
            name="date"
            defaultValue={date}
            todayIso={todayIso}
            minIso={earliestIso}
            onValueChange={setDate}
            required
          />
        </Field>
        <TimeRangeFields
          idPrefix="ws-session"
          startLabel={t("start")}
          endLabel={t("end")}
          start={time.start}
          end={time.end}
          onChange={setTime}
          error={message(errors.endTime ?? errors.startTime)}
          required
          className="@lg:col-span-2"
        />
        </FieldGrid>
        {past ? (
          <>
            <input type="hidden" name="backdate" value="true" />
            <FormMessage>{tNew("backdateWarning")}</FormMessage>
          </>
        ) : null}
        <SlotConflictNotice
          workspaceId={workspaceId}
          idPrefix="ws-session"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
        <OwnScheduleNotice idPrefix="ws-session" overlaps={own.overlaps} total={own.total} confirmed={own.confirmed} onConfirmedChange={own.setConfirmed} />
      </div>
    </DialogShell>
  );
}

export function RescheduleWorkspaceSessionButton({
  workspaceId,
  sessionId,
  todayIso,
  defaults,
}: {
  workspaceId: string;
  sessionId: string;
  todayIso: string;
  defaults: { date: string; startTime: string; endTime: string };
}) {
  const t = useTranslations("Workspaces.sessions");
  return (
    <DialogLauncher
      draft={`reschedule-${sessionId}`}
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className="h-11 w-full px-4 sm:w-fit">
          <CalendarSync className="size-4" aria-hidden />
          {t("reschedule")}
        </Button>
      )}
      render={(dialog) => (
        <RescheduleDialog {...dialog} workspaceId={workspaceId} sessionId={sessionId} todayIso={todayIso} defaults={defaults} />
      )}
    />
  );
}

function RescheduleDialog({
  open,
  onOpenChange,
  workspaceId,
  sessionId,
  todayIso,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  sessionId: string;
  todayIso: string;
  defaults: { date: string; startTime: string; endTime: string };
}) {
  const t = useTranslations("Workspaces.sessions");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  // The moved session leaves the list with its dialog. A refusal is said in the dialog itself.
  const [state, dispatch, pending] = useDepartingActionState(rescheduleWorkspaceSessionAction, IDLE_WORKSPACE_STATE, {
    success: (status) => {
      if (status !== "rescheduled") return null;
      onOpenChange(false);
      return t("rescheduled");
    },
    error: () => null,
  });
  const [date, setDate] = useDraftState("sessionDate", defaults.date);
  const [time, setTime] = useDraftState("sessionTime", { start: defaults.startTime, end: defaults.endTime });
  // BUG2 (note 4): what the new day and time would clash with, as they are typed.
  const { answer, question, conflicts, own } = useWorkspaceSlot(state, workspaceId, {
    kind: "session",
    sessionId,
    date,
    startTime: time.start,
    endTime: time.end,
  });
  const errors = answer.fieldErrors ?? {};

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    own.apply(formData);
    startTransition(() => dispatch(formData));
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("rescheduleTitle")}
      description={t("rescheduleDescription")}
      cancelLabel={t("cancel")}
      submitLabel={t("reschedule")}
      submitPending={pending}
      submitDisabled={conflicts.blocked || own.blocked}
      formProps={{ onSubmit: submit, noValidate: true }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <SlotQuestionField question={question} />
      <div className="flex flex-col gap-3">
        {answer.error === "hasPayments" && answer.paidStudents ? (
          // AA6 (T17): D-07 stands — void or refund first — and this is who.
          <PaidStudentsNotice
            message={message("hasPayments") ?? ""}
            students={answer.paidStudents}
            sessionHref={ROUTES.teacherWorkspaceSession(workspaceId, sessionId)}
            onFollow={() => onOpenChange(false)}
          />
        ) : dialogBanner(answer.error) ? (
          <AnswerMessage answer={answer}>{message(answer.error)}</AnswerMessage>
        ) : null}
        <Field id={`ws-reschedule-date-${sessionId}`} label={t("date")} error={message(errors.date)}>
          <DatePicker id={`ws-reschedule-date-${sessionId}`} name="date" defaultValue={defaults.date} todayIso={todayIso} onValueChange={setDate} required />
        </Field>
        <TimeRangeFields
          idPrefix={`ws-reschedule-${sessionId}`}
          startLabel={t("start")}
          endLabel={t("end")}
          start={time.start}
          end={time.end}
          onChange={setTime}
          error={message(errors.endTime ?? errors.startTime)}
          required
        />
        <SlotConflictNotice
          workspaceId={workspaceId}
          idPrefix={`ws-reschedule-${sessionId}`}
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
        <OwnScheduleNotice
          idPrefix={`ws-reschedule-${sessionId}`}
          overlaps={own.overlaps}
          total={own.total}
          confirmed={own.confirmed}
          onConfirmedChange={own.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}

/**
 * Change hours — or, on a live session, Overtime (AA6, T17, T21). A start moved
 * too far, or another date, is a reschedule: the dialog says so and opens that
 * one on what was typed.
 */
export function WorkspaceSessionHoursButton({
  workspaceId,
  session,
  todayIso,
}: {
  workspaceId: string;
  session: SessionHoursView;
  todayIso: string;
}) {
  const t = useTranslations("Sessions.hours");
  const mode = session.live ? "overtime" : "hours";
  // What was typed here once it turned out to be a reschedule.
  const [moving, setMoving] = useState<SessionHoursDraft | null>(null);
  const Icon = session.live ? Timer : ClockPlus;
  return (
    <>
      <DialogLauncher
        button={(open) => (
          <Button type="button" variant="outline" onClick={open} className="h-11 w-full px-4 sm:w-fit">
            <Icon className="size-4" aria-hidden />
            {session.live ? t("overtime") : t("button")}
          </Button>
        )}
        render={(dialog) => (
          <WorkspaceHoursDialog
            {...dialog}
            workspaceId={workspaceId}
            session={session}
            mode={mode}
            onReschedule={(typed) => {
              dialog.onOpenChange(false);
              setMoving(typed);
            }}
          />
        )}
      />
      {moving ? (
        <RescheduleDialog
          open
          onOpenChange={(next) => (next ? undefined : setMoving(null))}
          workspaceId={workspaceId}
          sessionId={session.sessionId}
          todayIso={todayIso}
          defaults={moving}
        />
      ) : null}
    </>
  );
}

function WorkspaceHoursDialog({
  open,
  onOpenChange,
  workspaceId,
  session,
  mode,
  onReschedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  session: SessionHoursView;
  mode: "hours" | "overtime";
  onReschedule: (draft: SessionHoursDraft) => void;
}) {
  const t = useTranslations("Sessions.hours");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  const [draft, setDraft] = useState(() => initialHoursDraft(session, mode));
  const [state, formAction, pending] = useGuardedActionState(changeWorkspaceSessionHoursAction, IDLE_WORKSPACE_STATE);
  // BUG2 (note 4): the last answer and the live check, for the times shown now.
  // Another date is a reschedule: its clashes are that dialog's to show.
  const unchanged = draft.date !== session.date || sameHours(session, draft);
  const { answer, question, conflicts, own } = useWorkspaceSlot(state, workspaceId, {
    kind: "session",
    sessionId: session.sessionId,
    date: draft.date,
    startTime: unchanged ? "" : draft.startTime,
    endTime: unchanged ? "" : draft.endTime,
  });
  useActionFeedback(state, {
    success: (status) => {
      if (status !== "hoursChanged") return null;
      onOpenChange(false);
      return t("saved");
    },
  });
  return (
    <SessionHoursDialog
      open={open}
      onOpenChange={onOpenChange}
      mode={mode}
      session={session}
      draft={draft}
      onDraftChange={setDraft}
      formAction={(formData: FormData) => {
        own.apply(formData);
        formAction(formData);
      }}
      pending={pending}
      hiddenFields={
        <>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="workspaceId" value={workspaceId} />
          <SlotQuestionField question={question} />
        </>
      }
      errorText={(key) => message(key)}
      answer={answer}
      error={answer.error === OWN_OVERLAP_ERROR ? undefined : answer.error}
      fieldErrors={answer.fieldErrors}
      conflictsBlocked={conflicts.blocked || own.blocked}
      conflictNotice={
        <>
          <SlotConflictNotice
            workspaceId={workspaceId}
            idPrefix={`ws-hours-${session.sessionId}`}
            conflicts={conflicts.conflicts}
            confirmed={conflicts.confirmed}
            onConfirmedChange={conflicts.setConfirmed}
          />
          <OwnScheduleNotice
            idPrefix={`ws-hours-${session.sessionId}`}
            overlaps={own.overlaps}
            total={own.total}
            confirmed={own.confirmed}
            onConfirmedChange={own.setConfirmed}
          />
        </>
      }
      onReschedule={onReschedule}
    />
  );
}

export function CancelWorkspaceSessionButton({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  const t = useTranslations("Workspaces.sessions");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  const [, formAction] = useDepartingActionState(cancelWorkspaceSessionAction, IDLE_WORKSPACE_STATE, {
    success: () => t("cancelled"),
    error: (key) => message(key) ?? null,
  });
  return (
    <ConfirmAction
      label={t("cancelSession")}
      icon={<Ban className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full px-4 sm:w-fit"
      title={t("cancelTitle")}
      description={t("cancelDescription")}
      confirmLabel={t("cancelSession")}
      action={formAction}
      fields={{ locale, workspaceId, sessionId }}
    />
  );
}

export function DeleteWorkspaceSessionButton({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  const t = useTranslations("Workspaces.sessions");
  const message = useWorkspaceMessage();
  const locale = useLocale();
  const [, formAction] = useDepartingActionState(deleteWorkspaceSessionAction, IDLE_WORKSPACE_STATE, {
    success: () => t("deleted"),
    error: (key) => message(key) ?? null,
  });
  return (
    <ConfirmAction
      label={t("delete")}
      icon={<Trash2 className="size-4" aria-hidden />}
      variant="outline"
      triggerClassName="h-11 w-full px-4 sm:w-fit"
      title={t("deleteTitle")}
      description={t("deleteDescription")}
      action={formAction}
      fields={{ locale, workspaceId, sessionId }}
    />
  );
}
