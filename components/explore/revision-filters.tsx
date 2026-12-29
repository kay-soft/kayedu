"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { CatalogFilterFields } from "@/components/shared/catalog-filter-fields";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import type { CatalogPickerData } from "@/lib/catalog-picker";

export type RevisionFilterOption = { value: string; label: string };

/**
 * The Revisions tab's filters (Y16, D-Y16; docs/04 §11.47) on Discover and
 * Explore: **Branch**, education system → grade → subject (the global catalog,
 * as the class filters), and **Date** (one day; cleared = every upcoming day). A plain GET
 * form on the URL like every filter row; the hidden `view` keeps the tab.
 * Z16 (D-Z16 item 4): a `ListFilters` — one **Filters · n** button and a
 * bottom sheet on a phone.
 */
export function RevisionFilters({
  branch,
  branches,
  grade,
  subject,
  system,
  allGradesValue = "",
  allSystemsValue = "",
  date,
  catalog,
  allLabel,
  todayIso,
  resetHref,
}: {
  branch: string;
  branches: RevisionFilterOption[];
  grade: string;
  subject: string;
  system: string;
  /** BUG3 — what "All" posts where the student's account pre-selects one (`lib/own-study-filter.ts`). */
  allGradesValue?: string;
  allSystemsValue?: string;
  /** "YYYY-MM-DD" or "". */
  date: string;
  catalog: CatalogPickerData;
  allLabel: string;
  todayIso: string;
  /** Z16 — the Revisions tab without its filters (the phone sheet's Reset). */
  resetHref?: string;
}) {
  const t = useTranslations("Revisions.filters");
  const activeCount = [
    branch,
    system !== allSystemsValue ? system : "",
    grade !== allGradesValue ? grade : "",
    subject,
    date,
  ].filter((value) => value !== "").length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      inlineClassName="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      fields={(prefix) => (
        <>
          <input type="hidden" name="view" value="revisions" />
          <FilterField label={t("branch")} htmlFor={`${prefix}-branch`}>
            <Select id={`${prefix}-branch`} name="branch" defaultValue={branch} className="rounded-full" submitOnChange>
              <option value="">{allLabel}</option>
              {branches.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>

          <CatalogFilterFields
            idPrefix={prefix}
            systemParam="system"
            gradeParam="grade"
            subjectParam="subject"
            educationSystemId={system}
            gradeId={grade}
            subjectId={subject}
            systems={catalog.systems}
            grades={catalog.grades}
            subjects={catalog.subjects}
            allLabel={allLabel}
            allSystemsValue={allSystemsValue}
            allGradesValue={allGradesValue}
            selectClassName="rounded-full"
          />

          <FilterField label={t("date")} htmlFor={`${prefix}-date`}>
            <DatePicker
              id={`${prefix}-date`}
              name="date"
              defaultValue={date}
              todayIso={todayIso}
              clearable
              submitOnChange
              placeholder={t("anyDate")}
            />
          </FilterField>
        </>
      )}
    />
  );
}
