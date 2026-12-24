"use client";

import * as React from "react";
import { Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { draftName, useDraftState } from "@/lib/client/form-draft";
import { formatNumber, formatTime, formatTwoDigits } from "@/lib/format";
import { busyToneAt, isValidTime, parseTimeToMinutes, type BusyInterval } from "@/lib/scheduling";
import {
  fromTimeParts,
  parseTimeInput,
  timeParts,
  type Meridiem,
  type TimeParseError,
} from "@/lib/time-input";
import { cn } from "@/lib/utils";

const HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
/** The picker's minutes, in 5-minute steps (Y5). Any minute can still be typed. */
const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5);
const MERIDIEMS = ["AM", "PM"] as const;

/**
 * One row of a column. 44px below `md` (a phone's touch target), 32px from
 * `md` on a fine pointer (Y5, D-Y05); the chosen row is the brand fill.
 * A busy row is tinted red (taken) or amber (some dates) and carries a dot —
 * colour is never the only signal (the row's accessible name says it too).
 */
const ROW =
  "relative flex h-11 w-full shrink-0 items-center justify-center gap-1 rounded-md px-1 text-sm tabular-nums transition-ui-fast focus-ring md:pointer-fine:h-8 " +
  "text-text-primary hover:bg-surface-hover active:bg-surface-active " +
  "aria-pressed:bg-brand aria-pressed:font-semibold aria-pressed:text-brand-foreground";
const ROW_TONE = {
  taken: "bg-danger-bg text-danger-fg",
  someDates: "bg-warning-bg text-warning-fg",
  // AA14 (U2): outside the branch's opening hours.
  closed: "bg-surface-subtle text-text-muted line-through",
} as const;
const DOT_TONE = { taken: "bg-danger", someDates: "bg-warning", closed: "bg-text-muted" } as const;
const FIELD_TONE = {
  taken: "border-danger bg-danger-bg text-danger-fg hover:border-danger",
  someDates: "border-warning bg-warning-bg text-warning-fg hover:border-warning",
  closed: "bg-surface-subtle text-text-secondary",
} as const;
const TEXT_TONE = { taken: "text-danger-fg", someDates: "text-warning-fg", closed: "text-text-secondary" } as const;

type Tone = Pick<BusyInterval, "tone" | "dates"> | null;

/** An hour's mark: closed only when every minute in it is; else taken, else the most dates. */
function worst(tones: Tone[]): Tone {
  if (tones.length > 0 && tones.every((tone) => tone?.tone === "closed")) return tones[0]!;
  let found: Tone = null;
  for (const tone of tones) {
    if (!tone || tone.tone === "closed") continue;
    if (tone.tone === "taken") return tone;
    if (!found || tone.dates > found.dates) found = tone;
  }
  return found;
}

/**
 * The product's one time control (R6, docs/04-design-system.md §11.15) —
 * replaces every browser-native time field. Like the `DatePicker` beside it:
 * a 44px field that opens a popover, and a hidden input that posts the stored
 * **24-hour `"HH:mm"`** string, so a plain `<form>` serialises it with no
 * wiring and the database is untouched.
 *
 * Two ways in, one result:
 * - **Type it.** The field accepts `4`, `4pm`, `16:30`, `4:30 pm`, Arabic-Indic
 *   digits and ص / م — parsed by `lib/time-input.ts` (the one parser) when you
 *   leave the field or press Enter, then shown back in the locale's 12-hour
 *   format (`lib/format.ts`). Any minute can be typed. Anything that is not a
 *   time gets an inline error and posts **nothing** — it is never guessed at.
 * - **Pick it.** The clock opens a compact popover (Y5, ~240px): hour (1–12),
 *   minute (00–55 in 5-minute steps) and AM/PM side by side, each a short
 *   scrolling column with the chosen row highlighted. Picking commits (the
 *   field updates at once); Enter on a row commits and closes; clicking
 *   outside keeps what was chosen. There is no Done button.
 *
 * **Busy times (Y5).** Given `busy` windows (`useBusyTimes`), rows that would
 * clash are tinted — red "taken", amber "clashes on N dates" — with a dot, an
 * accessible name that says so, and a legend under the columns. Picking one
 * is still allowed: the form's conflict notice and the server decide. AA14
 * (U2): a time outside the branch's opening hours is grey and struck through.
 *
 * **A picked busy time marks the field too (Z3, D-Z03 item 4)** — not only the
 * open popover: the field takes the same red (taken) or amber (some dates)
 * tint, a dot beside the clock, and a one-line caption under it, so the mark
 * is never colour alone and is still there once the popover is closed.
 */
export function TimePicker({
  id,
  name,
  value: controlledValue,
  defaultValue = "",
  onValueChange,
  required,
  disabled,
  placeholder,
  className,
  busy,
  busyEdge = "start",
  busyFrom,
  "aria-invalid": ariaInvalid,
}: {
  id?: string;
  name: string;
  /** Pass with `onValueChange` for a controlled field; omit for uncontrolled. */
  value?: string;
  defaultValue?: string;
  /** Told the new `"HH:mm"` — or `""` when the field is empty or its text is not a time. */
  onValueChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  /** Y5 — windows to mark as taken; omitted or empty = nothing marked. */
  busy?: readonly BusyInterval[];
  /** Whether this field is a range's start or its end (how a window is matched). */
  busyEdge?: "start" | "end";
  /** For an end field: the chosen start, `"HH:mm"`, so the whole range is checked. */
  busyFrom?: string;
  "aria-invalid"?: boolean;
}) {
  const t = useTranslations("Shared.timePicker");
  const locale = useLocale();
  // AA3: keeps its time inside a `FormDraft` (docs/02 §8).
  const [uncontrolled, setUncontrolled] = useDraftState(
    controlledValue === undefined ? draftName(name, id) : null,
    defaultValue,
  );
  const value = controlledValue ?? uncontrolled;
  const [text, setText] = React.useState(() => (value ? formatTime(value, locale) : ""));
  const [parseError, setParseError] = React.useState<TimeParseError | null>(null);
  const [open, setOpen] = React.useState(false);
  // What this field last told its parent — a different `value` is the parent's.
  const lastEmitted = React.useRef(value);
  const errorId = React.useId();

  React.useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setText(value ? formatTime(value, locale) : "");
    setParseError(null);
  }, [value, locale]);

  const parts = timeParts(value);
  const [draft, setDraft] = React.useState<{ hour12: number | null; minute: number; meridiem: Meridiem }>({
    hour12: parts?.hour12 ?? null,
    minute: parts?.minute ?? 0,
    meridiem: parts?.meridiem ?? "PM",
  });

  function emit(next: string) {
    lastEmitted.current = next;
    setUncontrolled(next);
    onValueChange?.(next);
  }

  function commitText() {
    const trimmed = text.trim();
    if (trimmed === "") {
      setParseError(null);
      if (value !== "") emit("");
      return;
    }
    const parsed = parseTimeInput(trimmed, { defaultMeridiem: parts?.meridiem });
    if (parsed.ok) {
      setParseError(null);
      emit(parsed.value);
      setText(formatTime(parsed.value, locale));
    } else {
      // Never coerce: the field keeps what was typed, shows why, and posts nothing.
      setParseError(parsed.error);
      if (value !== "") emit("");
    }
  }

  function pick(patch: Partial<{ hour12: number; minute: number; meridiem: Meridiem }>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (next.hour12 === null) return;
    const result = fromTimeParts(next.hour12, next.minute, next.meridiem);
    setParseError(null);
    emit(result);
    setText(formatTime(result, locale));
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      const current = timeParts(value);
      setDraft({
        hour12: current?.hour12 ?? null,
        minute: current?.minute ?? 0,
        meridiem: current?.meridiem ?? "PM",
      });
    }
  }

  const invalid = ariaInvalid || parseError !== null;
  const toneId = React.useId();

  // Busy marks (Y5): a row's tone at the time it would pick.
  const marks = busy && busy.length > 0 ? busy : null;
  const fromMinute = busyFrom && isValidTime(busyFrom) ? parseTimeToMinutes(busyFrom) : null;
  const toneAt = (minute: number): Tone =>
    marks ? busyToneAt(marks, minute, busyEdge, busyEdge === "end" ? fromMinute : null) : null;
  const minuteOf = (hour12: number, minute: number, meridiem: Meridiem) =>
    parseTimeToMinutes(fromTimeParts(hour12, minute, meridiem));
  // An hour is marked when any 5-minute step in it would clash.
  const hourTone = (hour: number): Tone =>
    marks ? worst(MINUTES.map((minute) => toneAt(minuteOf(hour, minute, draft.meridiem)))) : null;
  const minuteTone = (minute: number): Tone =>
    marks && draft.hour12 !== null ? toneAt(minuteOf(draft.hour12, minute, draft.meridiem)) : null;
  const chosenTone: Tone = marks && value && isValidTime(value) ? toneAt(parseTimeToMinutes(value)) : null;
  const shown = (["taken", "someDates", "closed"] as const).filter((tone) => marks?.some((interval) => interval.tone === tone));
  const label = (text: string, tone: Tone) =>
    tone === null
      ? text
      : `${text}, ${tone.tone === "someDates" ? t("someDates", { count: tone.dates }) : t(tone.tone)}`;
  const rowClass = (tone: Tone) => cn(ROW, tone ? ROW_TONE[tone.tone] : null);
  // Z3: the field itself carries the chosen time's mark (never over a parse error).
  const fieldTone: Tone = parseError === null ? chosenTone : null;
  const dot = (tone: Tone) =>
    tone ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT_TONE[tone.tone])} /> : null;
  // Enter on a row commits the pick and closes the popover (Y5).
  const rowKeys = (event: React.KeyboardEvent<HTMLButtonElement>, patch: Parameters<typeof pick>[0]) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    pick(patch);
    setOpen(false);
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="relative flex w-full min-w-0">
        <input type="hidden" name={name} value={value} required={required} />
        <input
          id={id}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          // No `dir="ltr"` (DES): the value is a locale-formatted time that
          // carries its own direction (docs/04 §3). An LTR input inside an RTL
          // page put its end padding on the right while the clock button sat
          // at the logical end (the left) — the button covered the time.
          disabled={disabled}
          value={text}
          placeholder={placeholder ?? t("placeholder")}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={parseError ? errorId : fieldTone ? toneId : undefined}
          onChange={(event) => setText(event.currentTarget.value)}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // Enter commits the text — it must not submit the surrounding form.
              event.preventDefault();
              commitText();
            }
          }}
          className={cn(
            "flex h-11 md:dense:h-10 w-full min-w-0 rounded-lg border border-border-control bg-surface ps-3 pe-11 text-start text-sm text-foreground shadow-xs outline-none transition-ui",
            "placeholder:text-text-placeholder hover:border-border-control-hover",
            "focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25",
            "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
            "aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-danger/20",
            fieldTone && "pe-14",
            fieldTone && FIELD_TONE[fieldTone.tone],
          )}
        />
        {fieldTone ? (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute end-11 top-1/2 size-2 -translate-y-1/2 rounded-full md:dense:end-10",
              DOT_TONE[fieldTone.tone],
            )}
          />
        ) : null}
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger
            disabled={disabled}
            aria-label={t("open")}
            className="absolute inset-y-0 end-0 flex size-11 md:dense:size-10 items-center justify-center rounded-lg text-text-muted transition-ui-fast focus-ring hover:text-text-primary disabled:pointer-events-none disabled:opacity-50"
          >
            {/* A clock face has no direction — it must not mirror (docs/04 §7). */}
            <Clock className="size-4" aria-hidden />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-60 p-2">
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-3 gap-1.5">
                <PickerColumn label={t("hours")}>
                  {HOURS.map((hour) => {
                    const tone = hourTone(hour);
                    return (
                      <button
                        key={hour}
                        type="button"
                        aria-pressed={draft.hour12 === hour}
                        aria-label={label(formatNumber(hour, locale), tone)}
                        onClick={() => pick({ hour12: hour })}
                        onKeyDown={(event) => rowKeys(event, { hour12: hour })}
                        className={rowClass(tone)}
                      >
                        {formatNumber(hour, locale)}
                        {dot(tone)}
                      </button>
                    );
                  })}
                </PickerColumn>
                <PickerColumn label={t("minutes")}>
                  {MINUTES.map((minute) => {
                    const tone = minuteTone(minute);
                    return (
                      <button
                        key={minute}
                        type="button"
                        aria-pressed={draft.minute === minute}
                        aria-label={label(formatTwoDigits(minute, locale), tone)}
                        onClick={() => pick({ minute })}
                        onKeyDown={(event) => rowKeys(event, { minute })}
                        className={rowClass(tone)}
                      >
                        {formatTwoDigits(minute, locale)}
                        {dot(tone)}
                      </button>
                    );
                  })}
                </PickerColumn>
                <PickerColumn label={t("period")}>
                  {MERIDIEMS.map((meridiem) => (
                    <button
                      key={meridiem}
                      type="button"
                      aria-pressed={draft.meridiem === meridiem}
                      onClick={() => pick({ meridiem })}
                      onKeyDown={(event) => rowKeys(event, { meridiem })}
                      className={ROW}
                    >
                      {meridiem === "AM" ? t("am") : t("pm")}
                    </button>
                  ))}
                </PickerColumn>
              </div>
              {marks ? (
                <div className="flex flex-col gap-0.5 border-t border-border pt-2 text-xs text-text-secondary">
                  {chosenTone ? (
                    <p role="status" className={TEXT_TONE[chosenTone.tone]}>
                      {chosenTone.tone === "taken"
                        ? t("chosenTaken", { time: formatTime(value, locale) })
                        : chosenTone.tone === "closed"
                          ? t("chosenClosed", { time: formatTime(value, locale) })
                          : t("chosenSomeDates", { time: formatTime(value, locale), count: chosenTone.dates })}
                    </p>
                  ) : null}
                  {shown.map((tone) => (
                    <p key={tone} className="flex items-center gap-1.5">
                      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT_TONE[tone])} />
                      {tone === "taken" ? t("legendTaken") : tone === "closed" ? t("legendClosed") : t("legendSomeDates")}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {parseError ? (
        <p id={errorId} role="alert" className="text-xs text-danger-fg">
          {parseError === "outOfRange" ? t("outOfRange") : t("invalid")}
        </p>
      ) : fieldTone ? (
        <p id={toneId} className={cn("text-xs", TEXT_TONE[fieldTone.tone])}>
          {fieldTone.tone === "taken"
            ? t("fieldTaken")
            : fieldTone.tone === "closed"
              ? t("fieldClosed")
              : t("fieldSomeDates", { count: fieldTone.dates })}
        </p>
      ) : null}
    </div>
  );
}

function PickerColumn({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-center text-xs font-medium text-text-secondary">{label}</span>
      <ScrollList label={label}>{children}</ScrollList>
    </div>
  );
}

/**
 * A short scrolling column (about five rows) that opens with the chosen row
 * in view: five 44px rows below `md`, five 32px rows from `md` on a fine
 * pointer (the row heights in `ROW`).
 */
function ScrollList({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const list = ref.current;
    const chosen = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (list && chosen) list.scrollTop = chosen.offsetTop - list.clientHeight / 2 + chosen.clientHeight / 2;
  }, []);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      className="scrollbar-neutral relative flex max-h-[14.25rem] flex-col gap-0.5 overflow-y-auto md:pointer-fine:max-h-[10.25rem]"
    >
      {children}
    </div>
  );
}
