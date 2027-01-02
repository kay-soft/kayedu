"use client";

import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  deleteClassAction,
  setClassActiveAction,
  updateClassAction,
} from "@/app/[locale]/(center)/classes/actions";
import type { TermOption } from "@/components/center/class-period-fields";
import { JoiningNotAllowed, JoiningReportNotice, useJoiningConfirmation, useJoiningWords } from "@/components/center/joining-change";
import { SessionSyncNotice, useSessionSyncWords } from "@/components/center/session-sync-notice";
import {
  ClassFields,
  type ClassFieldsValues,
  type ClassPlacementInputs,
} from "@/components/center/class-fields";
import type { RoomOption } from "@/components/center/room-set-picker";
import { useRoomsFree } from "@/components/center/use-rooms-free";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { TeacherPicker, type TeacherOption } from "@/components/center/teacher-picker";
import { ActionBarButton } from "@/components/shared/action-bar";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { Button } from "@/components/ui/button";
import type { SystemDefaults } from "@/lib/catalog";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { effectiveRoomIds, type RoomLinkPair } from "@/lib/rooms";
import type { WeeklySlotRow } from "@/lib/scheduling";
import { IDLE_CLASS_STATE } from "@/lib/validation/classes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useDraftState } from "@/lib/client/form-draft";

/** The delete blockers, in the order the refusal lists them (R4). */
const BLOCKER_KEYS = [
  "assessments",
  "started",
  "attendees",
  "payments",
  "settlements",
  "ratings",
  "rescheduled",
  "enrollments",
  "reservations",
  "bookings",
] as const;

/** Errors the conflict notice, or the joining confirmation (BUG2), already explains — never shown twice. */
const EXPLAINED_ERRORS = new Set(["scheduleConflict", "conflictsNeedConfirmation", "joiningNeedsConfirmation", "joiningNotAllowed"]);

type EditClassProps = {
  classGroupId: string;
  values: ClassFieldsValues;
  teachers: TeacherOption[];
  /** The centre's offered systems → grades → subjects (U3). */
  catalog: CatalogPickerData;
  systemDefaults: Record<string, SystemDefaults>;
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  terms: TermOption[];
  noneLabel: string;
  canDelete: boolean;
  active: boolean;
  /** BUG2 — the class's weekly times: the rooms busy at them are red. */
  slots: WeeklySlotRow[];
};

/**
 * "Edit class" on the class page (R6, docs/04 §11.15) — the class's own
 * fields in the shared `DialogShell` with the same sectioned `ClassFields` as
 * the New class dialog (no schedule card: an existing class's weekly slots
 * keep their own editor on its page, each one resyncing the period). The
 * teacher is the shared searchable picker.
 *
 * Changing the teacher, the room set or the period resyncs the class's
 * upcoming sessions on save (R4): the clashes across the whole period show in
 * `SlotConflictNotice` as you edit, saving needs one confirmation under WARN,
 * and the notice after a save says what happened to the sessions — including
 * any kept because they already carry records or custom changes.
 *
 * Changing how students join answers the requests waiting under the old way
 * (BUG2, `components/center/joining-change.tsx`), after one confirmation.
 *
 * Delete is allowed only for a class that never ran; otherwise the refusal
 * names what stops it and offers Deactivate instead.
 */
export function EditClassDialog(props: EditClassProps) {
  const t = useTranslations("Classes");
  return (
    <DialogLauncher
      draft="edit-class"
      button={(openDialog) => (
        <ActionBarButton onClick={openDialog}>
          <Pencil className="size-4" aria-hidden />
          {t("edit")}
        </ActionBarButton>
      )}
      render={(dialog) => <EditClassDialogContent {...dialog} {...props} />}
    />
  );
}

function EditClassDialogContent({
  open,
  onOpenChange,
  classGroupId,
  values,
  teachers,
  catalog,
  systemDefaults,
  rooms,
  roomLinks,
  terms,
  noneLabel,
  canDelete,
  active,
  slots,
}: EditClassProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("Classes");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Classes.errors");
  const tBlockers = useTranslations("Classes.deleteBlockers");
  const locale = useLocale();

  const [state, formAction, pending] = useGuardedActionState(updateClassAction, IDLE_CLASS_STATE);
  const syncWords = useSessionSyncWords();
  const joiningWords = useJoiningWords();
  useActionFeedback(state, {
    success: (_status, answer) => [syncWords(answer.sessions) ?? tCommon("saved"), joiningWords(answer.joined)].filter(Boolean).join(" "),
  });
  // BUG2 (note 3): a joining option that answers waiting requests is asked about once, with their number.
  const joining = useJoiningConfirmation(state, formAction, pending);
  const [deleteState, deleteFormAction] = useGuardedActionState(deleteClassAction, IDLE_CLASS_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(deleteState, { redirected: () => tToast("classDeleted") });
  const [deactivateState, deactivateFormAction] = useGuardedActionState(
    setClassActiveAction,
    IDLE_CLASS_STATE,
  );
  useActionFeedback(deactivateState, {
    success: (_status, answer) => syncWords(answer.sessions) ?? tCommon("saved"),
    error: (key) => tErrors(key),
  });
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Only once the teacher, room set or period actually changes is there
  // anything new to check — the stored class was checked when it was saved.
  const [teacherId, setTeacherId] = useDraftState("teacherId", values.teacherId);
  const [placement, setPlacement] = useDraftState<ClassPlacementInputs | null>("placement", null);
  const changed = placement !== null || teacherId !== values.teacherId;
  const current: ClassPlacementInputs = placement ?? {
    roomId: values.roomId || null,
    extraRoomIds: values.extraRoomIds,
    startDate: values.startDate,
    endDate: values.endDate,
  };
  // BUG2 (note 4): the last answer, while the teacher, rooms and period are still what it was given for.
  const { answer, question } = useSlotAnswer(state, { teacherId, ...current });
  // BUG2 (note 2): the class's own sessions never count.
  const roomsFree = useRoomsFree(
    slots.length > 0 && current.startDate !== "" && current.startDate <= current.endDate
      ? {
          rooms: effectiveRoomIds(current.roomId, current.extraRoomIds),
          request: { kind: "class", slots, startDate: current.startDate, endDate: current.endDate },
          classGroupId,
        }
      : null,
  );
  const slotConflicts = useSlotConflicts(
    changed && teacherId
      ? {
          kind: "class",
          locale,
          classGroupId,
          teacherId,
          roomId: current.roomId,
          extraRoomIds: current.extraRoomIds,
          // A half-picked period previews against the stored dates.
          startDate: current.startDate || undefined,
          endDate: current.endDate || undefined,
        }
      : null,
    answer.error ? answer : undefined,
  );

  const fieldError = (name: string) =>
    answer.fieldErrors?.[name] ? tErrors(answer.fieldErrors[name]) : undefined;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={t("editTitle")}
      description={t("editDescription")}
      formProps={{ ...joining.formProps, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={tCommon("save")}
      submitPending={pending}
      submitDisabled={slotConflicts.blocked}
      footerExtra={
        canDelete ? (
          confirmingDelete ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-xs text-text-secondary">{t("deleteConfirm")}</span>
              <Button
                type="submit"
                variant="destructive"
                formAction={deleteFormAction}
                formNoValidate
                data-own-action
                className="h-11 w-full px-4 sm:w-auto"
              >
                {tCommon("deleteYes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full px-4 sm:w-auto"
                onClick={() => setConfirmingDelete(false)}
              >
                {tCommon("cancel")}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="destructive"
              className="h-11 w-full gap-2 px-4 sm:w-auto"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 className="size-4" aria-hidden />
              {tCommon("delete")}
            </Button>
          )
        ) : undefined
      }
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={classGroupId} />
      <SlotQuestionField question={question} />

      <div className="flex flex-col gap-3">
        {answer.error && !EXPLAINED_ERRORS.has(answer.error) ? (
          <AnswerMessage answer={answer}>{tErrors(answer.error)}</AnswerMessage>
        ) : null}
        <JoiningNotAllowed state={state} />
        {deleteState.error === "classInUse" && deleteState.blockers ? (
          <div
            className="flex flex-col gap-3 rounded-lg border border-danger/30 bg-danger-bg p-3 text-sm text-danger-fg"
            role="alert"
          >
            <p className="font-medium">{tBlockers("title")}</p>
            <ul className="flex flex-col gap-1 ps-5">
              {BLOCKER_KEYS.filter((key) => (deleteState.blockers?.[key] ?? 0) > 0).map((key) => (
                <li key={key} className="list-disc">
                  {tBlockers(key, { count: deleteState.blockers?.[key] ?? 0 })}
                </li>
              ))}
            </ul>
            {active ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <span className="text-text-secondary">{tBlockers("deactivateHint")}</span>
                <Button
                  type="submit"
                  variant="outline"
                  formAction={deactivateFormAction}
                  formNoValidate
                  data-own-action
                  className="h-11 w-full px-4 sm:ms-auto sm:w-auto"
                >
                  {tCommon("deactivate")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : deleteState.error ? (
          <AnswerMessage answer={deleteState}>{tErrors(deleteState.error)}</AnswerMessage>
        ) : null}
        {deactivateState.status === "saved" ? (
          <SessionSyncNotice sessions={deactivateState.sessions} />
        ) : null}
        {state.status === "saved" ? <SessionSyncNotice sessions={state.sessions} /> : null}
        <JoiningReportNotice report={state.joined} />

        <ClassFields
          idPrefix={`class-${classGroupId}`}
          values={values}
          catalog={catalog}
          systemDefaults={systemDefaults}
          rooms={rooms}
          roomLinks={roomLinks}
          terms={terms}
          noneLabel={noneLabel}
          fieldErrors={answer.fieldErrors}
          onPlacementChange={setPlacement}
          roomsFree={roomsFree}
          // The clash the edit would cause sits with the fields it concerns.
          placementNotice={
            <SlotConflictNotice
              idPrefix={`class-${classGroupId}`}
              conflicts={slotConflicts.conflicts}
              confirmed={slotConflicts.confirmed}
              onConfirmedChange={slotConflicts.setConfirmed}
            />
          }
          teacherSection={
            <Field
              id={`class-${classGroupId}-teacherId`}
              label={t("fields.teacher")}
              error={fieldError("teacherId")}
            >
              <TeacherPicker
                id={`class-${classGroupId}-teacherId`}
                teachers={teachers}
                value={teacherId}
                onValueChange={setTeacherId}
                required
                invalid={Boolean(answer.fieldErrors?.teacherId)}
              />
            </Field>
          }
        />
        {joining.dialog}
      </div>
    </DialogShell>
  );
}
