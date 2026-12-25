"use client";

import { useLocale, useTranslations } from "next-intl";

import { DialogShell } from "@/components/shared/dialog-shell";
import { FormMessage } from "@/components/shared/form-message";
import { Radio } from "@/components/ui/radio";
import { Select } from "@/components/ui/select";
import { hoursTimeOptions, type DayHours } from "@/lib/branch-hours";
import type { OutsideSession } from "@/lib/db/branch-hours";
import { formatDay, formatNumber, formatTime, formatTimeRange } from "@/lib/format";
import { cn } from "@/lib/utils";

/** What a day's fields hold while they are edited: a blank time is "not chosen yet". */
export type HoursDraft = { closed: boolean; opensAt: string; closesAt: string };

export const draftOf = (hours: DayHours | null | undefined): HoursDraft => ({
  closed: hours?.closed ?? false,
  opensAt: hours?.opensAt ?? "",
  closesAt: hours?.closesAt ?? "",
});

export const hoursOf = (draft: HoursDraft): DayHours => ({
  closed: draft.closed,
  opensAt: draft.closed ? null : draft.opensAt || null,
  closesAt: draft.closed ? null : draft.closesAt || null,
});

/** Open / Closed as one two-part control (radios, so the arrow keys move between them). */
export function OpenClosedChoice({ name, label, closed, onChange }: { name: string; label: string; closed: boolean; onChange: (closed: boolean) => void }) {
  const t = useTranslations("Settings.hours");
  return (
    <fieldset className="shrink-0">
      <legend className="sr-only">{label}</legend>
      <div className="inline-flex rounded-lg border border-border-control bg-surface p-0.5">
        {[false, true].map((value) => (
          <label key={String(value)} className="relative cursor-pointer">
            <Radio name={name} value={value ? "closed" : "open"} checked={closed === value} onChange={() => onChange(value)} className="peer sr-only" />
            <span
              className={cn(
                "flex h-10 min-w-16 items-center justify-center rounded-md px-3 text-sm font-medium text-text-secondary transition-ui-fast md:h-9",
                "peer-focus-visible:ring-3 peer-focus-visible:ring-brand/25",
                value ? "peer-checked:bg-surface-active peer-checked:text-text-primary" : "peer-checked:bg-brand peer-checked:text-brand-foreground",
              )}
            >
              {value ? t("closed") : t("open")}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The two times, every 15 minutes, in the reader's own clock format. The closing list starts after the opening time. */
export function HoursTimes({
  idPrefix,
  label,
  value,
  onChange,
  invalid,
}: {
  idPrefix: string;
  /** Said with each field's name ("Sunday — opens at"). */
  label: string;
  value: HoursDraft;
  onChange: (next: HoursDraft) => void;
  invalid?: boolean;
}) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const options = (edge: "opens" | "closes") =>
    hoursTimeOptions(edge)
      .filter((time) => edge === "opens" || !value.opensAt || time > value.opensAt)
      .map((time) => ({ value: time, label: formatTime(time, locale) }));

  return (
    <div className="grid min-w-[min(100%,15rem)] flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
      <Select
        id={`${idPrefix}-opens`}
        name={`${idPrefix}-opens`}
        value={value.opensAt}
        onValueChange={(opensAt) => onChange({ ...value, opensAt, closesAt: value.closesAt && value.closesAt <= opensAt ? "" : value.closesAt })}
        options={options("opens")}
        placeholder={t("opensAt")}
        aria-label={`${label} — ${t("opensAt")}`}
        aria-invalid={(invalid && !value.opensAt) || undefined}
      />
      <span className="text-sm text-text-muted">{t("to")}</span>
      <Select
        id={`${idPrefix}-closes`}
        name={`${idPrefix}-closes`}
        value={value.closesAt}
        onValueChange={(closesAt) => onChange({ ...value, closesAt })}
        options={options("closes")}
        placeholder={t("closesAt")}
        aria-label={`${label} — ${t("closesAt")}`}
        aria-invalid={(invalid && !value.closesAt) || undefined}
      />
    </div>
  );
}

/** "10:00 AM – 10:00 PM" or "Closed". */
export function useHoursText(): (hours: DayHours | null) => string {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  return (hours) => (!hours || hours.closed || !hours.opensAt || !hours.closesAt ? t("closed") : formatTimeRange(hours.opensAt, hours.closesAt, locale));
}

/**
 * "Some sessions are outside these hours" (U2): the coming sessions the new
 * hours leave out — at most 20, then how many more — with **Save anyway**.
 * Nothing is moved or cancelled either way.
 */
export function OutsideSessionsDialog({
  outside,
  pending,
  onConfirm,
  onClose,
}: {
  outside: { sessions: OutsideSession[]; total: number } | null;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("Settings.hours");
  const locale = useLocale();
  const hoursText = useHoursText();
  const more = outside ? outside.total - outside.sessions.length : 0;

  return (
    <DialogShell
      open={outside !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("outsideTitle", { count: outside?.total ?? 0 })}
      description={t("outsideDescription")}
      cancelLabel={t("goBack")}
      submitLabel={t("saveAnyway")}
      submitPending={pending}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          // Opened from the special-days form: React hands a portal's submit on to it.
          event.stopPropagation();
          onConfirm();
        },
      }}
    >
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {(outside?.sessions ?? []).map((session) => (
            <li key={session.id} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
              <span className="font-medium text-text-primary">
                {formatDay(new Date(`${session.date}T12:00:00.000Z`), locale)} · {formatTimeRange(session.startTime, session.endTime, locale)}
              </span>
              <span className="text-text-secondary">{[session.label, session.teacher].filter(Boolean).join(" · ")}</span>
              <span className="text-xs text-warning-fg">{t("newHours", { hours: hoursText(session.hours) })}</span>
            </li>
          ))}
        </ul>
        {more > 0 ? <p className="text-sm text-text-secondary">{t("outsideMore", { count: more, number: formatNumber(more, locale) })}</p> : null}
        <FormMessage tone="info">{t("outsideNote")}</FormMessage>
      </div>
    </DialogShell>
  );
}
