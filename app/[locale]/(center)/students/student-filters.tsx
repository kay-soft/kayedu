"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { ListStatus } from "@/lib/db/people-filters";

export type FilterOption = { value: string; label: string };

/**
 * The Students list's filters (Y7, D-Y07): **Status** (Active by default,
 * Inactive, All), **Education system** (AA4) and **Grade** (the branch's own,
 * matched against what it has on file only — never a past grade or the
 * account's) and **Guardian consent** (GO1: all, or Consent missing). ADD7
 * (decision 8): **Teacher** (of a class they are in now), **Class** and
 * **Private students**, shown only where the branch has one. URL state
 * (`?status=`, `?system=`, `?grade=`, `?consent=`, `?teacher=`, `?class=`,
 * `?private=`), soft (T4); a sheet on a phone (`ListFilters`).
 * "Grade differs from account" is not here: it is the header's toggle chip.
 */
export function StudentFilters({
  status,
  grade,
  grades,
  system,
  systems,
  consentMissing,
  teacher,
  teachers,
  classGroup,
  classes,
  privateOnly,
  hasPrivate,
  resetHref,
}: {
  status: ListStatus;
  grade: string;
  grades: FilterOption[];
  system: string;
  systems: FilterOption[];
  /** GO1 (D-GO1-7): only students whose guardian's consent is needed and not received. */
  consentMissing: boolean;
  teacher: string;
  teachers: FilterOption[];
  classGroup: string;
  /** The chosen teacher's own, when there is one. */
  classes: FilterOption[];
  privateOnly: boolean;
  /** This branch has a private student: without one there is nothing to filter. */
  hasPrivate: boolean;
  resetHref: string;
}) {
  const t = useTranslations("People.listFilters");
  const activeCount = [status !== "active", grade, system, consentMissing, teacher, classGroup, privateOnly].filter(Boolean).length;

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
          <FilterField label={t("system")} htmlFor={`${prefix}-system`} className="md:min-w-52">
            <Select id={`${prefix}-system`} name="system" defaultValue={system} submitOnChange>
              <option value="">{t("allSystems")}</option>
              {systems.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("grade")} htmlFor={`${prefix}-grade`} className="md:min-w-56">
            <Select id={`${prefix}-grade`} name="grade" defaultValue={grade} submitOnChange>
              <option value="">{t("allGrades")}</option>
              {grades.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("consent")} htmlFor={`${prefix}-consent`} className="md:min-w-44">
            <Select id={`${prefix}-consent`} name="consent" defaultValue={consentMissing ? "missing" : ""} submitOnChange>
              <option value="">{t("consentAny")}</option>
              <option value="missing">{t("consentMissing")}</option>
            </Select>
          </FilterField>
          {teachers.length > 0 ? (
            <FilterField label={t("teacher")} htmlFor={`${prefix}-teacher`} className="md:min-w-52">
              <Select id={`${prefix}-teacher`} name="teacher" defaultValue={teacher} submitOnChange>
                <option value="">{t("allTeachers")}</option>
                {teachers.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FilterField>
          ) : null}
          {classes.length > 0 ? (
            <FilterField label={t("class")} htmlFor={`${prefix}-class`} className="md:min-w-56">
              <Select id={`${prefix}-class`} name="class" defaultValue={classGroup} submitOnChange>
                <option value="">{t("allClasses")}</option>
                {classes.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FilterField>
          ) : null}
          {hasPrivate || privateOnly ? (
            <FilterField label={t("private")} htmlFor={`${prefix}-private`} className="md:min-w-44">
              <Select id={`${prefix}-private`} name="private" defaultValue={privateOnly ? "1" : ""} submitOnChange>
                <option value="">{t("privateAny")}</option>
                <option value="1">{t("privateOnly")}</option>
              </Select>
            </FilterField>
          ) : null}
        </>
      )}
    />
  );
}
