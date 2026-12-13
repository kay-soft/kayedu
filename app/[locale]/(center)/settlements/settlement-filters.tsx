"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { DateFilter, type DateFilterValue } from "@/components/shared/date-filter";
import { FilterBar, FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { useUrlFilters } from "@/components/shared/url-filters";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SETTLEMENT_PRESETS } from "@/lib/validation/settlements";

/**
 * The day view's filters (Y12, D-Y12 items 1 and 4): **the shared date
 * filter** (docs/04 §11.7) with the page's presets — Today, Yesterday, the
 * last 7 and 30 days — plus a specific day or a range from its calendar; the
 * Teacher filter; and **Not settled only**. Every change is a soft
 * navigation (`FilterBar`). The switch posts no field of the form: it moves
 * `held` itself and clears the period, so each mode opens on its own default
 * (Today, or the last 30 days) and the teacher filter is kept.
 */
export function SettlementFilters({
  dateFilter,
  todayIso,
  resetHref,
  teacherId,
  teachers,
  heldOnly,
}: {
  dateFilter: DateFilterValue;
  todayIso: string;
  resetHref: string;
  teacherId: string;
  teachers: { value: string; label: string }[];
  heldOnly: boolean;
}) {
  const t = useTranslations("Settlements");

  // Z17 (D-Z17): the date stays in view at every width; the teacher and
  // "Not settled only" are a `ListFilters` — inline from `md`, one
  // **Filters · n** button opening a bottom sheet on a phone (docs/04 §17.6).
  return (
    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end md:gap-x-3 md:gap-y-4">
      <FilterBar>
        <DateFilter
          value={dateFilter}
          todayIso={todayIso}
          resetHref={resetHref}
          presets={SETTLEMENT_PRESETS.map((kind) => ({ kind, label: t(`presets.${kind}`) }))}
        />
      </FilterBar>

      <ListFilters
        activeCount={(teacherId ? 1 : 0) + (heldOnly ? 1 : 0)}
        resetHref={resetHref}
        fields={(prefix) => (
          <>
            <FilterField label={t("filters.teacher")} htmlFor={`${prefix}-teacher`} className="md:w-56">
              <Select id={`${prefix}-teacher`} name="teacher" defaultValue={teacherId} submitOnChange>
                <option value="">{t("filters.allTeachers")}</option>
                {teachers.map((teacher) => (
                  <option key={teacher.value} value={teacher.value}>
                    {teacher.label}
                  </option>
                ))}
              </Select>
            </FilterField>

            <HeldOnlySwitch heldOnly={heldOnly} label={t("filters.heldOnly")} />
          </>
        )}
      />
    </div>
  );
}

function HeldOnlySwitch({ heldOnly, label }: { heldOnly: boolean; label: string }) {
  const filters = useUrlFilters();
  // Optimistic: the switch moves at once; the server's value wins on arrival.
  const [checked, setChecked] = useState(heldOnly);
  const [seen, setSeen] = useState(heldOnly);
  if (seen !== heldOnly) {
    setSeen(heldOnly);
    setChecked(heldOnly);
  }
  return (
    <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm text-text-primary">
      <Switch
        checked={checked}
        onCheckedChange={(next) => {
          setChecked(next);
          filters.update([
            ["held", next ? "1" : ""],
            ["range", ""],
            ["date", ""],
            ["from", ""],
            ["to", ""],
          ]);
        }}
      />
      {label}
    </label>
  );
}
