"use client";

import { startTransition, useEffect, useRef, useState, type FormEvent } from "react";
import { Banknote, CalendarClock, SlidersHorizontal, UserRound, Zap } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { createQuickSessionAction } from "@/app/[locale]/(center)/sessions/actions";
import type { NewSessionProps } from "@/app/[locale]/(center)/sessions/new-session-dialog";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { RoomSetPicker } from "@/components/center/room-set-picker";
import { SlotConflictNotice, useSlotConflicts } from "@/components/center/slot-conflict-notice";
import { TeacherPicker } from "@/components/center/teacher-picker";
import { useRoomsFree } from "@/components/center/use-rooms-free";
import { useSystemDefaults } from "@/components/center/use-system-defaults";
import { PriceAndCutFields } from "@/components/shared/cut-field";
import { DialogLauncher, DialogSections, DialogShell, FormSection } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { TimePicker } from "@/components/ui/time-picker";
import { useDraftState } from "@/lib/client/form-draft";
import { formatTime } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres } from "@/lib/money";
import { timeOf } from "@/lib/room-times";
import { effectiveRoomIds } from "@/lib/rooms";
import { ROUTES } from "@/lib/routes";
import { isValidTime, parseTimeToMinutes, zonedClock } from "@/lib/scheduling";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { DEFAULT_QUICK_SESSION_LENGTH, QUICK_SESSION_LENGTHS } from "@/lib/validation/fast-attendance";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";

export type QuickSessionProps = Pick<
  NewSessionProps,
  "teachers" | "catalog" | "systemDefaults" | "rooms" | "roomLinks" | "noneLabel"
> & {
  /** `teacher.manage`: the teacher may be new, with a name only. */
  canAddTeacher: boolean;
  /** The branch's own: "now" is its clock, never the device's. */
  timeZone: string;
};

type TeacherMode = "existing" | "new";

/** Errors the conflict notice already explains — never shown twice. */
const CONFLICT_ERRORS = new Set(["conflict", "conflictsNeedConfirmation"]);
const DAY_MINUTES = 24 * 60;

/** Now by the branch's clock, to the five minutes before, so the session has started. */
function startNow(timeZone: string): { dayKey: string; time: string } {
  const { dayKey, minutes } = zonedClock(new Date(), timeZone);
  return { dayKey, time: timeOf(minutes - (minutes % 5)) };
}

/**
 * **Quick session (ADD8, D-ADD8-8)** — a teacher is at the door and has no
 * session: who, where, how long and how much, and the names can be typed. The day
 * is today and is not asked. The teacher may be new, with a name only. The rest
 * has a value already, or can wait.
 *
 * It is New session's one-time session with fewer questions: the same clash,
 * opening-hours and room warnings, the same price and cut, saved by the same
 * writer. Once saved, Fast attendance opens on it.
 */
export function QuickSessionButton(props: QuickSessionProps) {
  const t = useTranslations("FastAttendance.quick");
  return (
    <DialogLauncher
      draft="quick-session"
      button={(openDialog) => (
        <Button className="h-11 px-4" onClick={openDialog}>
          <Zap className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <QuickSessionDialog {...dialog} {...props} />}
    />
  );
}

function QuickSessionDialog({
  open,
  onOpenChange,
  teachers,
  catalog,
  systemDefaults,
  rooms,
  roomLinks,
  noneLabel,
  canAddTeacher,
  timeZone,
}: QuickSessionProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("FastAttendance.quick");
  const tNew = useTranslations("Sessions.newSession");
  const tClasses = useTranslations("Classes");
  const tCut = useTranslations("Cut");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const router = useRouter();
  const [state, formAction, pending] = useGuardedActionState(createQuickSessionAction, IDLE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("sessionAdded") });

  // Read once, when the dialog opens.
  const [now] = useState(() => startNow(timeZone));
  const [teacherMode, setTeacherMode] = useDraftState<TeacherMode>(
    "teacherMode",
    teachers.length === 0 && canAddTeacher ? "new" : "existing",
  );
  const [teacherId, setTeacherId] = useDraftState("teacherId", "");
  const [start, setStart] = useDraftState("start", now.time);
  const [length, setLength] = useDraftState("length", String(DEFAULT_QUICK_SESSION_LENGTH));
  const [roomSet, setRoomSet] = useDraftState<{ roomId: string | null; extraRoomIds: string[] }>("roomSet", {
    roomId: null,
    extraRoomIds: [],
  });
  const [confirmZeroPrice, setConfirmZeroPrice] = useDraftState("confirmZeroPrice", false);
  // A branch with one system has nothing to choose, and its price and cut come with it.
  const onlySystem = catalog.systems.length === 1 ? catalog.systems[0].value : "";
  const money = useSystemDefaults("quick-session", systemDefaults, {
    educationSystemId: onlySystem,
    price: "",
    shareType: "FIXED",
    shareValue: "",
  });

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== "created" || !state.newSessionId) return;
    if (opened.current === state.newSessionId) return;
    opened.current = state.newSessionId;
    onOpenChange(false);
    router.push(`${ROUTES.centerFastAttendance}?session=${encodeURIComponent(state.newSessionId)}`);
  }, [state.status, state.newSessionId, onOpenChange, router]);

  const { answer, question } = useSlotAnswer(state, { teacherMode, teacherId, start, length, roomSet });
  const endMinutes = isValidTime(start) ? parseTimeToMinutes(start) + Number(length) : null;
  const end = endMinutes !== null && endMinutes < DAY_MINUTES ? timeOf(endMinutes) : null;
  const roomsFree = useRoomsFree(
    end
      ? {
          rooms: effectiveRoomIds(roomSet.roomId, roomSet.extraRoomIds),
          request: { kind: "session", date: now.dayKey, startTime: start, endTime: end },
        }
      : null,
  );
  // A new teacher has no other session, so only the rooms can clash: they are red
  // in the list above, and the save asks as always.
  const conflicts = useSlotConflicts(
    end && roomSet.roomId && teacherMode === "existing" && teacherId !== ""
      ? {
          kind: "newSession",
          locale,
          classGroupId: null,
          teacherId,
          roomId: roomSet.roomId,
          extraRoomIds: roomSet.extraRoomIds,
          date: now.dayKey,
          startTime: start,
          endTime: end,
        }
      : null,
    answer.error ? answer : undefined,
  );

  const fieldError = (name: string) => answer.fieldErrors?.[name];
  const error = (name: string) => {
    const key = fieldError(name);
    return key ? tErrors(key) : undefined;
  };
  const zeroPrice = parseEgpToPiastres(money.price, MAX_PRICE_PIASTRES) === 0;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("submit")}
      submitPending={pending}
      submitDisabled={conflicts.blocked}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="teacherMode" value={teacherMode} />
      <SlotQuestionField question={question} />
      <div className="flex flex-col gap-3">
        {answer.error && !CONFLICT_ERRORS.has(answer.error) ? <AnswerMessage answer={answer}>{tErrors(answer.error)}</AnswerMessage> : null}
        <DialogSections>
          <FormSection title={tClasses("fields.teacher")} icon={<UserRound />} wide>
            {canAddTeacher ? (
              <div role="group" aria-label={tClasses("fields.teacher")} className={SEGMENTED_GROUP}>
                {(["existing", "new"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={teacherMode === mode}
                    onClick={() => setTeacherMode(mode)}
                    className={segmentClass(teacherMode === mode)}
                  >
                    {t(`teacher.${mode}`)}
                  </button>
                ))}
              </div>
            ) : null}
            {teacherMode === "existing" ? (
              <Field id="quick-session-teacher" label={tClasses("fields.teacher")} error={error("teacherId")}>
                <TeacherPicker
                  id="quick-session-teacher"
                  teachers={teachers}
                  value={teacherId}
                  onValueChange={setTeacherId}
                  required
                  invalid={Boolean(fieldError("teacherId"))}
                />
              </Field>
            ) : (
              <NamePairFields idPrefix="quick-session" error={fieldError} translateOther={tErrors} hint={t("teacher.newHint")} />
            )}
          </FormSection>

          <FormSection title={tNew("sections.whenWhere")} icon={<CalendarClock />} wide>
            <FieldGrid>
              <Field id="quick-session-start" label={tNew("startTime")} error={error("startTime")}>
                <TimePicker
                  id="quick-session-start"
                  name="startTime"
                  value={start}
                  onValueChange={setStart}
                  required
                  aria-invalid={fieldError("startTime") ? true : undefined}
                />
              </Field>
              <Field
                id="quick-session-length"
                label={t("length")}
                hint={end ? t("ends", { time: formatTime(end, locale) }) : undefined}
                error={error("lengthMinutes")}
              >
                <Select id="quick-session-length" name="lengthMinutes" value={length} onValueChange={setLength}>
                  {QUICK_SESSION_LENGTHS.map((minutes) => (
                    <option key={minutes} value={String(minutes)}>
                      {t("minutes", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
            <RoomSetPicker
              idPrefix="quick-session"
              rooms={rooms}
              links={roomLinks}
              defaultRoomId=""
              defaultExtraIds={[]}
              required
              noneLabel={noneLabel}
              roomError={error("roomId")}
              extraError={error("extraRoomIds")}
              onChange={setRoomSet}
              free={roomsFree}
              onUseTime={(_row, time) => setStart(time)}
            />
          </FormSection>

          <FormSection title={tNew("sections.money")} icon={<Banknote />} wide>
            <PriceAndCutFields
              priceValue={money.price}
              price={
                <Field id="quick-session-price" label={tCut("price")} error={error("price")}>
                  <MoneyInput
                    id="quick-session-price"
                    name="price"
                    value={money.price}
                    onChange={(event) => money.typePrice(event.target.value)}
                    aria-invalid={fieldError("price") ? true : undefined}
                  />
                </Field>
              }
              cut={{
                idPrefix: "quick-session",
                type: money.shareType,
                onTypeChange: money.chooseShareType,
                value: money.shareValue,
                onValueChange: money.typeShareValue,
                error: error("shareValue"),
              }}
            />
            {zeroPrice ? (
              <label
                htmlFor="quick-session-confirm-zero-price"
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-warning bg-warning-bg px-3 py-2 text-sm text-text-primary"
              >
                <Checkbox
                  id="quick-session-confirm-zero-price"
                  name="confirmZeroPrice"
                  checked={confirmZeroPrice}
                  onCheckedChange={(checked) => setConfirmZeroPrice(checked === true)}
                />
                <span className="flex flex-col">
                  <span className="font-medium">{tNew("zeroPriceConfirm")}</span>
                  <span className="text-xs text-text-secondary">{tNew("zeroPriceHint")}</span>
                </span>
              </label>
            ) : null}
          </FormSection>

          <FormSection title={t("more")} description={t("moreHint")} icon={<SlidersHorizontal />} wide>
            <FieldGrid cols={3}>
              <Field id="quick-session-title" label={tNew("titleField")} error={error("title")} className="col-span-full">
                <Input id="quick-session-title" name="title" maxLength={80} defaultValue={t("titleDefault")} required />
              </Field>
              <CatalogPickerFields
                idPrefix="quick-session"
                data={catalog}
                defaultValues={{ educationSystemId: onlySystem }}
                preferredSubjectId={
                  teacherMode === "existing" ? (teachers.find((teacher) => teacher.value === teacherId)?.defaultSubjectId ?? null) : null
                }
                noneLabel={noneLabel}
                systemOptional
                errors={{
                  educationSystemId: error("educationSystemId"),
                  gradeId: error("gradeId"),
                  subjectId: error("subjectId"),
                }}
                onSystemChange={money.chooseSystem}
              />
            </FieldGrid>
          </FormSection>
        </DialogSections>

        {/* Next to the teacher, time and room it concerns. */}
        {conflicts.holiday ? <FormMessage tone="info">{tNew("holidayNotice")}</FormMessage> : null}
        <SlotConflictNotice
          idPrefix="quick-session"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}
