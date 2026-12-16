"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

export type FilterOption = { value: string; label: string };

/**
 * The teacher's Students filters (AA2, T39; docs/04 §5 "Filter row"): **Branch**
 * (only under All branches with more than one), **Education system** (AA4), **Grade** and **Class** — the
 * teacher's own classes, each naming its branch or workspace. URL state
 * (`?branch=`, `?system=`, `?grade=`, `?class=`), soft; a sheet on a phone (`ListFilters`).
 * The page re-checks every value against what it offered, so a class left over
 * from another branch simply filters nothing.
 */
export function TeacherStudentFilters({
  branch,
  branches,
  grade,
  grades,
  system,
  systems,
  classId,
  classes,
  resetHref,
}: {
  branch: string;
  /** Empty: one branch in view, so no Branch filter. */
  branches: FilterOption[];
  grade: string;
  grades: FilterOption[];
  system: string;
  systems: FilterOption[];
  classId: string;
  classes: FilterOption[];
  resetHref: string;
}) {
  const t = useTranslations("TeacherStudents.filters");
  const tScope = useTranslations("TeacherScope");
  const activeCount = [branch, grade, system, classId].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      fields={(prefix) => (
        <>
          {branches.length > 0 ? (
            <FilterField label={tScope("branch")} htmlFor={`${prefix}-branch`} className="md:w-52">
              <Select
                id={`${prefix}-branch`}
                name="branch"
                defaultValue={branch}
                submitOnChange
                options={[{ value: "", label: tScope("allBranches") }, ...branches]}
              />
            </FilterField>
          ) : null}
          <FilterField label={t("system")} htmlFor={`${prefix}-system`} className="md:w-52">
            <Select
              id={`${prefix}-system`}
              name="system"
              defaultValue={system}
              submitOnChange
              options={[{ value: "", label: t("allSystems") }, ...systems]}
            />
          </FilterField>
          <FilterField label={t("grade")} htmlFor={`${prefix}-grade`} className="md:w-52">
            <Select
              id={`${prefix}-grade`}
              name="grade"
              defaultValue={grade}
              submitOnChange
              options={[{ value: "", label: t("allGrades") }, ...grades]}
            />
          </FilterField>
          <FilterField label={t("class")} htmlFor={`${prefix}-class`} className="md:w-80">
            <Select
              id={`${prefix}-class`}
              name="class"
              defaultValue={classId}
              submitOnChange
              options={[{ value: "", label: t("allClasses") }, ...classes]}
            />
          </FilterField>
        </>
      )}
    />
  );
}
