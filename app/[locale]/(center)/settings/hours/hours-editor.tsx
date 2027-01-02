"use client";

import { useState, useTransition } from "react";
import { Copy } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { saveWeeklyHoursAction } from "@/app/[locale]/(center)/settings/hours/actions";
import {
  HoursTimes,
  OpenClosedChoice,
  OutsideSessionsDialog,
  draftOf,
  hoursOf,
  type HoursDraft,
} from "@/app/[locale]/(center)/settings/hours/hours-fields";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { DraftNote } from "@/components/shared/draft-note";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toast";
import { HOURS_WEEK_ORDER, WEEKDAYS, dayHoursError, type WeeklyHoursRow } from "@/lib/branch-hours";
import { FormDraft, useDraftState } from "@/lib/client/form-draft";
import { cn } from "@/lib/utils";
import type { HoursActionState } from "@/lib/validation/branch-hours";

type Week = Record<number, HoursDraft>;

const BLANK: HoursDraft = { closed: false, opensAt: "", closesAt: "" };

const weekOf = (rows: readonly WeeklyHoursRow[]): Week =>
  Object.fromEntries(HOURS_WEEK_ORDER.map((day) => [day, draftOf(rows.find((row) => row.dayOfWeek === day))]));

/**
 * The branch's week (AA14, U2; docs/04 §18): one row a day — Open or Closed
 * and the two times — with **Copy to all days** and **Copy to weekdays** on
 * each row, and **Set all days** at the top for the first time. All seven days
 * are saved together. Coming sessions the new hours leave out are listed first.
 */
export function BranchHoursEditor({ weekly }: { weekly: WeeklyHoursRow[] }) {
  return (
    <FormDraft form="branch-hours" note={<DraftNote />}>
      <WeekEditor weekly={weekly} />
    </FormDraft>
  );
}

function WeekEditor({ weekly }: { weekly: WeeklyHoursRow[] }) {
  const t = useTranslations("Settings.hours");
  const tDays = useTranslations("Classes");
  const locale = useLocale();
  const dayNames = tDays.raw("dayNames") as string[];
  const isSet = weekly.length > 0;

  const [week, setWeek] = useDraftState<Week>("week", () => weekOf(weekly));
  const [all, setAll] = useState<HoursDraft>(BLANK);
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState<{ text: string; week: Week } | null>(null);
  // BUG2 (note 4) — "fix the days", or a refused week, is about the week it was said of.
  const error = failure?.week === week ? failure.text : null;
  const setError = (text: string | null) => setFailure(text === null ? null : { text, week });
  const [ask, setAsk] = useState<{ week: WeeklyHoursRow[] | null; outside: NonNullable<HoursActionState["outside"]> } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [pending, startTransition] = useTransition();

  const errorOf = (day: number) => dayHoursError(hoursOf(week[day] ?? BLANK));
  const copy = (from: number, to: readonly number[]) =>
    setWeek((current) => ({ ...current, ...Object.fromEntries(to.map((day) => [day, { ...(current[from] ?? BLANK) }])) }));

  function save(rows: WeeklyHoursRow[] | null, confirmed: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await saveWeeklyHoursAction({ locale: locale as "ar" | "en", confirmed, week: rows });
      if (result.outside) {
        setRemoving(false);
        setAsk({ week: rows, outside: result.outside });
        return;
      }
      setAsk(null);
      setRemoving(false);
      if (result.error) {
        setError(t.has(`errors.${result.error}`) ? t(`errors.${result.error}`) : t("errors.invalidHours"));
        return;
      }
      setChecked(false);
      notify("success", rows ? t("weekSaved") : t("weekRemoved"));
    });
  }

  function submit() {
    setChecked(true);
    if (HOURS_WEEK_ORDER.some((day) => errorOf(day) !== null)) {
      setError(t("errors.fixDays"));
      return;
    }
    save(HOURS_WEEK_ORDER.map((day) => ({ dayOfWeek: day, ...hoursOf(week[day]) })), false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("weekTitle")}</CardTitle>
        <CardDescription>{isSet ? t("weekDescription") : t("notSet")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-3 rounded-xl bg-surface-hover p-3 sm:flex-row sm:flex-wrap sm:items-center">
            <span className="text-sm font-medium text-text-primary sm:w-32">{t("setAll")}</span>
            <HoursTimes idPrefix="hours-all" label={t("setAll")} value={all} onChange={setAll} />
            <Button
              type="button"
              variant="outline"
              className="h-11 md:h-10"
              disabled={dayHoursError(hoursOf(all)) !== null}
              onClick={() => setWeek(Object.fromEntries(HOURS_WEEK_ORDER.map((day) => [day, { ...all }])))}
            >
              {t("setAllApply")}
            </Button>
          </div>

          {error ? <AnswerMessage answer={failure}>{error}</AnswerMessage> : null}

          <ul className="@container flex flex-col divide-y divide-border">
            {HOURS_WEEK_ORDER.map((day) => {
              const row = week[day] ?? BLANK;
              const name = dayNames[day] ?? "";
              const rowError = checked ? errorOf(day) : null;
              return (
                <li key={day} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 @5xl:grid @5xl:grid-cols-[minmax(0,1fr)_auto] @5xl:items-center">
                  <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center">
                    <div className="flex items-center justify-between gap-3 @xl:w-60">
                      <span className="text-sm font-medium text-text-primary">{name}</span>
                      <OpenClosedChoice
                        name={`hours-${day}`}
                        label={name}
                        closed={row.closed}
                        onChange={(closed) => setWeek((current) => ({ ...current, [day]: { ...(current[day] ?? BLANK), closed } }))}
                      />
                    </div>
                    {row.closed ? (
                      <p className="flex-1 text-sm text-text-muted">{t("closedAllDay")}</p>
                    ) : (
                      <HoursTimes
                        idPrefix={`hours-${day}`}
                        label={name}
                        value={row}
                        onChange={(next) => setWeek((current) => ({ ...current, [day]: next }))}
                        invalid={rowError !== null}
                      />
                    )}
                  </div>
                  {rowError ? <p className="text-xs font-medium text-danger-fg @5xl:order-last @5xl:col-span-2">{t(`errors.${rowError}`)}</p> : null}
                  {/* A day can be copied once it says something (UI1): a blank one has nothing to copy. */}
                  <div className={cn("flex flex-wrap gap-x-2 gap-y-1 @xl:ps-60 @xl:-ms-1 @5xl:ps-0", dayHoursError(hoursOf(row)) !== null && "hidden")}>
                    <CopyButton label={t("copyAll")} name={t("copyAllFrom", { day: name })} onClick={() => copy(day, HOURS_WEEK_ORDER)} />
                    <CopyButton label={t("copyWeekdays")} name={t("copyWeekdaysFrom", { day: name })} onClick={() => copy(day, WEEKDAYS)} />
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="text-xs text-text-muted">{t("rules")}</p>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {isSet ? (
              <Button type="button" variant="outline" className="h-11 md:h-10" disabled={pending} onClick={() => setRemoving(true)}>
                {t("removeWeek")}
              </Button>
            ) : null}
            <Button type="submit" className="h-11 md:h-10" disabled={pending}>
              {pending ? <Spinner /> : null}
              {t("saveWeek")}
            </Button>
          </div>
        </form>
      </CardContent>

      <DialogShell
        open={removing}
        onOpenChange={setRemoving}
        size="narrow"
        title={t("removeWeekTitle")}
        description={t("removeWeekDescription")}
        cancelLabel={t("goBack")}
        submitLabel={t("removeWeek")}
        submitPending={pending}
        formProps={{
          onSubmit: (event) => {
            event.preventDefault();
            save(null, false);
          },
        }}
      >
        {null}
      </DialogShell>
      <OutsideSessionsDialog
        outside={ask?.outside ?? null}
        pending={pending}
        onClose={() => setAsk(null)}
        onConfirm={() => save(ask?.week ?? null, true)}
      />
    </Card>
  );
}

function CopyButton({ label, name, onClick }: { label: string; name: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="min-h-11 text-brand md:min-h-8" aria-label={name} onClick={onClick}>
      <Copy className="size-4" aria-hidden />
      {label}
    </Button>
  );
}
