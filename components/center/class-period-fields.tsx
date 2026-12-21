"use client";

import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Field, FieldGrid } from "@/components/shared/field";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import { useDraftState } from "@/lib/client/form-draft";
import { formatDayRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import type { TermOption } from "@/lib/term-options";
import { cn } from "@/lib/utils";

export type { TermOption };

export type ClassPeriodValue = {
  startDate: string;
  endDate: string;
  /** AA5 — the term these dates are ("" = typed by hand). */
  termId?: string;
};

/**
 * "Class period" (R4, docs/04-design-system.md §11.13) — the start and end
 * date every class has, in two modes:
 *
 * - **Choose a term** lists the centre's active terms; picking one COPIES
 *   its dates into the two date fields below — the start no earlier than the
 *   branch's today (`classStart`, lib/term-options.ts; AA1). The class stores
 *   the dates, so editing the term later moves no class; since AA5 the term's
 *   id is posted too (`termId`), for grouping only — it is emptied as soon as a
 *   date is edited, and the server links it only while the dates are the term's.
 * - **Custom dates** — the two shared `DatePicker`s on their own.
 *
 * The dates stay editable after a term fills them; touching either switches
 * to custom (the term no longer describes them). With no terms configured,
 * a hint links to Settings → Terms. Two segments are a segmented control,
 * not a dropdown (docs/04 §5), each a 44px target.
 */
export function ClassPeriodFields({
  idPrefix,
  terms,
  defaultValue,
  startError,
  endError,
  onChange,
  withTerms = true,
  minIso,
}: {
  idPrefix: string;
  terms: TermOption[];
  defaultValue: ClassPeriodValue;
  startError?: string;
  endError?: string;
  onChange?: (next: ClassPeriodValue) => void;
  /**
   * W8a (D-W38): a PERSONAL workspace has no terms and no Settings → Terms, so
   * its class form shows the two dates only — no mode control, no link.
   */
  withTerms?: boolean;
  /** AA5 — the earliest start (a teacher's request never starts in the past). */
  minIso?: string;
}) {
  const t = useTranslations("Classes.period");
  const locale = useLocale();
  const hasTerms = terms.length > 0;
  // A class already in a term opens on it — while the term still has the class's last day.
  const linkedTermShown = terms.some((term) => term.id === defaultValue.termId && term.endDate === defaultValue.endDate);
  const [mode, setMode] = useDraftState<"term" | "custom">(
    `${idPrefix}.periodMode`,
    hasTerms && (!defaultValue.startDate || linkedTermShown) ? "term" : "custom",
  );
  const [termId, setTermId] = useDraftState(`${idPrefix}.termId`, defaultValue.termId ?? "");
  const [dates, setDates] = useDraftState(`${idPrefix}.dates`, defaultValue);
  // Bumped when a term fills the dates, so the pickers remount on them.
  const [fillCount, setFillCount] = useState(0);

  function update(next: ClassPeriodValue) {
    setDates(next);
    onChange?.(next);
  }

  function pickTerm(id: string) {
    setTermId(id);
    const term = terms.find((row) => row.id === id);
    if (!term) return;
    update({ startDate: term.classStart, endDate: term.endDate, termId: id });
    setFillCount((count) => count + 1);
  }

  function editDate(field: keyof ClassPeriodValue, value: string) {
    update({ ...dates, [field]: value, termId: "" });
    if (termId) {
      setTermId("");
      setMode("custom");
    }
  }

  const label = (term: TermOption) =>
    `${term.name} · ${formatDayRange(
      new Date(`${term.startDate}T00:00:00.000Z`),
      new Date(`${term.endDate}T00:00:00.000Z`),
      locale,
    )}`;

  return (
    <div className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border p-3">
      {withTerms ? <input type="hidden" name="termId" value={termId} /> : null}
      {/* Title and mode control side by side only when the card is 28rem wide
          (a container query, Y4): the card is half a dialog, and the segments had
          wrapped inside their track. */}
      <div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
        <p className="flex items-center gap-2 text-sm font-medium text-text-primary">
          <CalendarRange className="size-4 text-text-muted" aria-hidden />
          {t("title")}
        </p>
        {withTerms ? (
        <div
          role="group"
          aria-label={t("modeLabel")}
          className="flex h-11 md:h-10 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-surface-subtle p-0.5"
        >
          {(["term", "custom"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              disabled={value === "term" && !hasTerms}
              onClick={() => setMode(value)}
              className={cn(
                "flex h-full min-w-11 flex-1 items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap",
                "transition-ui focus-ring disabled:cursor-not-allowed disabled:opacity-50",
                mode === value
                  ? "bg-surface text-text-primary shadow-card"
                  : "text-text-secondary hover:bg-surface-hover hover:text-text-primary active:bg-surface-active",
              )}
            >
              {value === "term" ? t("modeTerm") : t("modeCustom")}
            </button>
          ))}
        </div>
        ) : null}
      </div>

      {!withTerms ? null : !hasTerms ? (
        <p className="text-xs text-text-muted">
          {t.rich("noTerms", {
            link: (chunks) => (
              <Link href={ROUTES.centerSettingsTerms} className="font-medium text-brand hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : mode === "term" ? (
        <Field id={`${idPrefix}-term`} label={t("term")} hint={t("termHint")}>
          <Select id={`${idPrefix}-term`} value={termId} onValueChange={pickTerm}>
            <option value="" disabled>
              {t("termPlaceholder")}
            </option>
            {terms.map((term) => (
              <option key={term.id} value={term.id}>
                {label(term)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      <FieldGrid>
        <Field id={`${idPrefix}-startDate`} label={t("startDate")} error={startError}>
          <DatePicker
            key={`start-${fillCount}`}
            id={`${idPrefix}-startDate`}
            name="startDate"
            defaultValue={dates.startDate}
            minIso={minIso}
            required
            onValueChange={(value) => editDate("startDate", value)}
            aria-invalid={startError ? true : undefined}
          />
        </Field>
        <Field id={`${idPrefix}-endDate`} label={t("endDate")} error={endError}>
          <DatePicker
            key={`end-${fillCount}`}
            id={`${idPrefix}-endDate`}
            name="endDate"
            defaultValue={dates.endDate}
            minIso={minIso}
            required
            onValueChange={(value) => editDate("endDate", value)}
            aria-invalid={endError ? true : undefined}
          />
        </Field>
      </FieldGrid>
      <p className="text-xs text-text-muted">{t("hint")}</p>
    </div>
  );
}
