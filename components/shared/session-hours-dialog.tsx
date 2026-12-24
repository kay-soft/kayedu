"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { TimeRangeFields } from "@/components/center/time-range-fields";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { TimePicker } from "@/components/ui/time-picker";
import { formatTime } from "@/lib/format";
import { parseEgpToPiastres, piastresToInputValue } from "@/lib/money";
import type { BusyInterval } from "@/lib/scheduling";
import { overtimeEnd, sameHours, sessionHoursError, type SessionCut, type SessionHoursView } from "@/lib/session-hours";
import { cn } from "@/lib/utils";

/** What is in the dialog's date and time fields. */
export type SessionHoursDraft = { date: string; startTime: string; endTime: string };

/** The dialog opens on the session's own hours — or, for Overtime, an hour past its end. */
export function initialHoursDraft(session: SessionHoursView, mode: "hours" | "overtime"): SessionHoursDraft {
  return {
    date: session.date,
    startTime: session.startTime,
    endTime: mode === "overtime" ? overtimeEnd(session.endTime) : session.endTime,
  };
}

/** Errors the dialog already shows in its own words. */
const SHOWN_ELSEWHERE = new Set(["conflict", "conflictsNeedConfirmation", "isReschedule"]);

/** A cut as typed → what the server will read, or null when it is not a cut yet. */
function typedCut(type: SessionCut["type"], value: string): number | null {
  if (type === "FIXED") return parseEgpToPiastres(value);
  return /^\d{1,3}$/.test(value.trim()) ? Number(value) : null;
}

/**
 * **Change hours / Overtime** (AA6, T17, T21; docs/04 §11.15) — one dialog for
 * the session page, the reception desk and a teacher's own workspace. It
 * imports no Server Action (like `components/shared/slot-conflicts.tsx`), so a
 * workspace never reaches a branch's: each caller owns the draft, its action
 * and its conflict notice, and passes them in.
 *
 * - Once the session is live only its end is asked for; before that, the date
 *   shows too, because another date — or a start more than two hours away — is
 *   **a reschedule**, which the dialog says and offers to open.
 * - **The branch cut** (`session.cut`; null in a workspace) is posted only when
 *   it was changed, so new hours never freeze a class's cut onto the session.
 * - **Payments already on the session**, when its hours change: a red panel
 *   with two choices, *Keep* chosen to begin with. *Void all* needs a reason
 *   and turns the footer's button red.
 *
 * Nothing about money is worked out here (CLAUDE.md rule 3); the server checks
 * every rule again.
 */
export function SessionHoursDialog({
  open,
  onOpenChange,
  mode,
  session,
  draft,
  onDraftChange,
  formAction,
  pending,
  hiddenFields,
  errorText,
  error,
  fieldErrors = {},
  busy,
  conflictNotice,
  conflictsBlocked,
  onReschedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "hours" | "overtime";
  session: SessionHoursView;
  draft: SessionHoursDraft;
  onDraftChange: (draft: SessionHoursDraft) => void;
  formAction: (formData: FormData) => void;
  pending: boolean;
  /** The caller's own ids (the locale, the workspace …) — the session's id and date are added here. */
  hiddenFields: ReactNode;
  /** The caller's translation of an error key. */
  errorText: (key: string) => string | undefined;
  error?: string;
  fieldErrors?: Record<string, string>;
  /** Busy windows of the day, marked in the pickers (a branch only). */
  busy?: readonly BusyInterval[];
  conflictNotice: ReactNode;
  conflictsBlocked: boolean;
  /** Opens Reschedule on what was typed; absent where there is none. */
  onReschedule?: (draft: SessionHoursDraft) => void;
}) {
  const t = useTranslations("Sessions.hours");
  const tFields = useTranslations("Sessions.lifecycle.fields");
  const tClasses = useTranslations("Classes.fields");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();

  const { cut } = session;
  const [cutType, setCutType] = useState<SessionCut["type"]>(cut?.type ?? "FIXED");
  const [cutValue, setCutValue] = useState(
    cut ? (cut.type === "FIXED" ? piastresToInputValue(cut.value) : String(cut.value)) : "",
  );
  const [choice, setChoice] = useState<"keep" | "void">("keep");
  const [reason, setReason] = useState("");

  const id = `session-hours-${session.sessionId}`;
  const hoursChanged = !sameHours(session, draft);
  const refused = hoursChanged ? sessionHoursError(session, draft, session.live) : null;
  const isReschedule = draft.date !== session.date || refused === "isReschedule";
  // The server may say so too — the session moved since this page was read — but
  // that answer is about what was sent, so it never holds the button down.
  const saysReschedule = isReschedule || error === "isReschedule";
  const cutChanged = cut !== null && (cutType !== cut.type || typedCut(cutType, cutValue) !== cut.value);
  const cutLocked = session.activePayments > 0 && !session.canVoid;
  const asksAboutPayments = hoursChanged && !isReschedule && session.activePayments > 0;
  const voidsAll = asksAboutPayments && choice === "void";
  // React 19 resets this `<form action>` after every answer, and a reset puts each radio back to
  // how it was first drawn (Keep). After a refused save, a retry with nothing touched posted
  // "keep" under a dialog that said Void all (AA-FINAL). Keep the native radios equal to the
  // choice shown: layout effects run after React's reset.
  const choiceInputs = useRef(new Map<string, HTMLInputElement>());
  useLayoutEffect(() => {
    for (const [option, input] of choiceInputs.current) {
      input.defaultChecked = option === choice;
      input.checked = option === choice;
    }
  }, [choice, asksAboutPayments]);

  const fieldError = (name: string) => (fieldErrors[name] ? errorText(fieldErrors[name]) : undefined);
  const timeError =
    refused === "sessionTooLong" ? errorText("sessionTooLong") : (fieldError("startTime") ?? fieldError("endTime"));

  const overtime = mode === "overtime";
  const description = overtime
    ? cut
      ? t("overtimeDescription")
      : t("overtimeDescriptionHoursOnly")
    : cut
      ? t("description")
      : t("descriptionHoursOnly");

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={overtime ? t("overtimeTitle") : t("title")}
      description={description}
      formProps={{ action: formAction, noValidate: true }}
      cancelLabel={tCommon("cancel")}
      submitLabel={voidsAll ? t("saveVoid") : t("save")}
      submitVariant={voidsAll ? "destructive" : "default"}
      submitPending={pending}
      submitDisabled={
        conflictsBlocked ||
        isReschedule ||
        refused !== null ||
        (!hoursChanged && !cutChanged) ||
        (voidsAll && reason.trim() === "")
      }
    >
      {hiddenFields}
      <input type="hidden" name="sessionId" value={session.sessionId} />

      <div className="flex flex-col gap-3">
        {error && !SHOWN_ELSEWHERE.has(error) ? <FormMessage>{errorText(error)}</FormMessage> : null}

        {session.live ? (
          <>
            <input type="hidden" name="startTime" value={session.startTime} />
            <p className="text-sm text-text-secondary">{t("liveNote")}</p>
            <FieldGrid>
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-sm font-medium text-text-primary">{tFields("startTime")}</p>
                <p className="flex min-h-11 items-center text-sm tabular-nums text-text-secondary md:min-h-10">
                  {formatTime(session.startTime, locale)}
                </p>
              </div>
              <Field id={`${id}-end`} label={tFields("endTime")} error={timeError}>
                <TimePicker
                  id={`${id}-end`}
                  name="endTime"
                  value={draft.endTime}
                  onValueChange={(endTime) => onDraftChange({ ...draft, endTime })}
                  busy={busy}
                  busyEdge="end"
                  busyFrom={session.startTime}
                  required
                  aria-invalid={timeError ? true : undefined}
                />
              </Field>
            </FieldGrid>
          </>
        ) : (
          <FieldGrid cols={3}>
            <Field id={`${id}-date`} label={tFields("date")}>
              <DatePicker
                id={`${id}-date`}
                name="date"
                defaultValue={draft.date}
                onValueChange={(date) => onDraftChange({ ...draft, date })}
                required
              />
            </Field>
            <TimeRangeFields
              idPrefix={id}
              startLabel={tFields("startTime")}
              endLabel={tFields("endTime")}
              start={draft.startTime}
              end={draft.endTime}
              onChange={({ start, end }) => onDraftChange({ ...draft, startTime: start, endTime: end })}
              error={timeError}
              busy={busy}
              required
              className="@lg:col-span-2"
            />
          </FieldGrid>
        )}

        {saysReschedule ? (
          <div className="flex flex-col gap-2">
            <FormMessage tone="warning">{t("isReschedule")}</FormMessage>
            {onReschedule ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full px-4 sm:w-fit md:h-10"
                onClick={() => onReschedule(draft)}
              >
                <CalendarClock className="size-4" aria-hidden />
                {t("openReschedule")}
              </Button>
            ) : null}
          </div>
        ) : null}

        {cut ? (
          <fieldset className="flex min-w-0 flex-col gap-2" disabled={cutLocked}>
            <legend className="mb-1 text-sm font-semibold text-text-primary">{t("cutTitle")}</legend>
            <FieldGrid>
              <Field id={`${id}-cut-type`} label={tClasses("shareType")}>
                <Select
                  id={`${id}-cut-type`}
                  name={cutChanged ? "centerShareType" : undefined}
                  value={cutType}
                  onValueChange={(next) => setCutType(next === "PERCENTAGE" ? "PERCENTAGE" : "FIXED")}
                  disabled={cutLocked}
                >
                  <option value="FIXED">{tClasses("fixed")}</option>
                  <option value="PERCENTAGE">{tClasses("percentage")}</option>
                </Select>
              </Field>
              <Field
                id={`${id}-cut-value`}
                label={cutType === "FIXED" ? tClasses("shareValueEgp") : tClasses("shareValuePct")}
                error={fieldError("shareValue")}
              >
                <Input
                  id={`${id}-cut-value`}
                  name={cutChanged ? "shareValue" : undefined}
                  type="number"
                  dir="ltr"
                  inputMode="decimal"
                  min={0}
                  {...(cutType === "FIXED" ? { step: "0.01" } : { step: 1, max: 100 })}
                  value={cutValue}
                  onChange={(event) => setCutValue(event.target.value)}
                  disabled={cutLocked}
                />
              </Field>
            </FieldGrid>
            <p className="text-xs text-text-secondary">{cutLocked ? t("cutNeedsVoid") : t("cutHint")}</p>
            {cutChanged && session.activePayments > 0 && !voidsAll ? (
              <FormMessage tone="info">{t("cutResplit", { count: session.activePayments })}</FormMessage>
            ) : null}
          </fieldset>
        ) : null}

        {asksAboutPayments ? (
          <fieldset
            data-payments-choice
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-danger/30 bg-danger-bg p-3"
          >
            <legend className="sr-only">{t("paymentsQuestion")}</legend>
            <p role="alert" className="text-sm font-medium text-danger-fg">
              {t("paymentsTitle", { count: session.activePayments })} {t("paymentsQuestion")}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["keep", "void"] as const).map((option) => {
                const unavailable = option === "void" && !session.canVoid;
                return (
                  <label
                    key={option}
                    className={cn(
                      "flex min-h-11 items-start gap-2 rounded-lg border bg-surface p-3 transition-ui focus-within:ring-2 focus-within:ring-ring",
                      choice === option ? "border-danger" : "border-border",
                      unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-surface-hover",
                    )}
                  >
                    <input
                      type="radio"
                      name="paymentsChoice"
                      value={option}
                      checked={choice === option}
                      onChange={() => setChoice(option)}
                      ref={(input) => {
                        if (input) choiceInputs.current.set(option, input);
                        else choiceInputs.current.delete(option);
                      }}
                      disabled={unavailable}
                      className="mt-0.5 size-4 shrink-0 accent-danger"
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-text-primary">{t(option)}</span>
                      <span className="text-xs text-text-secondary">
                        {unavailable ? t("voidNotAllowed") : t(`${option}Hint`)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            {voidsAll ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-reason`}>{t("reason")}</Label>
                <Input
                  id={`${id}-reason`}
                  name="reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={200}
                  autoComplete="off"
                  aria-invalid={fieldErrors.reason ? true : undefined}
                />
                {fieldErrors.reason ? <FormMessage>{errorText(fieldErrors.reason)}</FormMessage> : null}
              </div>
            ) : null}
          </fieldset>
        ) : null}

        {conflictNotice}
      </div>
    </DialogShell>
  );
}
