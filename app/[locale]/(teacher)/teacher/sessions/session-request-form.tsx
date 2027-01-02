"use client";

import { startTransition, useState, type ComponentProps, type FormEvent } from "react";

import { REQUEST_DIALOG_ACTIONS, RequestDialog } from "@/components/teacher/request-dialog";
import { useLocale, useTranslations } from "next-intl";

import { assistantCreateSessionRequestAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/requests/actions";
import { createSessionRequestAction } from "@/app/[locale]/(teacher)/teacher/sessions/actions";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { TimeRangeFields } from "@/components/center/time-range-fields";
import { RequestContactFields, type RequestContact } from "@/components/teacher/request-contact-fields";
import { RequestPriceField } from "@/components/teacher/request-price-field";
import {
  ConfirmDaysLine,
  DayHoursLine,
  RoomWishField,
  useBranchHoursError,
  useRoomAvailability,
  wishedRooms,
} from "@/components/teacher/room-availability";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { movedEnd } from "@/lib/room-times";
import { SessionKindField, type SessionKindValue } from "@/components/shared/session-kind-field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { cn } from "@/lib/utils";
import { IDLE_TEACHER_STATE, type TeacherActionState } from "@/lib/validation/teacher";
import { useGuardedActionState, useActionFeedback } from "@/lib/ui/action-feedback";
import { OwnScheduleNotice, useOwnOverlapConfirmation } from "@/components/shared/own-schedule-notice";
import { OWN_OVERLAP_ERROR } from "@/lib/validation/own-schedule";
import { useDraftState } from "@/lib/client/form-draft";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";

/** `price`: the class's own, formatted — an extra session is at that price (AA4, T55). */
export type TeacherClassOption = { value: string; label: string; price: string };

export type RequestBranchOption = {
  id: string;
  name: string;
  /** An active teacher here (Y9) — only a member has classes to ask an extra session on. */
  member: boolean;
  /** The teacher's own classes here. */
  classes: TeacherClassOption[];
  /** For a one-time session: a member's branch picks, else the active global catalog. */
  catalog: CatalogPickerData;
  /** AA5 — the branch's today: no earlier day can be picked (and the server refuses a time already past). */
  todayIso: string;
};

type Mode = "class" | "oneOff";

const BLANK_WHEN = { date: "", startTime: "", endTime: "" };

/**
 * "Request a new session" (spec §4.2 item 2; Y9, D-Y09): Regular, a Revision or
 * an Exam (BUG7); an extra session on one of the teacher's classes at a branch
 * where they teach (its price is the class's, shown read-only; a revision or an
 * exam may ask for its own), or a one-time session (title, education system,
 * grade and subject, a required price — AA4), with the date, the
 * time and an optional preferred room, each room marked free or busy at that
 * time (AA14, U3). The room set and the centre cut are
 * never the teacher's to set — the branch decides both when it approves. A
 * branch where the teacher is not a member offers only the one-time session
 * and asks for their contact.
 *
 * U7: the form names its branch; with more than one, a Branch select comes
 * first and the rest follows it. The action re-resolves the posted branch and
 * re-checks the class there. The form keeps what was typed after a refusal.
 */
export function SessionRequestForm({
  branches,
  teacherId,
  defaultSubjectId,
  contact,
  onCancel,
  onSent,
}: {
  branches: RequestBranchOption[];
  /** AA4 (T35) — the teacher's default subject: pre-selected, always changeable. */
  defaultSubjectId?: string | null;
  /** W7b: set on an assistant's page — the request is filed for this teacher (D-W37). */
  teacherId?: string;
  contact?: RequestContact;
  onCancel?: () => void;
  /** Z3: told the confirmation when a request is sent — a dialog closes on it instead of showing it inline. */
  onSent?: (message: string) => void;
}) {
  const t = useTranslations("TeacherRequests.session");
  const tShared = useTranslations("TeacherRequests");
  const tScope = useTranslations("TeacherScope");
  const tErrors = useTranslations("TeacherRequests.errors");
  const locale = useLocale();
  const [branchId, setBranchId] = useDraftState("branchId", branches.length === 1 ? branches[0].id : "");
  const branch = branches.find((entry) => entry.id === branchId) ?? null;
  const hasClasses = Boolean(branch && branch.member && branch.classes.length > 0);
  const [chosenMode, setMode] = useDraftState<Mode>("mode", "class");
  const mode: Mode = hasClasses ? chosenMode : "oneOff";
  const [systemId, setSystemId] = useDraftState("systemId", "");
  const system = branch?.catalog.systems.find((option) => option.value === systemId) ?? null;
  const [classId, setClassId] = useDraftState("classId", "");
  const chosenClass = branch?.classes.find((option) => option.value === classId) ?? null;
  // Y16, BUG7: Regular, Revision or Exam; the last two may ask for a price of their own on a class.
  const [kind, setKind] = useDraftState<SessionKindValue>("sessionKind", "REGULAR");
  const [round, setRound] = useState(0);
  // UI1: the branch the last try was sent with — an empty one is "required", not "no longer available".
  const [sentBranchId, setSentBranchId] = useState<string | null>(null);
  const [when, setWhen] = useDraftState("when", BLANK_WHEN);
  const [room, setRoom] = useDraftState("room", "");
  const availability = useRoomAvailability({
    centerId: branchId,
    teacherId,
    rooms: wishedRooms(room),
    request: branchId === "" ? null : { kind: "session", ...when },
  });
  function startAgain() {
    setSystemId("");
    setClassId("");
    setWhen(BLANK_WHEN);
    setRoom("");
    setKind("REGULAR");
  }

  const send = teacherId ? assistantCreateSessionRequestAction : createSessionRequestAction;
  const [state, formAction] = useGuardedActionState(async (previous: TeacherActionState, formData: FormData) => {
    const next = await send(previous, formData);
    // A sent request clears the form (a fresh mount); a refusal keeps it.
    if (next.status === "created") {
      setRound((value) => value + 1);
      startAgain();
      onSent?.(branch && !branch.member ? t("submittedTeachHere") : t("submitted"));
    }
    return next;
  }, IDLE_TEACHER_STATE);
  // In a dialog, `onSent` closes it and says the same words.
  useActionFeedback(state, {
    success: () => (onSent ? null : branch && !branch.member ? t("submittedTeachHere") : t("submitted")),
  });

  // BUG2 (note 4): the last answer, while the branch, day, times and room are still what it was given for.
  const { answer, question } = useSlotAnswer(state, { branchId, when, room });
  const error = (name: string) => (answer.fieldErrors?.[name] ? tErrors(answer.fieldErrors[name]) : undefined);
  const branchError =
    sentBranchId !== branchId ? undefined : branchId === "" ? tErrors("required") : error("centerId");
  const hoursError = useBranchHoursError(answer);
  // AA10 (T32, D-AA10-4): the teacher's own sessions anywhere at this time —
  // BUG2: read as the times are typed, and gone as soon as they change.
  const own = useOwnOverlapConfirmation(answer, question, availability.own);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    own.apply(formData);
    setSentBranchId(branchId);
    startTransition(() => formAction(formData));
  }

  return (
    <form key={round} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="kind" value="session" />
      <SlotQuestionField question={question} />
      <input type="hidden" name="mode" value={mode} />
      {teacherId ? <input type="hidden" name="teacherId" value={teacherId} /> : null}
      {branches.length === 1 ? <input type="hidden" name="centerId" value={branchId} /> : null}

      {branches.length > 1 ? (
        <FieldGrid>
          <Field id="session-request-branch" label={tScope("branch")} error={branchError}>
            <Select
              id="session-request-branch"
              name="centerId"
              value={branchId}
              onValueChange={(next) => {
                setBranchId(next);
                // Each branch has its own classes and picks: the fields below start again.
                startAgain();
              }}
              placeholder={tScope("branchPlaceholder")}
              required
              aria-invalid={branchError ? true : undefined}
              options={branches.map((entry) => ({
                value: entry.id,
                label: entry.member ? entry.name : `${entry.name} · ${tShared("notMemberTag")}`,
              }))}
            />
          </Field>
        </FieldGrid>
      ) : null}

      <div key={branchId} className="flex flex-col gap-4">
        {branch && !branch.member && contact ? (
          <RequestContactFields idPrefix="session-request" contact={contact} error={error("contactPhone")} />
        ) : null}

        <div
          role="group"
          aria-label={t("modeLabel")}
          className={cn(SEGMENTED_GROUP, "sm:max-w-md")}
        >
          {(["class", "oneOff"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              disabled={value === "class" && !hasClasses}
              onClick={() => setMode(value)}
              className={segmentClass(mode === value)}
            >
              {value === "class" ? t("modeClass") : t("modeOneOff")}
            </button>
          ))}
        </div>
        <p className="-mt-2 text-xs text-text-muted">
          {mode === "class" ? t("modeClassHint") : branch && !branch.member ? t("modeOneOffTeachHereHint") : t("modeOneOffHint")}
        </p>

        <SessionKindField id="session-request-kind" value={kind} onChange={setKind} />

        {mode === "class" ? (
          <FieldGrid>
            <Field id="session-request-class" label={t("class")} error={error("classGroupId")}>
              <Select id="session-request-class" name="classGroupId" value={chosenClass ? classId : ""} onValueChange={setClassId} required>
                <option value="" disabled>
                  {t("classPlaceholder")}
                </option>
                {(branch?.classes ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            {chosenClass ? (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-text-primary">{t("classPrice")}</span>
                <p className="flex min-h-11 md:dense:min-h-10 items-center rounded-lg bg-surface-subtle px-3 py-1 text-sm tabular-nums text-text-primary">
                  {chosenClass.price}
                </p>
                <p className="-mt-1 text-xs text-text-muted">{t(kind === "REGULAR" ? "classPriceHint" : "classPriceHintOwn")}</p>
              </div>
            ) : null}
            {kind !== "REGULAR" ? (
              <Field id="session-request-ownPrice" label={t("ownPrice")} hint={t("ownPriceHint")} optional error={error("proposedPrice")}>
                <MoneyInput id="session-request-ownPrice" name="proposedPrice" aria-invalid={error("proposedPrice") ? true : undefined} />
              </Field>
            ) : null}
          </FieldGrid>
        ) : (
          <FieldGrid cols={3}>
            <Field id="session-request-title" label={t("titleField")} error={error("title")} className="col-span-full">
              <Input id="session-request-title" name="title" maxLength={80} required />
            </Field>
            <CatalogPickerFields
              idPrefix="session-request"
              data={branch?.catalog ?? { systems: [], grades: [], subjects: [] }}
              preferredSubjectId={defaultSubjectId}
              branchMissing={branch === null}
              onSystemChange={setSystemId}
              noneLabel={t("none")}
              errors={{
                educationSystemId: error("educationSystemId"),
                gradeId: error("gradeId"),
                subjectId: error("subjectId"),
              }}
            />
            <div className="col-span-full">
              <RequestPriceField
                idPrefix="session-request"
                label={t("proposedPrice")}
                centerId={branchId}
                educationSystemId={system?.value ?? ""}
                systemName={system?.label ?? null}
                teacherId={teacherId}
                error={error("proposedPrice")}
              />
            </div>
          </FieldGrid>
        )}

        <FieldGrid cols={3}>
          <Field id="session-request-date" label={t("date")} error={error("date")}>
            <DatePicker
              id="session-request-date"
              name="date"
              todayIso={branch?.todayIso}
              minIso={branch?.todayIso}
              required
              onValueChange={(date) => setWhen((value) => ({ ...value, date }))}
            />
            <DayHoursLine day={when.date} hours={availability.hours} />
          </Field>
          <TimeRangeFields
            idPrefix="session-request-time"
            startLabel={t("start")}
            endLabel={t("end")}
            start={when.startTime}
            end={when.endTime}
            onChange={({ start, end }) => setWhen((value) => ({ ...value, startTime: start, endTime: end }))}
            busy={availability.busy}
            error={error("startTime") ?? error("endTime")}
            required
            className="@lg:col-span-2"
          />
        </FieldGrid>

        <RoomWishField
          idPrefix="session-request"
          availability={availability}
          value={room}
          onChange={setRoom}
          error={error("preferredRoomId")}
          onUseTime={(_row, startTime) => setWhen((value) => ({ ...value, startTime, endTime: movedEnd(value, startTime) }))}
        />

        <Field id="session-request-note" label={t("note")} optional error={error("note")}>
          <Textarea id="session-request-note" name="note" maxLength={300} rows={2} placeholder={t("notePlaceholder")} />
        </Field>
        <ConfirmDaysLine days={availability.confirmDays} />
      </div>

      <OwnScheduleNotice idPrefix="session-request" overlaps={own.overlaps} total={own.total} confirmed={own.confirmed} onConfirmedChange={own.setConfirmed} />

      {hoursError ? (
        <AnswerMessage answer={answer}>{hoursError}</AnswerMessage>
      ) : answer.error && answer.error !== OWN_OVERLAP_ERROR ? (
        <AnswerMessage answer={answer}>{tErrors(answer.error)}</AnswerMessage>
      ) : null}
      <div className={onCancel ? REQUEST_DIALOG_ACTIONS : "flex flex-col gap-2 sm:flex-row"}>
        <SubmitButton className="w-full sm:w-auto" disabled={own.blocked}>{t("submit")}</SubmitButton>
        {onCancel ? (
          <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={onCancel}>
            {tShared("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * The Sessions page's request dialog (CP-B). The page is a Server Component
 * and cannot hand `RequestDialog` its function child, so this client wrapper
 * does: the page passes data only.
 */
export function SessionRequestDialog({
  label,
  title,
  description,
  cancelLabel,
  draft,
  trigger,
  ...form
}: { label: string; title: string; description: string; cancelLabel: string } & Pick<ComponentProps<typeof RequestDialog>, "draft" | "trigger"> & Omit<
  ComponentProps<typeof SessionRequestForm>,
  "onCancel" | "onSent"
>) {
  return (
    <RequestDialog label={label} title={title} description={description} cancelLabel={cancelLabel} draft={draft} trigger={trigger}>
      {({ close, sent }) => <SessionRequestForm {...form} onCancel={close} onSent={sent} />}
    </RequestDialog>
  );
}
