"use client";

import { useTranslations } from "next-intl";

import { DateFilter, type DateFilterValue } from "@/components/shared/date-filter";
import { FilterBar, FilterField } from "@/components/shared/filter-bar";
import { CatalogFilterFields } from "@/components/shared/catalog-filter-fields";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { CatalogPickerData } from "@/lib/catalog-picker";

export type SelectOption = { value: string; label: string };

/**
 * Today's Sessions dashboard filters (spec §4.1 item 7 "filterable...by
 * date/week/month, teacher, subject, class, status"). Filter state lives in
 * the URL, and changing any control re-submits immediately, matching
 * `ClassFilters`. The date portion is the one shared `DateFilter` component
 * (M18, docs/04 §11.7) every other date-filtered screen in the app also
 * renders.
 *
 * Z17 (D-Z17): the date stays in view at every width — it is what the desk
 * changes most — and the selects (AA4: the education system and the grade
 * joined them) are a `ListFilters`:
 * inline from `md`, one **Filters · n** button opening a bottom sheet on a
 * phone (docs/04 §17.6). Two soft forms; each keeps the other's params
 * (`mergeFilterParams`), and the sheet's Reset keeps the chosen dates.
 */
export function SessionFilters({
  dateFilter,
  todayIso,
  resetHref,
  teacherId,
  subjectId,
  gradeId,
  educationSystemId,
  classGroupId,
  status,
  teachers,
  catalog,
  classes,
  allLabel,
}: {
  dateFilter: DateFilterValue;
  todayIso: string;
  resetHref: string;
  teacherId: string;
  subjectId: string;
  gradeId: string;
  educationSystemId: string;
  classGroupId: string;
  status: string;
  teachers: SelectOption[];
  catalog: CatalogPickerData;
  classes: SelectOption[];
  allLabel: string;
}) {
  const t = useTranslations("Sessions.filters");
  const tStatus = useTranslations("Sessions.status");
  const activeCount = [status, teacherId, subjectId, gradeId, educationSystemId, classGroupId].filter(Boolean).length;

  // Reset clears the selects, not the dates the desk is looking at.
  const keepDates = new URLSearchParams();
  for (const [key, value] of Object.entries(dateFilter)) if (value) keepDates.set(key, value);
  const selectsResetHref = keepDates.toString() ? `${resetHref}?${keepDates.toString()}` : resetHref;

  const select = (prefix: string, name: string, label: string, value: string, options: SelectOption[]) => (
    <FilterField label={label} htmlFor={`${prefix}-${name}`}>
      <Select id={`${prefix}-${name}`} name={name} defaultValue={value} submitOnChange>
        <option value="">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FilterField>
  );

  return (
    <div className="flex flex-col gap-3 md:gap-4">
      <FilterBar>
        <DateFilter value={dateFilter} todayIso={todayIso} resetHref={resetHref} />
      </FilterBar>

      <ListFilters
        activeCount={activeCount}
        resetHref={selectsResetHref}
        inlineClassName="grid gap-3 md:grid-cols-2 md:items-end lg:grid-cols-3"
        fields={(prefix) => (
          <>
            {select(
              prefix,
              "status",
              t("status"),
              status,
              (["SCHEDULED", "LIVE", "COMPLETED", "CANCELLED"] as const).map((value) => ({ value, label: tStatus(value) })),
            )}
            {select(prefix, "teacherId", t("teacher"), teacherId, teachers)}
            <CatalogFilterFields
              idPrefix={prefix}
              educationSystemId={educationSystemId}
              gradeId={gradeId}
              subjectId={subjectId}
              systems={catalog.systems}
              grades={catalog.grades}
              subjects={catalog.subjects}
              allLabel={allLabel}
            />
            {select(prefix, "classGroupId", t("class"), classGroupId, classes)}
          </>
        )}
      />
    </div>
  );
}
