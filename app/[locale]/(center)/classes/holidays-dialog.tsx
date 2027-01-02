"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { CalendarOff, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  addHolidayAction,
  previewHolidayAddAction,
  previewHolidayRemovalAction,
  removeHolidayAction,
} from "@/app/[locale]/(center)/classes/actions";
import { SlotConflictNotice } from "@/components/center/slot-conflict-notice";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toast";
import type { HolidaySessionLine } from "@/lib/db/holidays";
import { formatDay, formatTimeRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { SlotConflictInfo } from "@/lib/scheduling";
import type {
  HolidayAddPreviewState,
  HolidayRemovalPreviewState,
} from "@/lib/validation/classes";

export type HolidayRow = { id: string; date: string; name: string | null };

type AddPreview = NonNullable<HolidayAddPreviewState["preview"]>;
type RemovalPreview = NonNullable<HolidayRemovalPreviewState["preview"]>;

type Step =
  | { kind: "calendar" }
  | { kind: "add"; date: string; name: string; preview: AddPreview }
  | { kind: "remove"; holiday: HolidayRow; preview: RemovalPreview; conflicts: SlotConflictInfo[] };

/** Noon UTC, so a "YYYY-MM-DD" never shifts a day in any viewer's timezone. */
function dayOf(key: string): Date {
  return new Date(`${key}T12:00:00.000Z`);
}

/**
 * Classes → **Holidays** (Y6, D-Y06; docs/04 §11.39): the branch's holiday
 * calendar, in one place. A month view with the holidays marked and the list
 * beside it; picking a free day opens the add form, a holiday's Remove opens
 * the restore question. Every write is previewed first and confirmed: adding
 * shows which sessions that day it cancels (and which have already started and
 * stay); removing a holiday still ahead offers to restore exactly the sessions
 * it cancelled, with any clash listed under the branch's conflict policy.
 * A fresh instance on every open (`DialogLauncher`, docs/04 §11.15).
 */
export function HolidaysDialog({ holidays, todayIso }: { holidays: HolidayRow[]; todayIso: string }) {
  const t = useTranslations("Classes.holidays");

  return (
    <DialogLauncher
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <CalendarOff className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => (
        <DialogShell {...dialog} title={t("title")} description={t("description")} cancelLabel={t("close")}>
          <HolidaysBody holidays={holidays} todayIso={todayIso} />
        </DialogShell>
      )}
    />
  );
}

function HolidaysBody({ holidays, todayIso }: { holidays: HolidayRow[]; todayIso: string }) {
  const t = useTranslations("Classes.holidays");
  const tErrors = useTranslations("Classes.errors");
  const locale = useLocale();
  const [step, setStep] = useState<Step>({ kind: "calendar" });
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  const error = failure?.text ?? null;
  const setError = (text: string | null) => setFailure(text === null ? null : { text });
  const [dateError, setDateError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, startTransition] = useTransition();

  const byDate = useMemo(() => new Map(holidays.map((holiday) => [holiday.date, holiday])), [holidays]);
  const marked = useMemo(() => new Map(holidays.map((holiday) => [holiday.date, t("marked")])), [holidays, t]);
  const sorted = useMemo(() => [...holidays].sort((a, b) => a.date.localeCompare(b.date)), [holidays]);
  const selectedHoliday = selected ? byDate.get(selected) : undefined;

  function form(fields: Record<string, string>): FormData {
    const data = new FormData();
    data.set("locale", locale);
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  }

  function errorText(key: string): string {
    return tErrors.has(key) ? tErrors(key) : tErrors("notFound");
  }

  function backToCalendar() {
    setStep({ kind: "calendar" });
    setError(null);
    setConfirmed(false);
  }

  function reviewAdd() {
    if (!selected) return;
    setError(null);
    setDateError(null);
    startTransition(async () => {
      const result = await previewHolidayAddAction(form({ date: selected, name }));
      if (result.fieldErrors) {
        const key = result.fieldErrors.date ?? result.fieldErrors.name;
        if (result.fieldErrors.date) setDateError(errorText(result.fieldErrors.date));
        else if (key) setError(errorText(key));
        return;
      }
      if (result.error || !result.preview) {
        setError(errorText(result.error ?? "notFound"));
        return;
      }
      setStep({ kind: "add", date: selected, name, preview: result.preview });
    });
  }

  function confirmAdd(date: string, note: string) {
    setError(null);
    startTransition(async () => {
      const result = await addHolidayAction(form({ date, name: note }));
      if (!result.added) {
        const key = result.fieldErrors?.date ?? result.fieldErrors?.name ?? result.error ?? "notFound";
        setError(errorText(key));
        return;
      }
      notify("success", t("added", { count: result.added.cancelled }), {
        description: result.added.kept > 0 ? t("addedKept", { count: result.added.kept }) : undefined,
      });
      setSelected(null);
      setName("");
      backToCalendar();
    });
  }

  function reviewRemove(holiday: HolidayRow) {
    setError(null);
    setConfirmed(false);
    startTransition(async () => {
      const result = await previewHolidayRemovalAction(form({ id: holiday.id }));
      if (!result.preview) {
        setError(errorText(result.error ?? "notFound"));
        return;
      }
      setStep({ kind: "remove", holiday, preview: result.preview, conflicts: result.preview.conflicts });
    });
  }

  function confirmRemove(holiday: HolidayRow, mode: "restore" | "keep") {
    setError(null);
    startTransition(async () => {
      const result = await removeHolidayAction(
        form({ id: holiday.id, mode, confirmConflicts: confirmed ? "true" : "false" }),
      );
      if (!result.removed) {
        if (result.error === "conflictsNeedConfirmation" && result.conflicts && step.kind === "remove") {
          // A clash appeared since the preview: show it and wait for the tick.
          setStep({ ...step, conflicts: result.conflicts });
          setConfirmed(false);
        }
        setError(errorText(result.error ?? "notFound"));
        return;
      }
      const stays = result.removed.keptConflicts + result.removed.keptOther;
      notify("success", t("removed", { count: result.removed.restored }), {
        description: stays > 0 ? t("removedKept", { count: stays }) : undefined,
      });
      if (selected === holiday.date) setSelected(null);
      backToCalendar();
    });
  }

  if (step.kind === "add") {
    const { preview } = step;
    return (
      <ConfirmPanel
        title={t("addConfirmTitle", { date: formatDay(dayOf(step.date), locale) })}
        error={failure}
        actions={
          <>
            <PanelButton variant="outline" onClick={backToCalendar} disabled={pending}>
              {t("back")}
            </PanelButton>
            <PanelButton onClick={() => confirmAdd(step.date, step.name)} pending={pending}>
              {t("confirmAdd", { count: preview.cancel.length })}
            </PanelButton>
          </>
        }
      >
        <p className="text-sm text-text-secondary">{t("cancelsSessions", { count: preview.cancel.length })}</p>
        {preview.cancel.length > 0 ? <SessionList sessions={preview.cancel} /> : null}
        {preview.bookings > 0 ? (
          <FormMessage tone="info">{t("bookingsCancelled", { count: preview.bookings })}</FormMessage>
        ) : null}
        {preview.kept.length > 0 ? (
          <div className="flex flex-col gap-2">
            <FormMessage tone="warning">{t("keptStarted", { count: preview.kept.length })}</FormMessage>
            <SessionList
              sessions={preview.kept}
              badge={(session) =>
                "reason" in session ? (
                  <Badge variant="neutral">
                    {session.reason === "started" ? t("keptReasonStarted") : t("keptReasonRecords")}
                  </Badge>
                ) : null
              }
            />
          </div>
        ) : null}
      </ConfirmPanel>
    );
  }

  if (step.kind === "remove") {
    const { preview, holiday } = step;
    const date = formatDay(dayOf(holiday.date), locale);
    const warn = preview.policy === "WARN";
    const comingBack = preview.restore.length + (warn ? preview.conflicted.length : 0);
    const offered = preview.restore.length + preview.conflicted.length;
    const needsTick = warn && step.conflicts.length > 0 && !confirmed;
    const conflictedIds = new Set(preview.conflicted.map((session) => session.id));

    if (preview.past || offered === 0) {
      return (
        <ConfirmPanel
          title={t("removeTitle", { date })}
          error={failure}
          actions={
            <>
              <PanelButton variant="outline" onClick={backToCalendar} disabled={pending}>
                {t("back")}
              </PanelButton>
              <PanelButton variant="danger-solid" onClick={() => confirmRemove(holiday, "keep")} pending={pending}>
                {t("removeConfirm")}
              </PanelButton>
            </>
          }
        >
          <p className="text-sm text-text-secondary">{preview.past ? t("removePast") : t("removeNothing")}</p>
          {!preview.past && preview.keptOther > 0 ? (
            <FormMessage tone="info">{t("keptOther", { count: preview.keptOther })}</FormMessage>
          ) : null}
        </ConfirmPanel>
      );
    }

    return (
      <ConfirmPanel
        title={t("restoreTitle", { count: offered })}
        description={t("restoreDescription", { date })}
        error={failure}
        actions={
          <>
            <PanelButton variant="outline" onClick={backToCalendar} disabled={pending}>
              {t("back")}
            </PanelButton>
            <PanelButton variant="outline" onClick={() => confirmRemove(holiday, "keep")} disabled={pending}>
              {t("keepCancelled")}
            </PanelButton>
            {comingBack > 0 ? (
              <PanelButton
                onClick={() => confirmRemove(holiday, "restore")}
                pending={pending}
                disabled={needsTick}
              >
                {t("restore", { count: comingBack })}
              </PanelButton>
            ) : null}
          </>
        }
      >
        <SessionList
          sessions={[...preview.restore, ...preview.conflicted].sort(
            (a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id),
          )}
          badge={(session) =>
            conflictedIds.has(session.id) ? <Badge variant={warn ? "warning" : "danger"}>{t("clashes")}</Badge> : null
          }
        />
        <SlotConflictNotice
          idPrefix="holiday-restore"
          conflicts={step.conflicts}
          confirmed={confirmed}
          onConfirmedChange={setConfirmed}
          labels={{ confirm: t("restoreConfirm") }}
        />
        {preview.keptOther > 0 ? (
          <FormMessage tone="info">{t("keptOther", { count: preview.keptOther })}</FormMessage>
        ) : null}
        <p className="text-xs text-text-muted">{t("bookingsNotRestored")}</p>
      </ConfirmPanel>
    );
  }

  return (
    <div className="@container flex flex-col gap-3">
      {error ? <AnswerMessage answer={failure}>{error}</AnswerMessage> : null}
      <div className="grid items-start gap-3 @xl:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <div className="flex justify-center rounded-xl border border-border">
            <Calendar
              mode="single"
              value={{ from: selected, to: null }}
              onChange={(next) => {
                setSelected(next.from);
                setDateError(null);
                setError(null);
              }}
              todayIso={todayIso}
              marked={marked}
            />
          </div>

          <section className="flex flex-col gap-3 rounded-xl border border-border p-3" aria-labelledby="holiday-add-title">
            <h3 id="holiday-add-title" className="text-sm font-semibold text-text-primary">
              {t("addTitle")}
            </h3>
            {!selected ? (
              <p className="text-sm text-text-muted">{t("pickDate")}</p>
            ) : selectedHoliday ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-text-secondary">
                  {t("alreadyHoliday", { date: formatDay(dayOf(selected), locale) })}
                </p>
                <PanelButton variant="outline" onClick={() => reviewRemove(selectedHoliday)} pending={pending}>
                  {t("remove")}
                </PanelButton>
              </div>
            ) : (
              <>
                <p className="text-sm font-medium text-text-primary" aria-live="polite">
                  {formatDay(dayOf(selected), locale)}
                </p>
                {dateError ? <FormMessage>{dateError}</FormMessage> : null}
                <Field id="holiday-name" label={t("name")} optional>
                  <Input
                    id="holiday-name"
                    name="name"
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={t("namePlaceholder")}
                  />
                </Field>
                <PanelButton onClick={reviewAdd} pending={pending}>
                  {t("review")}
                </PanelButton>
              </>
            )}
          </section>
        </div>

        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="holiday-list-title">
          <h3 id="holiday-list-title" className="text-sm font-semibold text-text-primary">
            {t("listTitle")}
          </h3>
          {sorted.length === 0 ? (
            <EmptyState compact icon={<CalendarOff />} title={t("empty")} description={t("emptyHint")} />
          ) : (
            <ul className="flex flex-col gap-2">
              {sorted.map((holiday) => {
                const past = holiday.date < todayIso;
                return (
                  <li
                    key={holiday.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-xl border border-border p-3",
                      selected === holiday.date && "border-brand",
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 rounded-md text-start focus-ring"
                      onClick={() => setSelected(holiday.date)}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className={cn("text-sm font-medium", past ? "text-text-muted" : "text-text-primary")}>
                          {formatDay(dayOf(holiday.date), locale)}
                        </span>
                        {past ? <Badge variant="neutral">{t("past")}</Badge> : null}
                      </span>
                      {holiday.name ? (
                        <span className="block truncate text-xs text-text-muted">{holiday.name}</span>
                      ) : null}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="size-11 shrink-0 p-0 md:size-10"
                      aria-label={t("removeLabel", { date: formatDay(dayOf(holiday.date), locale) })}
                      disabled={pending}
                      onClick={() => reviewRemove(holiday)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** A confirmation step inside the dialog body: its question, what it touches, and its own buttons. */
function ConfirmPanel({
  title,
  description,
  error,
  actions,
  children,
}: {
  title: string;
  description?: string;
  error: { text: string } | null;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="holiday-step-title">
      <div>
        <h3 id="holiday-step-title" className="text-sm font-semibold text-text-primary">
          {title}
        </h3>
        {description ? <p className="mt-0.5 text-xs text-text-muted">{description}</p> : null}
      </div>
      {error ? <AnswerMessage answer={error}>{error.text}</AnswerMessage> : null}
      {children}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{actions}</div>
    </section>
  );
}

function PanelButton({
  variant = "default",
  pending,
  disabled,
  onClick,
  children,
}: {
  variant?: "default" | "outline" | "danger-solid";
  pending?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={variant}
      className="h-11 w-full px-4 sm:w-auto md:h-10"
      disabled={pending || disabled}
      onClick={onClick}
    >
      {pending ? <Spinner /> : null}
      {children}
    </Button>
  );
}

function SessionList<S extends HolidaySessionLine>({
  sessions,
  badge,
}: {
  sessions: S[];
  badge?: (session: S) => ReactNode;
}) {
  const t = useTranslations("Classes.holidays");
  const locale = useLocale();
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      {sessions.map((session) => (
        <li key={session.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-text-primary">{session.label}</span>
            <span className="block text-xs text-text-muted tabular-nums">
              {formatTimeRange(session.startTime, session.endTime, locale)} · {t(`kind.${session.kind}`)}
            </span>
          </span>
          {badge?.(session)}
        </li>
      ))}
    </ul>
  );
}
