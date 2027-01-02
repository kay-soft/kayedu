"use client";

import { startTransition, useState, type ComponentProps, type FormEvent } from "react";

import { REQUEST_DIALOG_ACTIONS, RequestDialog } from "@/components/teacher/request-dialog";
import { useLocale, useTranslations } from "next-intl";

import { assistantCreateClassRequestAction } from "@/app/[locale]/(assistant)/assistant/[teacherId]/requests/actions";
import { createClassRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/actions";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { ClassPeriodFields, type TermOption } from "@/components/center/class-period-fields";
import { WeeklyScheduleRows } from "@/components/center/weekly-schedule-rows";
import { RequestContactFields, type RequestContact } from "@/components/teacher/request-contact-fields";
import { RequestFormSection } from "@/components/teacher/request-form-section";
import { RequestPriceField } from "@/components/teacher/request-price-field";
import {
  ConfirmDaysLine,
  RoomWishField,
  WeekdayHoursLine,
  useBranchHoursError,
  useRoomAvailability,
  wishedRooms,
} from "@/components/teacher/room-availability";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { movedEnd } from "@/lib/room-times";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { IDLE_TEACHER_STATE, type TeacherActionState } from "@/lib/validation/teacher";
import { useGuardedActionState, useActionFeedback } from "@/lib/ui/action-feedback";
import { OwnScheduleNotice, useOwnOverlapConfirmation } from "@/components/shared/own-schedule-notice";
import { OWN_OVERLAP_ERROR } from "@/lib/validation/own-schedule";
import { useDraftState } from "@/lib/client/form-draft";
import type { WeeklySlotRow } from "@/lib/scheduling";

export type SelectOption = { value: string; label: string };

/** The weekly times and dates as typed so far — what the room check asks about (AA14, U3). */
const BLANK_WHEN: { slots: WeeklySlotRow[]; startDate: string; endDate: string } = {
  slots: [{ dayOfWeek: 6, startTime: "", endTime: "" }],
  startDate: "",
  endDate: "",
};

export type ClassRequestBranch = {
  id: string;
  name: string;
  /** An active teacher here — otherwise the request is "teach here" and carries a phone (Y9). */
  member: boolean;
  /** A member: the branch's own picks. A non-member: the active global catalog (the branch decides at approval). */
  catalog: CatalogPickerData;
  /** The branch's active term presets — a term only fills the two dates. */
  terms: TermOption[];
  /** AA5 — the branch's today: a class asked for starts then or later. */
  todayIso: string;
};

/**
 * "Request a new class" (spec §4.2 item 4; Y9, D-Y09): everything a teacher
 * can propose from the New class dialog — education system, grade, subject,
 * the weekly rows, the class period (or a term), the price per session
 * (required since AA4, T55, with the branch's cut and the split beside it — the
 * branch still sets the final price and its cut), a wished room marked free or
 * busy (AA14, U3), the joining options and a note. Never the room set or a centre cut. A branch where the
 * teacher is not a member also shows their contact (name and email read-only,
 * a phone they can edit).
 *
 * U7: the request names its branch; with more than one, a Branch select comes
 * first and the rest follows it (keyed by branch, so each branch's own catalog
 * and terms load). The form keeps what was typed after a refusal (Y1): it
 * submits through `startTransition`, not a `<form action>`.
 */
export function ClassRequestForm({
  branches,
  teacherId,
  defaultSubjectId,
  contact,
  onCancel,
  onSent,
}: {
  branches: ClassRequestBranch[];
  /** AA4 (T35) — the teacher's default subject: pre-selected, always changeable. */
  defaultSubjectId?: string | null;
  /** W7b: set on an assistant's page — the request is filed for this teacher (D-W37). */
  teacherId?: string;
  /** The signed-in teacher's own account details, for a branch where they are not a member. */
  contact?: RequestContact;
  onCancel?: () => void;
  /** Z3: told the confirmation when a request is sent — a dialog closes on it instead of showing it inline. */
  onSent?: (message: string) => void;
}) {
  const t = useTranslations("TeacherRequests.class");
  const tShared = useTranslations("TeacherRequests");
  const tScope = useTranslations("TeacherScope");
  const tErrors = useTranslations("TeacherRequests.errors");
  const locale = useLocale();
  const [branchId, setBranchId] = useDraftState("branchId", branches.length === 1 ? branches[0].id : "");
  const branch = branches.find((entry) => entry.id === branchId) ?? null;
  const [systemId, setSystemId] = useDraftState("systemId", "");
  const system = branch?.catalog.systems.find((option) => option.value === systemId) ?? null;
  const [round, setRound] = useState(0);
  // UI1: the branch the last try was sent with — an empty one is "required", not "no longer available".
  const [sentBranchId, setSentBranchId] = useState<string | null>(null);
  const [when, setWhen] = useDraftState("when", BLANK_WHEN);
  const [room, setRoom] = useDraftState("room", "");
  const availability = useRoomAvailability({
    centerId: branchId,
    teacherId,
    rooms: wishedRooms(room),
    request: branchId === "" ? null : { kind: "class", ...when },
  });
  function startAgain() {
    setSystemId("");
    setWhen(BLANK_WHEN);
    setRoom("");
  }

  const send = teacherId ? assistantCreateClassRequestAction : createClassRequestAction;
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
      <input type="hidden" name="kind" value="class" />
      <SlotQuestionField question={question} />
      {teacherId ? <input type="hidden" name="teacherId" value={teacherId} /> : null}
      {branches.length === 1 ? <input type="hidden" name="centerId" value={branchId} /> : null}

      {branches.length > 1 ? (
        <FieldGrid>
          <Field id="request-centerId" label={tScope("branch")} error={branchError}>
            <Select
              id="request-centerId"
              name="centerId"
              value={branchId}
              onValueChange={(next) => {
                setBranchId(next);
                // Each branch has its own picks: the fields below start again.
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

      {/* Keyed by branch: each branch offers its own catalog picks and terms. */}
      <div key={branchId} className="flex flex-col gap-4">
        {branch && !branch.member && contact ? (
          <RequestContactFields idPrefix="request" contact={contact} error={error("contactPhone")} />
        ) : null}

        <RequestFormSection title={t("sectionWhat")}>
          <FieldGrid cols={3}>
            <CatalogPickerFields
              idPrefix="request"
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
          </FieldGrid>
        </RequestFormSection>

        <RequestFormSection title={t("sectionWhen")} description={t("sectionWhenHint")}>
          <WeeklyScheduleRows
            idPrefix="request-slot"
            error={error("slots")}
            value={when.slots}
            onChange={(slots) => setWhen((value) => ({ ...value, slots }))}
            busyByDay={availability.busyByDay}
          />
          <WeekdayHoursLine days={when.slots.map((slot) => slot.dayOfWeek)} hoursByDay={availability.hoursByDay} />
          <ClassPeriodFields
            idPrefix="request-period"
            terms={branch?.terms ?? []}
            withTerms={(branch?.terms.length ?? 0) > 0}
            defaultValue={{ startDate: "", endDate: "" }}
            minIso={branch?.todayIso}
            startError={error("startDate")}
            endError={error("endDate")}
            onChange={({ startDate, endDate }) => setWhen((value) => ({ ...value, startDate, endDate }))}
          />
          <RoomWishField
            idPrefix="request"
            availability={availability}
            value={room}
            onChange={setRoom}
            error={error("preferredRoomId")}
            onUseTime={(index, startTime) =>
              setWhen((value) => ({
                ...value,
                slots: value.slots.map((slot, at) => (at === index ? { ...slot, startTime, endTime: movedEnd(slot, startTime) } : slot)),
              }))
            }
          />
        </RequestFormSection>

        <RequestFormSection title={t("sectionTerms")}>
          <FieldGrid>
            <RequestPriceField
              idPrefix="request"
              label={t("proposedPrice")}
              centerId={branchId}
              educationSystemId={system?.value ?? ""}
              systemName={system?.label ?? null}
              teacherId={teacherId}
              error={error("proposedPrice")}
            />
            <Field id="request-lateThresholdMinutes" label={t("lateThreshold")} error={error("lateThresholdMinutes")}>
              <Input
                id="request-lateThresholdMinutes"
                name="lateThresholdMinutes"
                type="number"
                dir="ltr"
                min={0}
                defaultValue={10}
              />
            </Field>
          </FieldGrid>
        </RequestFormSection>

        <RequestFormSection title={t("sectionJoining")}>
          <FieldGrid cols={2}>
            <Field id="request-requiresConfirmation" label={t("enrolment")}>
              <Select id="request-requiresConfirmation" name="requiresConfirmation" defaultValue="false">
                <option value="false">{t("enrolmentInstant")}</option>
                <option value="true">{t("enrolmentApproval")}</option>
              </Select>
            </Field>
            <Field id="request-sessionBookingMode" label={t("bookingMode")} error={error("sessionBookingMode")}>
              <Select id="request-sessionBookingMode" name="sessionBookingMode" defaultValue="INSTANT">
                <option value="INSTANT">{t("bookingInstant")}</option>
                <option value="APPROVAL">{t("bookingApproval")}</option>
                <option value="OFF">{t("bookingOff")}</option>
              </Select>
            </Field>
          </FieldGrid>
        </RequestFormSection>

        <Field id="request-note" label={t("note")} optional error={error("note")}>
          <Textarea id="request-note" name="note" maxLength={300} rows={2} placeholder={t("notePlaceholder")} />
        </Field>
        <p className="text-xs text-text-muted">{t("branchDecides")}</p>
        <ConfirmDaysLine days={availability.confirmDays} />
      </div>

      <OwnScheduleNotice idPrefix="class-request" overlaps={own.overlaps} total={own.total} confirmed={own.confirmed} onConfirmedChange={own.setConfirmed} />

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
 * The Classes page's request dialog (CP-B; on both tabs since AA5, T42). The page is a Server Component
 * and cannot hand `RequestDialog` its function child, so this client wrapper
 * does: the page passes data only.
 */
export function ClassRequestDialog({
  label,
  title,
  description,
  cancelLabel,
  draft,
  trigger,
  ...form
}: { label: string; title: string; description: string; cancelLabel: string } & Pick<ComponentProps<typeof RequestDialog>, "draft" | "trigger"> & Omit<
  ComponentProps<typeof ClassRequestForm>,
  "onCancel" | "onSent"
>) {
  return (
    <RequestDialog label={label} title={title} description={description} cancelLabel={cancelLabel} draft={draft} trigger={trigger}>
      {({ close, sent }) => <ClassRequestForm {...form} onCancel={close} onSent={sent} />}
    </RequestDialog>
  );
}
