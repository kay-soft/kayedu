"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { SelectOption } from "@/components/center/class-fields";
import { CatalogFilterFields } from "@/components/shared/catalog-filter-fields";
import type { CatalogPickerData } from "@/lib/catalog-picker";

/**
 * The classes dashboard's filters (spec §4.1 item 3 "filterable dashboard").
 * Filter state lives in the URL (soft, T4), and changing a select re-submits
 * immediately so there is no separate "Apply" step. Teacher, then education
 * system, grade and subject (AA4, `CatalogFilterFields`).
 *
 * Z17 (D-Z17): a `ListFilters` — the selects inline from `md`, one
 * **Filters · n** button opening a bottom sheet on a phone (docs/04 §17.6).
 */
export function ClassFilters({
  teacherId,
  subjectId,
  gradeId,
  educationSystemId,
  teachers,
  catalog,
  allLabel,
  resetHref,
}: {
  teacherId: string;
  subjectId: string;
  gradeId: string;
  educationSystemId: string;
  teachers: SelectOption[];
  catalog: CatalogPickerData;
  allLabel: string;
  resetHref: string;
}) {
  const t = useTranslations("Classes.filters");
  const activeCount = [teacherId, subjectId, gradeId, educationSystemId].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      inlineClassName="grid gap-3 md:grid-cols-2 md:items-end lg:grid-cols-4"
      fields={(prefix) => (
        <>
          <FilterField label={t("teacher")} htmlFor={`${prefix}-teacherId`}>
            <Select id={`${prefix}-teacherId`} name="teacherId" defaultValue={teacherId} submitOnChange>
              <option value="">{allLabel}</option>
              {teachers.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>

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
        </>
      )}
    />
  );
}
