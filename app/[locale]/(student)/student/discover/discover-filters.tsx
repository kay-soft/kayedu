"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { CatalogFilterFields } from "@/components/shared/catalog-filter-fields";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { CatalogPickerData } from "@/lib/catalog-picker";

export type DiscoverFilterOption = { value: string; label: string };

/**
 * System/grade/subject/day filter pills (docs/04-design-system.md §10). A plain GET
 * form — state lives in the URL, exactly like every other list filter in this
 * app (`TeacherSessionFilters`, `SessionFilters`). Subject/grade options carry
 * the global catalog id as of M13 (`CatalogSubject`/`CatalogGrade` — a single
 * id now means the same thing at every centre, docs/02-architecture.md §14),
 * with a locale-resolved label. AA4: education system, grade, then subject —
 * each subject once, and none a chosen branch does not teach there.
 * Y15 (D-Y15): a **Branch** filter first, when the page passes `branches`
 * (Discover: the accessible branches, by id; Explore: the listed ones, by slug).
 * Z16 (D-Z16 item 4): a `ListFilters` — inline from `md`, one **Filters · n**
 * button opening a bottom sheet on a phone (the four selects had filled the
 * first 375px screen).
 */
export function DiscoverFilters({
  subject,
  grade,
  system,
  allGradesValue = "",
  allSystemsValue = "",
  day,
  catalog,
  dayNames,
  allLabel,
  branch = "",
  branches,
  activeCount,
  resetHref,
}: {
  subject: string;
  grade: string;
  system: string;
  /**
   * What the grade (and, AA4, the system) filter's "All" posts. Empty — unless
   * the student's account pre-selects one (F4): an empty value drops the param,
   * which would read as "use mine" again, so "All" is the explicit `all`.
   */
  allGradesValue?: string;
  allSystemsValue?: string;
  day: string;
  catalog: CatalogPickerData;
  dayNames: string[];
  allLabel: string;
  /** Y15 — the chosen branch's value ("" = every branch). */
  branch?: string;
  /** Y15 — the Branch filter's options; omitted, no Branch filter. */
  branches?: DiscoverFilterOption[];
  /** Z16 — how many filters differ from the page's defaults; omitted, every non-empty one counts. */
  activeCount?: number;
  /** Z16 — the list without its filters (the phone sheet's Reset). */
  resetHref?: string;
}) {
  const t = useTranslations("StudentDiscover.filters");
  const count =
    activeCount ??
    [branch, subject, day, grade !== allGradesValue ? grade : "", system !== allSystemsValue ? system : ""].filter(
      (value) => value !== "",
    ).length;

  return (
    <ListFilters
      activeCount={count}
      resetHref={resetHref}
      inlineClassName={
        branches ? "grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" : "grid gap-3 md:grid-cols-2 lg:grid-cols-4"
      }
      fields={(prefix) => (
        <>
          {branches ? (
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
          ) : null}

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

          <FilterField label={t("day")} htmlFor={`${prefix}-day`}>
            <Select id={`${prefix}-day`} name="day" defaultValue={day} className="rounded-full" submitOnChange>
              <option value="">{allLabel}</option>
              {dayNames.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </Select>
          </FilterField>
        </>
      )}
    />
  );
}
