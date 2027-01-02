"use client";

import { useState } from "react";
import { CalendarClock, Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  createScheduleAction,
  removeScheduleAction,
  updateScheduleAction,
} from "@/app/[locale]/(center)/classes/actions";
import { TimeRangeFields } from "@/components/center/time-range-fields";
import { useBusyTimes } from "@/components/center/use-busy-times";
import { SessionSyncNotice, useSessionSyncWords } from "@/components/center/session-sync-notice";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { isValidTimeRange, type BusyInterval } from "@/lib/scheduling";
import { IDLE_CLASS_STATE, type ClassActionState } from "@/lib/validation/classes";
import { EmptyState } from "@/components/shared/empty-state";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type ScheduleSlotRow = {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
};

const DAY_VALUES = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * One slot's controls (Y4, docs/04 §15). The columns come from the **card's**
 * width (a container query on the row), not the screen's: the weekly-schedule
 * card is two thirds of the page, and a day select, two time pickers and a Save
 * button in one line need ~32rem — at 1024px (1280px at 125% zoom) the card is
 * narrower than that, and the row had been cut off at its end edge. Below 36rem
 * the day and the times take a row each, Save under them.
 */
const SLOT_ROW_CLASS =
  "grid gap-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] @xl:items-start";

/** Errors the conflict notice already explains — never shown twice. */
const CONFLICT_ERRORS = new Set(["scheduleConflict", "conflictsNeedConfirmation"]);

/**
 * A slot being edited, and the live conflict state for it (R3) — since R4,
 * every session the slot would create across the class's whole period. BUG2:
 * `answer` is the last save's, while the day and times are still what it was for.
 */
function useSlotDraft(
  classGroupId: string,
  initial: { dayOfWeek: string; startTime: string; endTime: string },
  state: ClassActionState,
  scheduleId?: string,
) {
  const locale = useLocale();
  const [draft, setDraft] = useState(initial);
  const { answer, question } = useSlotAnswer(state, draft);
  const edited =
    draft.dayOfWeek !== initial.dayOfWeek ||
    draft.startTime !== initial.startTime ||
    draft.endTime !== initial.endTime;
  const checkable = edited && isValidTimeRange(draft.startTime, draft.endTime);
  const conflicts = useSlotConflicts(
    checkable
      ? {
          kind: "schedule",
          locale,
          classGroupId,
          ...(scheduleId ? { scheduleId } : {}),
          dayOfWeek: Number(draft.dayOfWeek),
          startTime: draft.startTime,
          endTime: draft.endTime,
        }
      : null,
    answer.error ? answer : undefined,
  );
  return { draft, setDraft, conflicts, answer, question };
}

/**
 * The Schedule Builder (docs/04-design-system.md §9): one row per weekly
 * slot, day/start/end editable in place, and `SlotConflictNotice` directly
 * beneath a row that double-books the teacher or any room of this class's
 * room set (R3) — never a modal or toast. The clash is previewed live as the
 * slot is edited; under WARN saving needs "I understand, create anyway",
 * under DENY it is refused. `+ Add time slot` appends a new row below the
 * last.
 *
 * R4: every add, move or removal resyncs the class's upcoming sessions for
 * its whole period, so the conflict list covers the whole range, and the
 * notice after a save says what happened to the sessions.
 *
 * The reference mockup shows a per-slot room picker; this build keeps the
 * room set per class (`ClassGroup.roomId` + extra rooms,
 * docs/01-data-model.md §2) rather than adding a room to `ClassSchedule` —
 * the class's rooms are shown in the header panel above instead (docs/04 §9,
 * revised).
 */
export function ScheduleBuilder({
  classGroupId,
  slots,
  busyContext,
}: {
  classGroupId: string;
  slots: ScheduleSlotRow[];
  /**
   * Y5 — what the rows' pickers check against: the class's room set, teacher
   * and period (its own sessions excluded). Omitted = nothing is marked.
   */
  busyContext?: { roomIds: string[]; teacherId: string; startDate: string; endDate: string };
}) {
  const t = useTranslations("Classes.schedule");
  const busy = useBusyTimes(
    busyContext && busyContext.startDate <= busyContext.endDate
      ? { kind: "weekly", ...busyContext, excludeClassGroupId: classGroupId }
      : null,
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs font-medium text-text-muted">
        <span>{t("slotsHeading")}</span>
        <span>{t("slotCount", { count: slots.length })}</span>
      </div>

      {slots.length === 0 ? (
        <EmptyState compact icon={<CalendarClock />} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {slots.map((slot) => (
            <ScheduleRow key={slot.id} classGroupId={classGroupId} slot={slot} busyByDay={busy.byDay} />
          ))}
        </ul>
      )}

      <AddSlotForm classGroupId={classGroupId} busyByDay={busy.byDay} />
    </div>
  );
}

function ScheduleRow({
  classGroupId,
  slot,
  busyByDay,
}: {
  classGroupId: string;
  slot: ScheduleSlotRow;
  busyByDay: BusyInterval[][];
}) {
  const t = useTranslations("Classes.schedule");
  const tDays = useTranslations("Classes");
  const tErrors = useTranslations("Classes.errors");
  const locale = useLocale();

  const [submitted, updateAction] = useGuardedActionState(updateScheduleAction, IDLE_CLASS_STATE);
  const syncWords = useSessionSyncWords();
  const tToast = useTranslations("Toasts");
  useActionFeedback(submitted, { success: (_status, answer) => syncWords(answer.sessions) ?? tToast("saved") });
  const [removeState, removeAction] = useGuardedActionState(
    removeScheduleAction,
    IDLE_CLASS_STATE,
  );
  useActionFeedback(removeState, { success: (_status, answer) => syncWords(answer.sessions) ?? tToast("deleted") });
  const { draft, setDraft, conflicts, answer: state, question } = useSlotDraft(
    classGroupId,
    {
      dayOfWeek: String(slot.dayOfWeek),
      startTime: slot.startTime,
      endTime: slot.endTime,
    },
    submitted,
    slot.id,
  );

  return (
    <li className="@container rounded-xl border border-border p-3">
      <form action={updateAction} className="flex flex-col gap-3">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="id" value={slot.id} />
        <input type="hidden" name="classGroupId" value={classGroupId} />
        <SlotQuestionField question={question} />

        <div className={SLOT_ROW_CLASS}>
          <div className="flex min-w-0 flex-col gap-2">
            <label className="text-xs font-medium text-text-secondary">
              {t("day")}
            </label>
            <Select
              name="dayOfWeek"
              value={draft.dayOfWeek}
              onValueChange={(dayOfWeek) => setDraft({ ...draft, dayOfWeek })}
            >
              {DAY_VALUES.map((day) => (
                <option key={day} value={day}>
                  {tDays.raw("dayNames")[day] as string}
                </option>
              ))}
            </Select>
          </div>

          <TimeRangeFields
            idPrefix={`slot-${slot.id}`}
            startLabel={t("start")}
            endLabel={t("end")}
            start={draft.startTime}
            end={draft.endTime}
            onChange={({ start, end }) => setDraft({ ...draft, startTime: start, endTime: end })}
            busy={busyByDay[Number(draft.dayOfWeek)]}
            required
            className="min-w-0"
          />

          <div className="flex gap-2 @xl:self-end">
            <SubmitButton variant="outline" disabled={conflicts.blocked}>
              {t("save")}
            </SubmitButton>
          </div>
        </div>

        <SlotConflictNotice
          idPrefix={`slot-${slot.id}`}
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </form>

      <div className="mt-2 flex items-center justify-between">
        <span className="text-xs text-text-muted">
          {t("summary", { day: tDays.raw("dayNames")[slot.dayOfWeek] as string })}
        </span>
        <form action={removeAction}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={slot.id} />
          <Button
            type="submit"
            variant="ghost"
            className="size-11 p-0 text-text-muted hover:text-danger-fg"
            aria-label={t("remove")}
          >
            <X className="size-4" />
          </Button>
        </form>
      </div>

      {state.error && !CONFLICT_ERRORS.has(state.error) ? (
        <div className="mt-2">
          <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>
        </div>
      ) : null}
      {state.fieldErrors ? (
        <div className="mt-2">
          <AnswerMessage answer={state}>{tErrors(Object.values(state.fieldErrors)[0])}</AnswerMessage>
        </div>
      ) : null}
      {removeState.error ? (
        <div className="mt-2">
          <AnswerMessage answer={removeState}>{tErrors(removeState.error)}</AnswerMessage>
        </div>
      ) : null}
      {state.status === "saved" && state.conflicts && state.conflicts.length > 0 ? (
        <div className="mt-2">
          <FormMessage tone="warning">
            {t("savedWithConflict", { count: state.conflicts.length })}
          </FormMessage>
        </div>
      ) : null}
      {state.status === "saved" && state.sessions ? (
        <div className="mt-2">
          <SessionSyncNotice sessions={state.sessions} />
        </div>
      ) : null}
    </li>
  );
}

function AddSlotForm({ classGroupId, busyByDay }: { classGroupId: string; busyByDay: BusyInterval[][] }) {
  const t = useTranslations("Classes.schedule");
  const tDays = useTranslations("Classes");
  const tErrors = useTranslations("Classes.errors");
  const locale = useLocale();
  const [submitted, formAction] = useGuardedActionState(createScheduleAction, IDLE_CLASS_STATE);
  const syncWords = useSessionSyncWords();
  const tToast = useTranslations("Toasts");
  useActionFeedback(submitted, { success: (_status, answer) => syncWords(answer.sessions) ?? tToast("added") });
  const [open, setOpen] = useState(false);
  const { draft, setDraft, conflicts, answer: state, question } = useSlotDraft(
    classGroupId,
    { dayOfWeek: "0", startTime: "", endTime: "" },
    submitted,
  );

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        className="h-11 w-full justify-start text-brand hover:text-brand"
        onClick={() => setOpen(true)}
      >
        <Plus className="size-4" />
        {t("addSlot")}
      </Button>
    );
  }

  return (
    <div className="@container rounded-xl border border-dashed border-border p-3">
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="classGroupId" value={classGroupId} />
        <SlotQuestionField question={question} />

        <div className={SLOT_ROW_CLASS}>
          <div className="flex min-w-0 flex-col gap-2">
            <label className="text-xs font-medium text-text-secondary">
              {t("day")}
            </label>
            <Select
              name="dayOfWeek"
              value={draft.dayOfWeek}
              onValueChange={(dayOfWeek) => setDraft({ ...draft, dayOfWeek })}
            >
              {DAY_VALUES.map((day) => (
                <option key={day} value={day}>
                  {tDays.raw("dayNames")[day] as string}
                </option>
              ))}
            </Select>
          </div>

          <TimeRangeFields
            idPrefix={`slot-new-${classGroupId}`}
            startLabel={t("start")}
            endLabel={t("end")}
            start={draft.startTime}
            end={draft.endTime}
            onChange={({ start, end }) => setDraft({ ...draft, startTime: start, endTime: end })}
            busy={busyByDay[Number(draft.dayOfWeek)]}
            required
            className="min-w-0"
          />

          <div className="flex gap-2 @xl:self-end">
            <SubmitButton disabled={conflicts.blocked}>{t("addSlot")}</SubmitButton>
            <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>

        <SlotConflictNotice
          idPrefix={`slot-new-${classGroupId}`}
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </form>

      {state.error && !CONFLICT_ERRORS.has(state.error) ? (
        <div className="mt-2">
          <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage>
        </div>
      ) : null}
      {state.fieldErrors ? (
        <div className="mt-2">
          <AnswerMessage answer={state}>{tErrors(Object.values(state.fieldErrors)[0])}</AnswerMessage>
        </div>
      ) : null}
      {state.status === "created" && state.conflicts && state.conflicts.length > 0 ? (
        <div className="mt-2">
          <FormMessage tone="warning">
            {t("savedWithConflict", { count: state.conflicts.length })}
          </FormMessage>
        </div>
      ) : null}
      {state.status === "created" && state.sessions ? (
        <div className="mt-2">
          <SessionSyncNotice sessions={state.sessions} />
        </div>
      ) : null}
    </div>
  );
}
