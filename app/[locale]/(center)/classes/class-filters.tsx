"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { SelectOption } from "@/components/center/class-fields";
import { GradeSubjectFilterFields } from "@/components/shared/grade-subject-filter";
import type { CatalogOption, CatalogSubjectOption } from "@/lib/catalog-picker";

/**
 * The classes dashboard's filters (spec §4.1 item 3 "filterable dashboard").
 * Filter state lives in the URL (soft, T4), and changing a select re-submits
 * immediately so there is no separate "Apply" step. Grade comes before subject
 * and narrows it (U3, `GradeSubjectFilterFields`).
 *
 * Z17 (D-Z17): a `ListFilters` — the three selects inline from `md`, one
 * **Filters · n** button opening a bottom sheet on a phone (docs/04 §17.6).
 */
export function ClassFilters({
  teacherId,
  subjectId,
  gradeId,
  teachers,
  subjects,
  grades,
  allLabel,
  resetHref,
}: {
  teacherId: string;
  subjectId: string;
  gradeId: string;
  teachers: SelectOption[];
  subjects: CatalogSubjectOption[];
  grades: CatalogOption[];
  allLabel: string;
  resetHref: string;
}) {
  const t = useTranslations("Classes.filters");
  const activeCount = [teacherId, subjectId, gradeId].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      inlineClassName="grid gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))_auto] md:items-end"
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

          <GradeSubjectFilterFields
            idPrefix={prefix}
            gradeId={gradeId}
            subjectId={subjectId}
            grades={grades}
            subjects={subjects}
            allLabel={allLabel}
            gradeLabel={t("grade")}
            subjectLabel={t("subject")}
          />
        </>
      )}
    />
  );
}
