"use client";

import { useTranslations } from "next-intl";

import type { FilterOption } from "@/app/[locale]/(teacher)/teacher/students/student-filters";
import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

/** **Branch** and **Class** on My private students (ADD7), in the address like every list's. A filter with nothing to choose is not drawn. */
export function OwnContactFilters({
  branch,
  branches,
  classId,
  classes,
  resetHref,
}: {
  branch: string;
  branches: FilterOption[];
  classId: string;
  classes: FilterOption[];
  resetHref: string;
}) {
  const t = useTranslations("OwnStudents.filters");
  if (branches.length < 2 && classes.length === 0) return null;
  return (
    <ListFilters
      activeCount={[branch, classId].filter(Boolean).length}
      resetHref={resetHref}
      fields={(prefix) => (
        <>
          {branches.length > 1 ? (
            <FilterField label={t("branch")} htmlFor={`${prefix}-branch`} className="md:w-56">
              <Select id={`${prefix}-branch`} name="branch" defaultValue={branch} submitOnChange options={[{ value: "", label: t("allBranches") }, ...branches]} />
            </FilterField>
          ) : null}
          {classes.length > 0 ? (
            <FilterField label={t("class")} htmlFor={`${prefix}-class`} className="md:w-80">
              <Select id={`${prefix}-class`} name="class" defaultValue={classId} submitOnChange options={[{ value: "", label: t("allClasses") }, ...classes]} />
            </FilterField>
          ) : null}
        </>
      )}
    />
  );
}
