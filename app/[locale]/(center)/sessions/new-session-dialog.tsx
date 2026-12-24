"use client";

import { startTransition, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpenCheck, CalendarClock, CalendarPlus, Banknote, Layers } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ShareType } from "@prisma/client";

import { useSystemDefaults } from "@/components/center/use-system-defaults";
import type { SystemDefaults } from "@/lib/catalog";

import { createSessionAction } from "@/app/[locale]/(center)/sessions/actions";
import { approveSessionRequestAction } from "@/app/[locale]/(center)/approvals/request-actions";
import { CatalogPickerFields } from "@/components/center/catalog-picker-fields";
import { RoomSetPicker, type RoomOption } from "@/components/center/room-set-picker";
import {
  SlotConflictNotice,
  useSlotConflicts,
} from "@/components/center/slot-conflict-notice";
import { TeacherPicker, type TeacherOption } from "@/components/center/teacher-picker";
import { TimeRangeFields } from "@/components/center/time-range-fields";
import { useBusyTimes } from "@/components/center/use-busy-times";
import { useOfferToast } from "@/components/center/use-offer-toast";
import {
  DialogLauncher,
  DialogSections,
  DialogShell,
  FormSection,
} from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { formatMoney } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { Checkbox } from "@/components/ui/checkbox";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres, splitShare } from "@/lib/money";
import { ROUTES } from "@/lib/routes";
import { effectiveRoomIds, type RoomLinkPair } from "@/lib/rooms";
import { isValidTimeRange } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
import { useDraftState } from "@/lib/client/form-draft";

/** An active class, with what the "For a class" mode defaults from. */
export type NewSessionClassOption = {
  id: string;
  label: string;
  teacherId: string;
  roomId: string;
  extraRoomIds: string[];
  slots: { dayOfWeek: number; startTime: string; endTime: string }[];
};

type Mode = "class" | "oneOff";

/**
 * Y9 (D-Y09) — the dialog opened by **Approve** on a teacher's session
 * request: its kind (an extra session on the requester's class, or one-time)
 * and its class are the request's; the teacher is the requester (shown, never
 * posted); everything else — date, times, rooms, and a one-time session's
 * title, catalog pick, price and cut — is prefilled and editable. Saving
 * approves the request in the same transaction as the session — or, when staff
 * changed something (AA14, U4), sends it back to the teacher to confirm.
 */
export type SessionRequestPrefill = {
  id: string;
  mode: Mode;
  teacher: { userId: string; name: string; member: boolean };
  classGroupId: string | null;
  classLabel: string | null;
  date: string;
  startTime: string;
  endTime: string;
  /** The teacher's preferred room, else (an extra session) the class's primary room. */
  roomId: string | null;
  extraRoomIds: string[];
  title: string;
  subjectId: string;
  gradeId: string;
  /** AA4 — "" on a request from before. */
  educationSystemId: string;
  /** EGP as typed — the teacher's proposal, "" when none. */
  price: string;
  /** Y16 (D-Y16) — the teacher marked it a revision; staff may still change it. */
  revision: boolean;
};

/** Errors the conflict notice already explains — never shown twice. */
const CONFLICT_ERRORS = new Set(["conflict", "conflictsNeedConfirmation"]);

/** The class's slot on that weekday, else its first slot — the time default. */
function slotFor(option: NewSessionClassOption | undefined, isoDate: string) {
  if (!option || option.slots.length === 0) return null;
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
    ? new Date(`${isoDate}T12:00:00.000Z`).getUTCDay()
    : -1;
  return option.slots.find((slot) => slot.dayOfWeek === weekday) ?? option.slots[0];
}

type NewSessionProps = {
  classes: NewSessionClassOption[];
  teachers: TeacherOption[];
  /** The centre's offered systems → grades → subjects; a one-time session stores all three (AA4). */
  catalog: CatalogPickerData;
  /** AA4 (T20) — the branch's default price and cut per education system. */
  systemDefaults: Record<string, SystemDefaults>;
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  todayIso: string;
  /** AA5 — the earliest date staff may add a session for (7 days back, within the data window). Absent: today. */
  earliestIso?: string;
  noneLabel: string;
};

/**
 * "New session" on the Sessions tab (R5 → re-laid out in R6,
 * docs/04-design-system.md §11.14 / §11.15) — one entry point, two modes as a
 * segmented control, in the shared `DialogShell`:
 *
 * - **For a class** — an extra session on an active class, picked from a
 *   searchable list. Picking it fills the teacher (a substitute may be
 *   chosen), the room set and the time from the class's slot on that weekday;
 *   price and centre cut are the class's and are not asked for.
 * - **One-time session** — no class: a title, its education system (required,
 *   AA4), an optional grade and subject, teacher, room set, price and centre
 *   cut (both filled in from the system's defaults). Everyone attending is a
 *   drop-in.
 *
 * Date defaults to today. AA5 (D-AA5-2): staff may pick one of the last 7
 * days, with a red warning that says when the session closes; a teacher's
 * request never goes back (the server refuses it too). Conflicts preview live in `SlotConflictNotice` — right
 * under the teacher, time and room cards they concern, with the create button
 * held until a WARN list is ticked — and a holiday shows a non-blocking
 * notice. The form keeps everything typed after a refusal.
 */
export function NewSessionDialog(props: NewSessionProps) {
  const t = useTranslations("Sessions.newSession");
  return (
    <DialogLauncher
      draft="new-session"
      button={(openDialog) => (
        <Button className="h-11 px-4" onClick={openDialog}>
          <CalendarPlus className="size-4" />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <NewSessionDialogContent {...dialog} {...props} />}
    />
  );
}

export function NewSessionDialogContent({
  open,
  onOpenChange,
  classes,
  teachers,
  catalog,
  rooms,
  roomLinks,
  systemDefaults,
  todayIso,
  earliestIso,
  noneLabel,
  request,
}: NewSessionProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Y9 — approve a teacher's request with this session (see `SessionRequestPrefill`). */
  request?: SessionRequestPrefill;
}) {
  const t = useTranslations("Sessions.newSession");
  const tPickers = useTranslations("Pickers.class");
  const tClasses = useTranslations("Classes");
  const tCommon = useTranslations("Settings.common");
  const tSections = useTranslations("Sessions.newSession.sections");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const router = useRouter();
  const offerToast = useOfferToast(() => onOpenChange(false));
  const [state, formAction, pending] = useGuardedActionState(
    request ? offerToast(approveSessionRequestAction) : createSessionAction,
    IDLE_SESSION_STATE,
  );

  const hasClasses = classes.length > 0;
  // AA3: every choice below survives a language switch (`useDraftState`, docs/02 §8).
  const [mode, setMode] = useDraftState<Mode>("mode", request?.mode ?? (hasClasses ? "class" : "oneOff"));
  const [classGroupId, setClassGroupId] = useDraftState("classGroupId", request?.classGroupId ?? "");
  // Y9: a request's teacher is the requester. A non-member has no booking
  // here yet; the live preview then checks nothing for them (the save, which
  // adds them first, still checks the rooms and refuses with the list).
  const [teacherId, setTeacherId] = useDraftState("teacherId", request?.teacher.userId ?? "");
  // Z3 (D-Z03 item 3): a teacher *picked in the Teacher field* narrows the class
  // list to their classes; a class picked first fills the teacher in without
  // narrowing anything (as before), and clearing the teacher shows every class.
  const [teacherFilters, setTeacherFilters] = useDraftState("teacherFilters", false);
  const [date, setDate] = useDraftState("date", request?.date || todayIso);
  const [time, setTime] = useDraftState("time", { start: request?.startTime ?? "", end: request?.endTime ?? "" });
  const [roomSet, setRoomSet] = useDraftState<{ roomId: string | null; extraRoomIds: string[] }>("roomSet", {
    roomId: request?.roomId ?? null,
    extraRoomIds: request?.extraRoomIds ?? [],
  });
  // Bumped whenever a class fills the room set, so the picker remounts on it.
  const [roomKey, setRoomKey] = useState(0);
  // AA4 (T20): the price and the cut follow the chosen system until typed over;
  // a teacher's proposed price is already a typed one.
  const money = useSystemDefaults("new-session", systemDefaults, {
    educationSystemId: request?.educationSystemId ?? "",
    price: request?.price ?? "",
    shareType: "FIXED",
    shareValue: "",
  });
  const { price, shareType, shareValue } = money;
  // D-26 (b): a free one-time session is allowed, after an explicit tick.
  const [confirmZeroPrice, setConfirmZeroPrice] = useDraftState("confirmZeroPrice", false);
  // Y16 (D-Y16): a revision — its own seats, booking mode and cap (and, on a
  // class, an optional price of its own).
  const [revision, setRevision] = useDraftState("revision", request?.revision ?? false);
  const [revisionPrice, setRevisionPrice] = useDraftState(
    "revisionPrice",
    request?.revision && request.mode === "class" ? request.price : "",
  );

  // AA5: a date before today is allowed, after the red warning. The page may be
  // older than the day: a date the server calls past is a past date here too.
  const [sentDate, setSentDate] = useState("");
  const past =
    !request &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    (date < todayIso || (state.fieldErrors?.date === "pastDate" && date === sentDate));

  // Open the new session once — a re-render while the dialog closes must not
  // navigate twice.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== "created" || !state.newSessionId) return;
    if (opened.current === state.newSessionId) return;
    opened.current = state.newSessionId;
    onOpenChange(false);
    router.push(ROUTES.centerSession(state.newSessionId));
  }, [state.status, state.newSessionId, onOpenChange, router]);

  function pickTeacher(id: string) {
    setTeacherId(id);
    setTeacherFilters(id !== "");
  }

  function pickClass(id: string) {
    setClassGroupId(id);
    setTeacherFilters(false);
    const option = classes.find((row) => row.id === id);
    if (!option) return;
    setTeacherId(option.teacherId);
    setRoomSet({ roomId: option.roomId || null, extraRoomIds: option.extraRoomIds });
    setRoomKey((key) => key + 1);
    const slot = slotFor(option, date);
    if (slot) setTime({ start: slot.startTime, end: slot.endTime });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setSentDate(date);
    startTransition(() => formAction(formData));
  }

  const selectedClass = classes.find((row) => row.id === classGroupId);
  const checkable =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    isValidTimeRange(time.start, time.end) &&
    teacherId !== "" &&
    Boolean(roomSet.roomId) &&
    (mode === "oneOff" || classGroupId !== "");
  const conflicts = useSlotConflicts(
    checkable
      ? {
          kind: "newSession",
          locale,
          classGroupId: mode === "class" ? classGroupId : null,
          teacherId,
          roomId: roomSet.roomId!,
          extraRoomIds: roomSet.extraRoomIds,
          date,
          startTime: time.start,
          endTime: time.end,
        }
      : null,
    state.error ? state : undefined,
  );

  // Y5: the chosen date's bookings of the teacher and the room set — an
  // extra session is checked against its own class's sessions too (R5).
  const busyRoomIds = effectiveRoomIds(roomSet.roomId, roomSet.extraRoomIds);
  const busy = useBusyTimes(
    /^\d{4}-\d{2}-\d{2}$/.test(date) && (busyRoomIds.length > 0 || teacherId !== "")
      ? { kind: "date", date, roomIds: busyRoomIds, teacherId: teacherId || null }
      : null,
  );

  const error = (name: string) =>
    state.fieldErrors?.[name] ? tErrors(state.fieldErrors[name]) : undefined;

  // The picked class always stays listed, even when a substitute teacher is chosen after it.
  const filteredClasses =
    teacherFilters && teacherId !== ""
      ? classes.filter((option) => option.teacherId === teacherId || option.id === classGroupId)
      : classes;
  const classOptions: ComboboxOption[] = filteredClasses.map((option) => ({
    value: option.id,
    label: option.label,
  }));

  // Preview only — the same parser and split the server uses (lib/money.ts,
  // SEC-74); the server re-derives everything on submit.
  const pricePiastres = mode === "oneOff" ? parseEgpToPiastres(price, MAX_PRICE_PIASTRES) : null;
  const cutValue =
    shareType === "FIXED" ? parseEgpToPiastres(shareValue, MAX_PRICE_PIASTRES) : Number.isInteger(Number(shareValue)) && shareValue.trim() !== "" ? Number(shareValue) : null;
  const preview =
    pricePiastres !== null && cutValue !== null ? splitShare(pricePiastres, shareType, cutValue) : null;
  const zeroPrice = pricePiastres === 0;
  const revisionPricePiastres =
    mode === "class" && revision && revisionPrice.trim() !== "" ? parseEgpToPiastres(revisionPrice, MAX_PRICE_PIASTRES) : null;
  const zeroRevisionPrice = revisionPricePiastres === 0;

  // The teacher belongs with the session itself (Y4, docs/04 §15: a card of one
  // field is not a card), so it is drawn inside "Session" in both modes.
  const teacherField = request ? (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface-subtle p-3 text-sm">
      <span className="text-xs font-medium text-text-muted">{tClasses("fields.teacher")}</span>
      <span className="font-medium text-text-primary">{request.teacher.name}</span>
      <span className="text-xs text-text-secondary">
        {request.teacher.member ? tClasses("request.teacherMember") : tClasses("request.teacherNew")}
      </span>
    </div>
  ) : (
    <Field
      id="new-session-teacher"
      label={tClasses("fields.teacher")}
      hint={
        mode === "class" && selectedClass && teacherId && teacherId !== selectedClass.teacherId
          ? t("substituteHint")
          : mode === "class" && !selectedClass
            ? t("teacherFirstHint")
            : undefined
      }
      error={error("teacherId")}
    >
      <TeacherPicker
        id="new-session-teacher"
        teachers={teachers}
        value={teacherId}
        onValueChange={pickTeacher}
        // A class fills the teacher in, so only a one-time session needs one picked.
        required={mode === "oneOff"}
        invalid={Boolean(state.fieldErrors?.teacherId)}
      />
    </Field>
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={request ? t("request.title") : t("title")}
      description={request ? t("request.description") : t("description")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={request ? t("request.submit") : t("submit")}
      submitPending={pending}
      submitDisabled={conflicts.blocked}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="mode" value={mode} />
      {request ? <input type="hidden" name="requestId" value={request.id} /> : null}

      <div className="flex flex-col gap-3">
        {state.error && !CONFLICT_ERRORS.has(state.error) ? (
          <FormMessage>{tErrors(state.error)}</FormMessage>
        ) : null}

        <DialogSections>
          <FormSection title={tSections("session")} icon={<Layers />} wide>
            {request ? (
              <p className="text-sm font-medium text-text-primary">
                {request.mode === "class"
                  ? t("request.extraOn", { class: request.classLabel ?? noneLabel })
                  : t("request.oneOff")}
              </p>
            ) : (
            <div
              role="group"
              aria-label={t("modeLabel")}
              className="flex h-11 items-center gap-0.5 rounded-lg border border-border bg-surface-subtle p-0.5 sm:max-w-md"
            >
              {(["class", "oneOff"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  disabled={value === "class" && !hasClasses}
                  onClick={() => setMode(value)}
                  className={cn(
                    "flex h-full min-w-11 flex-1 items-center justify-center rounded-md px-3 text-sm font-medium",
                    "transition-ui focus-ring disabled:cursor-not-allowed disabled:opacity-50",
                    mode === value
                      ? "bg-surface text-text-primary shadow-card"
                      : "text-text-secondary hover:bg-surface-hover hover:text-text-primary active:bg-surface-active",
                  )}
                >
                  {value === "class" ? t("modeClass") : t("modeOneOff")}
                </button>
              ))}
            </div>
            )}
            <p className="-mt-1 text-xs text-text-muted">
              {mode === "class" ? t("modeClassHint") : t("modeOneOffHint")}
            </p>

            {mode === "class" && request ? (
              teacherField
            ) : mode === "class" ? (
              <FieldGrid>
              {/* Z3 (D-Z03 item 3): the teacher comes first, and narrows the classes. */}
              {teacherField}
              <Field id="new-session-class" label={t("class")} error={error("classGroupId")}>
                <Combobox
                  id="new-session-class"
                  name="classGroupId"
                  options={classOptions}
                  value={classGroupId}
                  onValueChange={pickClass}
                  placeholder={tPickers("placeholder")}
                  emptyLabel={teacherFilters ? t("noClassesForTeacher") : tPickers("empty")}
                  clearLabel={tPickers("clear")}
                  openLabel={tPickers("open")}
                  required
                  aria-invalid={state.fieldErrors?.classGroupId ? true : undefined}
                />
              </Field>
              </FieldGrid>
            ) : (
              <FieldGrid cols={3}>
                <Field
                  id="new-session-title"
                  label={t("titleField")}
                  hint={t("titleHint")}
                  error={error("title")}
                  className="col-span-full"
                >
                  <Input
                    id="new-session-title"
                    name="title"
                    maxLength={80}
                    defaultValue={request?.title}
                    required
                    aria-invalid={state.fieldErrors?.title ? true : undefined}
                  />
                </Field>
                <CatalogPickerFields
                  idPrefix="new-session"
                  data={catalog}
                  defaultValues={request}
                  preferredSubjectId={
                    request ? null : (teachers.find((teacher) => teacher.value === teacherId)?.defaultSubjectId ?? null)
                  }
                  noneLabel={noneLabel}
                  errors={{
                    educationSystemId: error("educationSystemId"),
                    gradeId: error("gradeId"),
                    subjectId: error("subjectId"),
                  }}
                  onSystemChange={money.chooseSystem}
                />
                <div className="col-span-full">{teacherField}</div>
              </FieldGrid>
            )}
          </FormSection>

          <FormSection title={tSections("revision")} icon={<BookOpenCheck />} wide>
            <label
              htmlFor="new-session-revision"
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-hover"
            >
              <Checkbox
                id="new-session-revision"
                name="revision"
                checked={revision}
                onCheckedChange={(checked) => setRevision(checked === true)}
                className="mt-0.5"
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-text-primary">{t("revision.label")}</span>
                <span className="text-xs text-text-muted">{t("revision.hint")}</span>
              </span>
            </label>
            {revision ? (
              <>
                <FieldGrid cols={3}>
                  <Field
                    id="new-session-seatLimit"
                    label={t("revision.seatLimit")}
                    hint={t("revision.seatLimitHint")}
                    error={error("seatLimit")}
                  >
                    <Input
                      id="new-session-seatLimit"
                      name="seatLimit"
                      type="number"
                      dir="ltr"
                      inputMode="numeric"
                      min={1}
                      max={10000}
                      step={1}
                      aria-invalid={state.fieldErrors?.seatLimit ? true : undefined}
                    />
                  </Field>
                  <Field id="new-session-bookingMode" label={t("revision.bookingMode")}>
                    <Select id="new-session-bookingMode" name="bookingMode" defaultValue="INSTANT">
                      <option value="INSTANT">{t("revision.modes.INSTANT")}</option>
                      <option value="APPROVAL">{t("revision.modes.APPROVAL")}</option>
                      <option value="OFF">{t("revision.modes.OFF")}</option>
                    </Select>
                  </Field>
                  <Field
                    id="new-session-maxBookingSeats"
                    label={t("revision.cap")}
                    hint={t("revision.capHint")}
                    error={error("maxBookingSeats")}
                  >
                    <Input
                      id="new-session-maxBookingSeats"
                      name="maxBookingSeats"
                      type="number"
                      dir="ltr"
                      inputMode="numeric"
                      min={1}
                      max={10000}
                      step={1}
                      aria-invalid={state.fieldErrors?.maxBookingSeats ? true : undefined}
                    />
                  </Field>
                  {mode === "class" ? (
                    <Field
                      id="new-session-revisionPrice"
                      label={t("revision.price")}
                      hint={t("revision.priceHint")}
                      error={error("revisionPrice")}
                    >
                      <Input
                        id="new-session-revisionPrice"
                        name="revisionPrice"
                        type="number"
                        dir="ltr"
                        inputMode="decimal"
                        min={0}
                        step="0.01"
                        value={revisionPrice}
                        onChange={(event) => setRevisionPrice(event.target.value)}
                        aria-invalid={state.fieldErrors?.revisionPrice ? true : undefined}
                      />
                    </Field>
                  ) : null}
                </FieldGrid>
                {zeroRevisionPrice ? (
                  <label
                    htmlFor="new-session-confirm-zero-revision-price"
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-warning bg-warning-bg px-3 py-2 text-sm text-text-primary"
                  >
                    <Checkbox
                      id="new-session-confirm-zero-revision-price"
                      name="confirmZeroPrice"
                      checked={confirmZeroPrice}
                      onCheckedChange={(checked) => setConfirmZeroPrice(checked === true)}
                    />
                    <span className="flex flex-col">
                      <span className="font-medium">{t("zeroPriceConfirm")}</span>
                      <span className="text-xs text-text-secondary">{t("zeroPriceHint")}</span>
                    </span>
                  </label>
                ) : null}
                <p className="text-xs text-text-muted">
                  {mode === "class" ? t("revision.classNote") : t("revision.oneOffNote")}
                </p>
              </>
            ) : null}
          </FormSection>

          <FormSection title={tSections("whenWhere")} icon={<CalendarClock />} wide>
            <FieldGrid cols={3}>
            <Field
              id="new-session-date"
              label={t("date")}
              hint={request ? t("dateHint") : t("dateHintBackdate")}
              error={past && state.fieldErrors?.date === "pastDate" ? undefined : error("date")}
            >
              <DatePicker
                id="new-session-date"
                name="date"
                defaultValue={request?.date || todayIso}
                todayIso={todayIso}
                minIso={request ? todayIso : (earliestIso ?? todayIso)}
                onValueChange={setDate}
                required
                aria-invalid={state.fieldErrors?.date ? true : undefined}
              />
            </Field>
            <TimeRangeFields
              idPrefix="new-session-time"
              startLabel={t("startTime")}
              endLabel={t("endTime")}
              start={time.start}
              end={time.end}
              onChange={setTime}
              error={error("startTime") ?? error("endTime")}
              busy={busy.intervals}
              required
              className="@lg:col-span-2"
            />
            </FieldGrid>
            {past ? (
              <>
                <input type="hidden" name="backdate" value="true" />
                <FormMessage>{t("backdateWarning")}</FormMessage>
              </>
            ) : null}
            <RoomSetPicker
              key={roomKey}
              idPrefix="new-session"
              rooms={rooms}
              links={roomLinks}
              defaultRoomId={roomSet.roomId ?? ""}
              defaultExtraIds={roomSet.extraRoomIds}
              required
              noneLabel={noneLabel}
              roomError={error("roomId")}
              extraError={error("extraRoomIds")}
              onChange={setRoomSet}
            />
          </FormSection>

          {mode === "oneOff" ? (
            <FormSection title={tSections("money")} icon={<Banknote />} wide>
              <FieldGrid cols={3}>
                <Field id="new-session-price" label={tClasses("fields.price")} error={error("price")}>
                  <Input
                    id="new-session-price"
                    name="price"
                    type="number"
                    dir="ltr"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={price}
                    onChange={(event) => money.typePrice(event.target.value)}
                    aria-invalid={state.fieldErrors?.price ? true : undefined}
                  />
                </Field>
                <Field id="new-session-shareType" label={tClasses("fields.shareType")}>
                  <Select
                    id="new-session-shareType"
                    name="centerShareType"
                    value={shareType}
                    onValueChange={(next) => money.chooseShareType(next as ShareType)}
                  >
                    <option value="PERCENTAGE">{tClasses("fields.percentage")}</option>
                    <option value="FIXED">{tClasses("fields.fixed")}</option>
                  </Select>
                </Field>
                <Field
                  id="new-session-shareValue"
                  label={shareType === "FIXED" ? tClasses("fields.shareValueEgp") : tClasses("fields.shareValuePct")}
                  error={error("shareValue")}
                >
                  <Input
                    id="new-session-shareValue"
                    name="shareValue"
                    type="number"
                    dir="ltr"
                    inputMode="decimal"
                    min={0}
                    {...(shareType === "FIXED" ? { step: "0.01" } : { step: 1, max: 100 })}
                    value={shareValue}
                    onChange={(event) => money.typeShareValue(event.target.value)}
                    aria-invalid={state.fieldErrors?.shareValue ? true : undefined}
                  />
                </Field>
              </FieldGrid>
              {zeroPrice ? (
                <label
                  htmlFor="new-session-confirm-zero-price"
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-warning bg-warning-bg px-3 py-2 text-sm text-text-primary"
                >
                  <Checkbox
                    id="new-session-confirm-zero-price"
                    name="confirmZeroPrice"
                    checked={confirmZeroPrice}
                    onCheckedChange={(checked) => setConfirmZeroPrice(checked === true)}
                  />
                  <span className="flex flex-col">
                    <span className="font-medium">{t("zeroPriceConfirm")}</span>
                    <span className="text-xs text-text-secondary">{t("zeroPriceHint")}</span>
                  </span>
                </label>
              ) : null}
              {preview ? (
                <dl className="flex flex-col gap-1 text-sm sm:flex-row sm:gap-6">
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-text-secondary">{tClasses("fields.centerShare")}</dt>
                    <dd className="font-semibold tabular-nums">{formatMoney(preview.centerShare, locale)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-text-secondary">{tClasses("fields.teacherShare")}</dt>
                    <dd className="font-semibold tabular-nums">{formatMoney(preview.teacherShare, locale)}</dd>
                  </div>
                </dl>
              ) : null}
              <p className="text-xs text-text-muted">{t("oneOffMoneyNote")}</p>
            </FormSection>
          ) : (
            <p className="text-xs text-text-muted">{t("classMoneyNote")}</p>
          )}
        </DialogSections>

        {/* Next to the teacher, time and room cards it concerns. */}
        {conflicts.holiday ? <FormMessage tone="info">{t("holidayNotice")}</FormMessage> : null}
        <SlotConflictNotice
          idPrefix="new-session"
          conflicts={conflicts.conflicts}
          confirmed={conflicts.confirmed}
          onConfirmedChange={conflicts.setConfirmed}
        />
      </div>
    </DialogShell>
  );
}
