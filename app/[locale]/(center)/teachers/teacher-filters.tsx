"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { FilterSwitch, ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { ListStatus } from "@/lib/db/people-filters";

export type FilterOption = { value: string; label: string };

/**
 * The Teachers list's filters (Y7, D-Y07): **Status** (Active by default,
 * Inactive, All), **Subject**, **Education system** (AA4) and **Grade** — "taught at this branch, ever":
 * any class of theirs here, inactive and deactivated ones included — and
 * **Current only** (a class that is active and has not ended). URL state
 * (`?status=`, `?subject=`, `?system=`, `?grade=`, `?current=on`), soft (T4); a sheet on
 * a phone (`ListFilters`). Only this branch's classes are ever read.
 */
export function TeacherFilters({
  status,
  subject,
  grade,
  system,
  systems,
  current,
  subjects,
  grades,
  resetHref,
}: {
  status: ListStatus;
  subject: string;
  grade: string;
  system: string;
  systems: FilterOption[];
  current: boolean;
  subjects: FilterOption[];
  grades: FilterOption[];
  resetHref: string;
}) {
  const t = useTranslations("People.listFilters");
  const activeCount = (status !== "active" ? 1 : 0) + (subject ? 1 : 0) + (grade ? 1 : 0) + (system ? 1 : 0) + (current ? 1 : 0);

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("status")} htmlFor={`${prefix}-status`} className="md:min-w-44">
            <Select id={`${prefix}-status`} name="status" defaultValue={status === "active" ? "" : status} submitOnChange>
              <option value="">{t("statusActive")}</option>
              <option value="inactive">{t("statusInactive")}</option>
              <option value="all">{t("statusAll")}</option>
            </Select>
          </FilterField>
          <FilterField label={t("taughtSubject")} htmlFor={`${prefix}-subject`} className="md:min-w-52">
            <Select id={`${prefix}-subject`} name="subject" defaultValue={subject} submitOnChange>
              <option value="">{t("allSubjects")}</option>
              {subjects.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("taughtSystem")} htmlFor={`${prefix}-system`} className="md:min-w-52">
            <Select id={`${prefix}-system`} name="system" defaultValue={system} submitOnChange>
              <option value="">{t("allSystems")}</option>
              {systems.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("taughtGrade")} htmlFor={`${prefix}-grade`} className="md:min-w-52">
            <Select id={`${prefix}-grade`} name="grade" defaultValue={grade} submitOnChange>
              <option value="">{t("allGrades")}</option>
              {grades.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterSwitch name="current" defaultChecked={current} label={t("currentOnly")} />
        </>
      )}
    />
  );
}
