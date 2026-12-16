"use client";

import { useTranslations } from "next-intl";

import { FilterBar, FilterField } from "@/components/shared/filter-bar";
import { Select } from "@/components/ui/select";

export type GradeChoice = { value: string; label: string };

/**
 * Step 1 — the From grade, the To grade it leads to, and (AA4) optionally one
 * education system (docs/04 §11.23): grades are shared by every system, and the
 * systems end their years at different times, so a branch promotes one at a time.
 * Plain URL state through the one shared filter form: picking From puts
 * `?from=` in the address bar (soft, T4), the page reads it, and Back undoes
 * it. **Y7 (D-Y07): To is not a choice** — it is the From grade's next grade
 * in the catalog order, shown read-only beside it ("—" until a From grade is
 * picked, or when there is none).
 */
export function PromoteSelectors({
  from,
  toLabel,
  fromGrades,
  system,
  systems,
}: {
  from: string;
  /** The next grade's name, or null (no From yet, or no next grade). */
  toLabel: string | null;
  fromGrades: GradeChoice[];
  system: string;
  systems: GradeChoice[];
}) {
  const t = useTranslations("Students.promote");

  return (
    <FilterBar className="sm:items-end">
      <FilterField label={t("from")} htmlFor="promote-from" className="sm:min-w-56">
        <Select id="promote-from" name="from" defaultValue={from} placeholder={t("chooseGrade")} required submitOnChange>
          {fromGrades.map((grade) => (
            <option key={grade.value} value={grade.value}>
              {grade.label}
            </option>
          ))}
        </Select>
      </FilterField>
      <FilterField label={t("to")} htmlFor="promote-to" className="sm:min-w-56">
        {/* Read-only on purpose: an <output> the label names, not a disabled select. */}
        <output
          id="promote-to"
          aria-live="polite"
          className="flex h-11 min-w-0 items-center rounded-lg border border-border bg-surface-subtle px-3 text-sm text-text-primary"
        >
          <span className="truncate">{toLabel ?? "—"}</span>
        </output>
      </FilterField>
      <FilterField label={t("system")} htmlFor="promote-system" className="sm:min-w-56">
        <Select id="promote-system" name="system" defaultValue={system} submitOnChange>
          <option value="">{t("allSystems")}</option>
          {systems.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FilterField>
      <p className="text-xs text-text-secondary sm:basis-full">{t("toFixedHint")}</p>
    </FilterBar>
  );
}
