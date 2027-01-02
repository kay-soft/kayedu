"use client";

import { useMemo, useState, useTransition } from "react";
import { CalendarClock, CalendarPlus, CalendarSync, Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  deleteSpecialDayAction,
  repeatSpecialDayAction,
  saveSpecialDaysAction,
  updateSpecialDayAction,
} from "@/app/[locale]/(center)/settings/hours/actions";
import {
  HoursTimes,
  OpenClosedChoice,
  OutsideSessionsDialog,
  draftOf,
  hoursOf,
  useHoursText,
  type HoursDraft,
} from "@/app/[locale]/(center)/settings/hours/hours-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar, type CalendarRange } from "@/components/ui/calendar";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Radio } from "@/components/ui/radio";
import { notify } from "@/components/ui/toast";
import { HOURS_NOTE_MAX, MAX_HOURS_DATES, dayHoursError, shiftDay } from "@/lib/branch-hours";
import { useDraftState } from "@/lib/client/form-draft";
import type { SpecialDay } from "@/lib/db/branch-hours";
import { formatDay, formatNumber } from "@/lib/format";
import { slotQuestion } from "@/lib/slot-answer";
import { cn } from "@/lib/utils";
import type { HoursActionState } from "@/lib/validation/branch-hours";

const dayOf = (key: string) => new Date(`${key}T12:00:00.000Z`);

type Outside = NonNullable<HoursActionState["outside"]>;

/**
 * Runs a save, keeps its "outside" list, and says the result — the same three
 * steps for every button here. `question` is what is being saved: an error is
 * shown only while it is still about that (BUG2, note 4).
 */
function useHoursSave(question = "") {
  const t = useTranslations("Settings.hours");
  const [failure, setFailure] = useState<{ text: string; question: string } | null>(null);
  const error = failure?.question === question ? failure.text : null;
  const setError = (text: string | null) => setFailure(text === null ? null : { text, question });
  const [ask, setAsk] = useState<{ outside: Outside; again: () => void } | null>(null);
  const [pending, startTransition] = useTransition();

  function run(send: (confirmed: boolean) => Promise<HoursActionState>, done: (saved: number) => void, confirmed = false) {
    setError(null);
    startTransition(async () => {
      const result = await send(confirmed);
      if (result.outside) {
        setAsk({ outside: result.outside, again: () => run(send, done, true) });
        return;
      }
      setAsk(null);
      if (result.error) setError(t.has(`errors.${result.error}`) ? t(`errors.${result.error}`) : t("errors.invalidHours"));
      else done(result.saved ?? 0);
    });
  }

  const dialog = <OutsideSessionsDialog outside={ask?.outside ?? null} pending={pending} onClose={() => setAsk(null)} onConfirm={() => ask?.again()} />;
  return { run, failure, error, setError, pending, dialog };
}

/**
 * Special days (AA14, U2): different hours, or Closed, on one date — it wins
 * over that weekday's hours. Coming ones first, past ones folded away.
 */
export function SpecialDays({ today, upcoming, past }: { today: string; upcoming: SpecialDay[]; past: SpecialDay[] }) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const marked = useMemo(() => new Map(upcoming.map((day) => [day.date, t("marked")])), [upcoming, t]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("specialTitle")}</CardTitle>
        <CardDescription>{t("specialDescription")}</CardDescription>
        <CardAction>
          <DialogLauncher
            draft="special-hours"
            button={(openDialog) => (
              <Button type="button" className="h-11 md:h-10" onClick={openDialog}>
                <CalendarPlus className="size-4" aria-hidden />
                {t("addSpecial")}
              </Button>
            )}
            render={(dialog) => <SpecialDaysDialog {...dialog} today={today} marked={marked} />}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {upcoming.length === 0 ? (
          <EmptyState compact icon={<CalendarClock />} title={t("specialEmpty")} description={t("specialEmptyHint")} />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {upcoming.map((day) => (
              <SpecialDayRow key={day.id} day={day} today={today} marked={marked} />
            ))}
          </ul>
        )}
        {past.length > 0 ? (
          <details className="rounded-xl border border-border">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-text-secondary focus-ring">
              {t("past", { count: past.length, number: formatNumber(past.length, locale) })}
            </summary>
            <ul className="flex flex-col divide-y divide-border border-t border-border px-3">
              {past.map((day) => (
                <li key={day.id} className="py-3">
                  <DayText day={day} muted />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}

function DayText({ day, muted }: { day: SpecialDay; muted?: boolean }) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const hoursText = useHoursText();
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-sm">
      <span className={cn("font-medium", muted ? "text-text-muted" : "text-text-primary")}>{formatDay(dayOf(day.date), locale)}</span>
      <span className="flex flex-wrap items-center gap-2 text-text-secondary">
        {day.closed ? <Badge variant="neutral">{t("closed")}</Badge> : hoursText(day)}
      </span>
      {day.note ? <span className="text-xs break-words text-text-muted">{day.note}</span> : null}
    </div>
  );
}

function SpecialDayRow({ day, today, marked }: { day: SpecialDay; today: string; marked: ReadonlyMap<string, string> }) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const { run, failure, error, pending, dialog } = useHoursSave();
  const [deleting, setDeleting] = useState(false);
  const date = formatDay(dayOf(day.date), locale);
  const payload = (confirmed: boolean) => ({ locale: locale as "ar" | "en", confirmed, id: day.id });

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <DayText day={day} />
        <div className="flex flex-wrap gap-1">
          <DialogLauncher
            button={(openDialog) => (
              <Button type="button" variant="ghost" size="sm" className="min-h-11 md:min-h-8" disabled={pending} onClick={openDialog} aria-label={t("editNamed", { date })}>
                <Pencil className="size-4" aria-hidden />
                {t("edit")}
              </Button>
            )}
            render={(launched) => <SpecialDaysDialog {...launched} today={today} marked={marked} day={day} />}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 md:min-h-8"
            disabled={pending}
            aria-label={t("repeatNamed", { date })}
            onClick={() =>
              run((confirmed) => repeatSpecialDayAction(payload(confirmed)), () =>
                notify("success", t("repeated", { date: formatDay(dayOf(shiftDay(day.date, 7)), locale) })),
              )
            }
          >
            <CalendarSync className="size-4" aria-hidden />
            {t("repeat")}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 text-danger-fg md:min-h-8" disabled={pending} aria-label={t("deleteNamed", { date })} onClick={() => setDeleting(true)}>
            <Trash2 className="size-4" aria-hidden />
            {t("delete")}
          </Button>
        </div>
      </div>
      {error ? <AnswerMessage answer={failure}>{error}</AnswerMessage> : null}
      <DialogShell
        open={deleting}
        onOpenChange={setDeleting}
        size="narrow"
        title={t("deleteTitle", { date })}
        description={t("deleteDescription")}
        cancelLabel={t("goBack")}
        submitLabel={t("delete")}
        submitVariant="destructive"
        submitPending={pending}
        formProps={{
          onSubmit: (event) => {
            event.preventDefault();
            setDeleting(false);
            run((confirmed) => deleteSpecialDayAction(payload(confirmed)), () => notify("success", t("deleted", { date })));
          },
        }}
      >
        {null}
      </DialogShell>
      {dialog}
    </li>
  );
}

type Pick = "days" | "range";

/**
 * "Add special hours" — one date, several, or a range, then Closed or the
 * hours, a note, and "Repeat for next week" — and the same dialog to edit one.
 */
function SpecialDaysDialog({
  open,
  onOpenChange,
  today,
  marked,
  day,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  marked: ReadonlyMap<string, string>;
  day?: SpecialDay;
}) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const [pick, setPick] = useDraftState<Pick>("pick", "days");
  const [days, setDays] = useDraftState<string[]>("days", day ? [day.date] : []);
  const [range, setRange] = useDraftState<CalendarRange>("range", { from: null, to: null });
  const [hours, setHours] = useDraftState<HoursDraft>("hours", draftOf(day));
  const [note, setNote] = useDraftState("note", day?.note ?? "");
  const [repeat, setRepeat] = useDraftState("repeat", false);
  const [checked, setChecked] = useState(false);

  const inRange = useMemo(() => {
    if (!range.from) return [];
    const dates: string[] = [];
    // One more than allowed, so "too many" is seen without walking a year of days.
    for (let date = range.from; date <= (range.to ?? range.from) && dates.length <= MAX_HOURS_DATES; date = shiftDay(date, 1)) dates.push(date);
    return dates;
  }, [range]);
  const dates = !day && pick === "range" ? inRange : days;
  const hoursError = dayHoursError(hoursOf(hours));
  const { run, failure, error, setError, pending, dialog } = useHoursSave(slotQuestion({ dates, hours: hoursOf(hours) }));
  const replaced = dates.filter((date) => marked.has(date) && date !== day?.date).length;

  function submit() {
    setChecked(true);
    if (dates.length === 0) return setError(t("errors.pickDates"));
    if (dates.length > MAX_HOURS_DATES) return setError(t("errors.tooManyDates"));
    if (hoursError) return setError(t(`errors.${hoursError}`));
    const common = { locale: locale as "ar" | "en", ...hoursOf(hours), note: note.trim() || null };
    run(
      (confirmed) =>
        day
          ? updateSpecialDayAction({ ...common, confirmed, id: day.id, date: dates[0] })
          : saveSpecialDaysAction({ ...common, confirmed, dates, repeatNextWeek: repeat }),
      (saved) => {
        onOpenChange(false);
        notify("success", t("specialSaved", { count: saved, number: formatNumber(saved, locale) }));
      },
    );
  }

  return (
      <DialogShell
        open={open}
        onOpenChange={onOpenChange}
        title={day ? t("editTitle") : t("addSpecial")}
        description={t("dialogDescription")}
        cancelLabel={t("cancel")}
        submitLabel={t("save")}
        submitPending={pending}
        formProps={{
          onSubmit: (event) => {
            event.preventDefault();
            submit();
          },
        }}
      >
        <div className="@container flex flex-col gap-4">
          {error ? <AnswerMessage answer={failure}>{error}</AnswerMessage> : null}
          <div className="grid items-start gap-4 @xl:grid-cols-[auto_minmax(0,1fr)]">
            <div className="flex flex-col gap-2">
              {day ? null : (
                <fieldset>
                  <legend className="mb-2 text-sm font-medium text-text-primary">{t("datesLabel")}</legend>
                  <div className="flex flex-wrap gap-4">
                    {(["days", "range"] as const).map((value) => (
                      <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-primary md:min-h-8">
                        <Radio name="special-pick" value={value} checked={pick === value} onChange={() => setPick(value)} className="size-4 accent-brand" />
                        {t(value === "days" ? "pickDays" : "pickRange")}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className="flex justify-center rounded-xl border border-border">
                {day ? (
                  <Calendar mode="single" value={{ from: days[0] ?? null, to: null }} onChange={(next) => setDays(next.from ? [next.from] : [])} todayIso={today} minIso={today} marked={marked} />
                ) : pick === "range" ? (
                  <Calendar mode="range" value={range} onChange={setRange} todayIso={today} minIso={today} marked={marked} />
                ) : (
                  <Calendar mode="multiple" value={{ from: days[0] ?? null, to: null }} onChange={() => {}} days={days} onDaysChange={setDays} todayIso={today} minIso={today} marked={marked} />
                )}
              </div>
              <p className="text-sm text-text-secondary" aria-live="polite">
                {dates.length === 0
                  ? t("noneChosen")
                  : dates.length === 1
                    ? formatDay(dayOf(dates[0]), locale)
                    : t("chosen", { count: dates.length, number: formatNumber(dates.length, locale) })}
              </p>
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-text-primary">{t("hoursLabel")}</span>
                <OpenClosedChoice name="special-closed" label={t("hoursLabel")} closed={hours.closed} onChange={(closed) => setHours((current) => ({ ...current, closed }))} />
                {hours.closed ? (
                  <p className="text-xs text-text-muted">{t("closedHint")}</p>
                ) : (
                  <HoursTimes idPrefix="special" label={t("hoursLabel")} value={hours} onChange={setHours} invalid={checked && hoursError !== null} />
                )}
              </div>
              <Field id="special-note" label={t("note")} optional>
                <Input id="special-note" maxLength={HOURS_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("notePlaceholder")} />
              </Field>
              {day ? null : (
                <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm md:min-h-8">
                  <Checkbox checked={repeat} onCheckedChange={(next) => setRepeat(next === true)} className="mt-0.5" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-text-primary">{t("repeatNextWeek")}</span>
                    <span className="text-xs text-text-muted">{t("repeatHint")}</span>
                  </span>
                </label>
              )}
              {replaced > 0 ? <FormMessage tone="warning">{t("replaces", { count: replaced })}</FormMessage> : null}
            </div>
          </div>
          {dialog}
        </div>
      </DialogShell>
  );
}
