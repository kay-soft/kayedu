"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createClassAction,
  createClassWithNewTeacherAction,
} from "@/app/[locale]/(center)/classes/actions";
import { approveClassRequestAction } from "@/app/[locale]/(center)/approvals/request-actions";
import {
  ClassFields,
  type ClassFieldsValues,
  type ClassPlacementInputs,
} from "@/components/center/class-fields";
import type { TermOption } from "@/components/center/class-period-fields";
import { NewTeacherFields } from "@/components/center/new-teacher-fields";
import type { RoomOption } from "@/components/center/room-set-picker";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { TeacherPicker, type TeacherOption } from "@/components/center/teacher-picker";
import { useBusyTimes } from "@/components/center/use-busy-times";
import { useOfferToast } from "@/components/center/use-offer-toast";
import { useRoomsFree } from "@/components/center/use-rooms-free";
import { WeeklyScheduleRows } from "@/components/center/weekly-schedule-rows";
import { useSessionSyncWords } from "@/components/center/session-sync-notice";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FieldError } from "@/components/shared/form-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { Button } from "@/components/ui/button";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { useDraftState } from "@/lib/client/form-draft";
import type { SystemDefaults } from "@/lib/catalog";
import { movedEnd } from "@/lib/room-times";
import { effectiveRoomIds, type RoomLinkPair } from "@/lib/rooms";
import { weeklySlotsError, type WeeklySlotRow } from "@/lib/scheduling";
import { IDLE_CLASS_STATE, type ClassActionState } from "@/lib/validation/classes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";

export type ClassFormDefaults = {
  lateThresholdMinutes: number;
  /** AA2 (T52): "Any teacher can send class and session requests" — the inline New teacher's switch reads on. */
  openToRequests: boolean;
};

/** Errors the conflict notice already lists — shown in the banner as a pointer, not twice. */
const CONFLICT_ERRORS = new Set(["scheduleConflict", "conflictsNeedConfirmation"]);

type TeacherMode = "select" | "new";

/**
 * Y9 (D-Y09) — the dialog opened by **Approve** on a teacher's class request:
 * prefilled from the request (whatever it carries; an old request leaves the
 * rest empty), the teacher fixed to the requester (shown, never posted), and
 * the save approving the request in the same transaction as the class — or,
 * when staff changed something (AA14, U4), sending it back to the teacher.
 */
export type ClassRequestPrefill = {
  id: string;
  teacher: { userId: string; name: string; member: boolean };
  values: Partial<ClassFieldsValues>;
  rows: WeeklySlotRow[];
};

/**
 * The New class dialog (R6, docs/04 §11.15) — class, weekly schedule rows and
 * every session of its period, created in ONE step, in the shared
 * `DialogShell` with the sectioned `ClassFields`.
 *
 * - **Teacher** — "Select teacher" (the searchable `TeacherPicker`) or "New
 *   teacher", which shows the Add teacher form's own fields
 *   (`NewTeacherFields`) and runs `createClassWithNewTeacherAction`: the
 *   teacher and the class are created in one transaction, so a failure in
 *   either leaves nothing behind. A phone that already belongs to someone
 *   comes back as a match to confirm ("Use this person"), never a second
 *   person; one who already teaches here is offered to be selected instead.
 * - **Weekly schedule** — one or more rows (weekday, start, end); the live
 *   conflict preview checks the whole period as the teacher, rooms, period or
 *   rows change, and its notice — with the one confirm tick — sits right under
 *   the rows. The create button stays disabled until a WARN list is ticked
 *   (never under DENY).
 *
 * The form keeps everything typed after a refusal: it submits through
 * `startTransition` rather than a `<form action>`, which React resets.
 * The price and the cut start from the chosen education system's defaults (AA4,
 * T20); everything else from the centre's general settings (docs/04 §5 "Dialog").
 */
export function NewClassDialogContent({
  open,
  onOpenChange,
  teachers,
  catalog,
  systemDefaults,
  rooms,
  roomLinks,
  terms,
  noneLabel,
  defaults,
  request,
  lockedTeacher,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Y9 — approve a teacher's request with this class (see `ClassRequestPrefill`). */
  request?: ClassRequestPrefill;
  /**
   * AA5 (T4) — opened from a teacher's own page: the class is theirs. They are
   * shown, not picked, and "New teacher" is not offered.
   */
  lockedTeacher?: { userId: string; name: string };
  teachers: TeacherOption[];
  /** The centre's offered systems → grades → subjects (U3). */
  catalog: CatalogPickerData;
  systemDefaults: Record<string, SystemDefaults>;
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  terms: TermOption[];
  noneLabel: string;
  defaults: ClassFormDefaults;
}) {
  const t = useTranslations("Classes");
  const tNew = useTranslations("Classes.newTeacher");
  const tErrors = useTranslations("Classes.errors");
  const tCommon = useTranslations("Settings.common");
  const tPeopleErrors = useTranslations("People.errors");
  const locale = useLocale();

  const syncWords = useSessionSyncWords();
  const tToast = useTranslations("Toasts");
  const added = (status: string, result: ClassActionState) =>
    status === "created" ? [tToast(request ? "requestApproved" : "classAdded"), syncWords(result.sessions)].filter(Boolean).join(" ") : null;
  const [selectState, selectAction, selectPending] = useGuardedActionState(createClassAction, IDLE_CLASS_STATE);
  useActionFeedback(selectState, { success: added });
  const [newState, newAction, newPending] = useGuardedActionState(
    createClassWithNewTeacherAction,
    IDLE_CLASS_STATE,
  );
  useActionFeedback(newState, { success: added });
  const offerToast = useOfferToast();
  const [approveState, approveAction, approvePending] = useGuardedActionState(
    offerToast(approveClassRequestAction),
    IDLE_CLASS_STATE,
  );
  useActionFeedback(approveState, { success: added });
  const [submittedMode, setSubmittedMode] = useState<TeacherMode>("select");
  const state: ClassActionState = request ? approveState : submittedMode === "new" ? newState : selectState;
  const pending = selectPending || newPending || approvePending;

  const [mode, setMode] = useDraftState<TeacherMode>("teacherMode", "select");
  const [teacherId, setTeacherId] = useDraftState("teacherId", lockedTeacher?.userId ?? "");
  // BUG3 (note 16): a new teacher's default subject fills this class's empty one too.
  const [newTeacherSubject, setNewTeacherSubject] = useState("");
  const [rows, setRows] = useDraftState<WeeklySlotRow[]>(
    "rows",
    request && request.rows.length > 0 ? request.rows : [{ dayOfWeek: 6, startTime: "", endTime: "" }],
  );
  const [placement, setPlacement] = useDraftState<ClassPlacementInputs>("placement", {
    roomId: request?.values.roomId || null,
    extraRoomIds: request?.values.extraRoomIds ?? [],
    startDate: request?.values.startDate ?? "",
    endDate: request?.values.endDate ?? "",
  });
  // Y9: a request's teacher — a member is checked for clashes like any teacher;
  // a non-member has no booking here yet (only the rooms are checked).
  const requestTeacherId = request ? (request.teacher.member ? request.teacher.userId : null) : undefined;
  const [matchPending, setMatchPending] = useState(false);

  // BUG2 (note 4): the last answer, while the times, rooms, period and teacher are still what it was given for.
  const { answer, question } = useSlotAnswer(state, { rows, placement, mode, teacherId: mode === "select" ? teacherId : null });

  const checkable =
    weeklySlotsError(rows, { required: true }) === null &&
    Boolean(placement.roomId) &&
    placement.startDate !== "" &&
    placement.endDate !== "" &&
    placement.startDate <= placement.endDate &&
    (request !== undefined || mode === "new" || teacherId !== "");
  const slotConflicts = useSlotConflicts(
    checkable
      ? {
          kind: "newClass",
          locale,
          teacherId: requestTeacherId !== undefined ? requestTeacherId : mode === "select" ? teacherId : null,
          roomId: placement.roomId!,
          extraRoomIds: placement.extraRoomIds,
          startDate: placement.startDate,
          endDate: placement.endDate,
          slots: rows,
        }
      : null,
    answer.error ? answer : undefined,
  );
  // BUG2 (note 2): every room that is busy at these times, before one is chosen.
  const roomsFree = useRoomsFree(
    weeklySlotsError(rows, { required: true }) === null && placement.startDate !== "" && placement.startDate <= placement.endDate
      ? {
          rooms: effectiveRoomIds(placement.roomId, placement.extraRoomIds),
          request: { kind: "class", slots: rows, startDate: placement.startDate, endDate: placement.endDate },
        }
      : null,
  );

  // Y5: the rows' pickers mark what the chosen rooms / teacher already hold across the period.
  const periodKnown =
    placement.startDate !== "" && placement.endDate !== "" && placement.startDate <= placement.endDate;
  const busyRoomIds = effectiveRoomIds(placement.roomId, placement.extraRoomIds);
  const busyTeacherId =
    requestTeacherId !== undefined ? requestTeacherId : mode === "select" && teacherId !== "" ? teacherId : null;
  const busy = useBusyTimes(
    periodKnown && (busyRoomIds.length > 0 || busyTeacherId)
      ? {
          kind: "weekly",
          startDate: placement.startDate,
          endDate: placement.endDate,
          roomIds: busyRoomIds,
          teacherId: busyTeacherId,
        }
      : null,
  );

  useEffect(() => {
    if (state.status === "created" || state.status === "offered") onOpenChange(false);
  }, [state.status, onOpenChange]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setSubmittedMode(mode);
    startTransition(() =>
      request ? approveAction(formData) : mode === "new" ? newAction(formData) : selectAction(formData),
    );
  }

  // The banner names the half that refused (R6): which part failed, and why.
  // A match waiting to be confirmed is not a failure — the panel handles it.
  const teacherFailed =
    answer.status !== "matchFound" &&
    (answer.part === "teacher" || Object.keys(answer.teacherFieldErrors ?? {}).length > 0);
  const teacherReason = teacherFailed
    ? answer.part === "teacher" && answer.error
      ? tPeopleErrors(answer.error)
      : tNew("checkFields")
    : null;
  const classFailed = answer.part === "class" || Object.keys(answer.fieldErrors ?? {}).length > 0;
  const classReason = classFailed ? (answer.error ? tErrors(answer.error) : tNew("checkFields")) : null;
  const requestTerm = request
    ? terms.find(
        (term) =>
          term.endDate === request.values.endDate &&
          (term.startDate === request.values.startDate || term.classStart === request.values.startDate),
      )
    : undefined;
  const plainError =
    answer.error && !answer.part && !CONFLICT_ERRORS.has(answer.error) ? tErrors(answer.error) : null;

  const alreadyTeacher =
    answer.part === "teacher" && answer.error === "alreadyTeacher" && answer.match ? answer.match : null;
  const fieldError = (name: string) =>
    answer.fieldErrors?.[name] ? tErrors(answer.fieldErrors[name]) : undefined;

  const requestTeacherSection = request ? (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-subtle p-3 text-sm">
      <span className="text-xs font-medium text-text-muted">{t("fields.teacher")}</span>
      <span className="font-medium text-text-primary">{request.teacher.name}</span>
      <span className="text-xs text-text-secondary">
        {request.teacher.member ? t("request.teacherMember") : t("request.teacherNew")}
      </span>
    </div>
  ) : null;

  const lockedTeacherSection = lockedTeacher ? (
    <div className="flex flex-col gap-1">
      <input type="hidden" name="teacherId" value={lockedTeacher.userId} />
      <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-subtle p-3 text-sm">
        <span className="text-xs font-medium text-text-muted">{t("fields.teacher")}</span>
        <span className="font-medium text-text-primary">{lockedTeacher.name}</span>
      </div>
      {fieldError("teacherId") ? <FieldError>{fieldError("teacherId")}</FieldError> : null}
    </div>
  ) : null;

  const teacherSection = requestTeacherSection ?? lockedTeacherSection ?? (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        aria-label={tNew("modeLabel")}
        className={SEGMENTED_GROUP}
      >
        {(["select", "new"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={segmentClass(mode === value, "gap-1.5")}
          >
            {value === "new" ? <UserPlus className="size-4" aria-hidden /> : null}
            {value === "select" ? tNew("modeSelect") : tNew("modeNew")}
          </button>
        ))}
      </div>

      <div hidden={mode !== "select"}>
        <Field
          id="class-create-teacherId"
          label={t("fields.teacher")}
          // UI1: nobody chosen is "required", not a record that no longer exists.
          error={answer.fieldErrors?.teacherId && teacherId === "" ? tErrors("required") : fieldError("teacherId")}
        >
          <TeacherPicker
            id="class-create-teacherId"
            teachers={teachers}
            value={teacherId}
            onValueChange={setTeacherId}
            required
            invalid={Boolean(answer.fieldErrors?.teacherId)}
          />
        </Field>
      </div>

      {/* Always mounted (just hidden) so toggling away never loses what was typed. */}
      <div hidden={mode !== "new"} className="flex flex-col gap-3">
        <p className="text-xs text-text-muted">{tNew("modeNewHint")}</p>
        {alreadyTeacher ? (
          <div className="flex flex-col gap-2 rounded-lg border border-info/30 bg-info-bg/60 p-3 text-sm" role="status">
            <p className="text-text-primary">{tNew("alreadyTeacher", { name: alreadyTeacher.name ?? "" })}</p>
            <Button
              type="button"
              className="h-11 w-full sm:w-auto"
              onClick={() => {
                setTeacherId(alreadyTeacher.userId);
                setMode("select");
              }}
            >
              {tNew("selectThem", { name: alreadyTeacher.name ?? "" })}
            </Button>
          </div>
        ) : null}
        <NewTeacherFields
          openToRequests={defaults.openToRequests}
          subjects={catalog.subjects}
          onDefaultSubjectChange={setNewTeacherSubject}
          idPrefix="class-teacher"
          fieldErrors={answer.teacherFieldErrors}
          serverMatch={answer.status === "matchFound" ? (answer.match ?? null) : null}
          showHeader={false}
          onPendingChange={setMatchPending}
        />
      </div>
    </div>
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={request ? t("request.title") : t("addTitle")}
      description={request ? t("request.description") : t("addDescription")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={request ? t("request.submit") : t("add")}
      submitPending={pending}
      submitDisabled={slotConflicts.blocked || (mode === "new" && matchPending)}
    >
      <input type="hidden" name="locale" value={locale} />
      <SlotQuestionField question={question} />
      {request ? <input type="hidden" name="requestId" value={request.id} /> : null}

      <div className="flex flex-col gap-3">
        {teacherReason ? (
          <AnswerMessage answer={answer}>{tNew("teacherFailed", { reason: teacherReason })}</AnswerMessage>
        ) : null}
        {classReason ? <AnswerMessage answer={answer}>{tNew("classFailed", { reason: classReason })}</AnswerMessage> : null}
        {plainError ? <AnswerMessage answer={answer}>{plainError}</AnswerMessage> : null}

        <ClassFields
          idPrefix="class-create"
          values={{
            teacherId: "",
            subjectId: "",
            gradeId: "",
            educationSystemId: "",
            roomId: "",
            extraRoomIds: [],
            // AA4: empty until a system fills them in (or the request proposed a price).
            price: "",
            centerShareType: "FIXED",
            centerShareValue: "",
            lateThresholdMinutes: String(defaults.lateThresholdMinutes),
            acceptsNewStudents: true,
            requiresConfirmation: false,
            // Y6 (D-Y06): a new class takes single-session bookings Instantly.
            sessionBookingMode: "INSTANT",
            overCapacityEnabled: false,
            maxStudents: "",
            startDate: "",
            endDate: "",
            // Y9: what the teacher proposed; staff edit any of it.
            ...request?.values,
            // AA5: a teacher who asked for a term's dates asked for that term.
            ...(requestTerm ? { termId: requestTerm.id } : {}),
          }}
          catalog={catalog}
          systemDefaults={systemDefaults}
          preferredSubjectId={
            request ? null : mode === "new" ? newTeacherSubject || null : (teachers.find((teacher) => teacher.value === teacherId)?.defaultSubjectId ?? null)
          }
          rooms={rooms}
          roomLinks={roomLinks}
          terms={terms}
          noneLabel={noneLabel}
          fieldErrors={answer.fieldErrors}
          teacherSection={teacherSection}
          onPlacementChange={setPlacement}
          roomsFree={roomsFree}
          onUseRoomTime={(index, startTime) =>
            setRows(rows.map((row, at) => (at === index ? { ...row, startTime, endTime: movedEnd(row, startTime) } : row)))
          }
          scheduleSection={
            <div className="flex flex-col gap-3">
              <WeeklyScheduleRows
                idPrefix="class-create-slot"
                defaultRows={request?.rows}
                value={rows}
                onChange={setRows}
                error={fieldError("slots")}
                busyByDay={busy.byDay}
              />
              <SlotConflictNotice
                idPrefix="class-create"
                conflicts={slotConflicts.conflicts}
                confirmed={slotConflicts.confirmed}
                onConfirmedChange={slotConflicts.setConfirmed}
              />
            </div>
          }
        />
      </div>
    </DialogShell>
  );
}
