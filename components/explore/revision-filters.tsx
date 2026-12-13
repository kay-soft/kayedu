"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { GradeSubjectFilterFields } from "@/components/shared/grade-subject-filter";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import type { CatalogSubjectOption } from "@/lib/catalog-picker";

export type RevisionFilterOption = { value: string; label: string };

/**
 * The Revisions tab's filters (Y16, D-Y16; docs/04 §11.47) on Discover and
 * Explore: **Branch**, grade → subject (the global catalog, as the class
 * filters), and **Date** (one day; cleared = every upcoming day). A plain GET
 * form on the URL like every filter row; the hidden `view` keeps the tab.
 * Z16 (D-Z16 item 4): a `ListFilters` — one **Filters · n** button and a
 * bottom sheet on a phone.
 */
export function RevisionFilters({
  branch,
  branches,
  grade,
  subject,
  date,
  grades,
  subjects,
  allLabel,
  todayIso,
  resetHref,
}: {
  branch: string;
  branches: RevisionFilterOption[];
  grade: string;
  subject: string;
  /** "YYYY-MM-DD" or "". */
  date: string;
  grades: RevisionFilterOption[];
  subjects: CatalogSubjectOption[];
  allLabel: string;
  todayIso: string;
  /** Z16 — the Revisions tab without its filters (the phone sheet's Reset). */
  resetHref?: string;
}) {
  const t = useTranslations("Revisions.filters");
  const activeCount = [branch, grade, subject, date].filter((value) => value !== "").length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      inlineClassName="grid gap-3 md:grid-cols-2 lg:grid-cols-4"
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

          <GradeSubjectFilterFields
            idPrefix={prefix}
            gradeParam="grade"
            subjectParam="subject"
            gradeId={grade}
            subjectId={subject}
            grades={grades}
            subjects={subjects}
            allLabel={allLabel}
            gradeLabel={t("grade")}
            subjectLabel={t("subject")}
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
