"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { Select } from "@/components/ui/select";
import { subjectsOffered, type CatalogOption, type CatalogSubjectOption } from "@/lib/catalog-picker";
import { useUrlFilterSync } from "@/lib/ui/url-filter-sync";

/**
 * The education system → grade → subject trio of a GET filter bar (U3; AA4,
 * docs/04-design-system.md §5 "Catalog pickers"): wherever a list filters by
 * grade it filters by system too. Every entry is listed once; with a branch
 * chosen on Discover or Explore, a subject that branch limits leaves the list
 * for a grade or system outside its limit. A change that rules the chosen
 * subject out clears it **before** the form re-submits, so the URL never
 * carries three values that cannot match.
 *
 * The selects are controlled and re-seed from the server's values whenever
 * the URL moves without them (Back, a reset link) — the same contract
 * `Select` keeps for itself (`lib/ui/url-filter-sync.ts`). Renders the
 * `FilterField`s as siblings; the caller owns the grid. No `subjects` = a
 * list with no subject of its own (students).
 */
export function CatalogFilterFields({
  idPrefix = "filter",
  systemParam = "educationSystemId",
  gradeParam = "gradeId",
  subjectParam = "subjectId",
  educationSystemId,
  gradeId,
  subjectId = "",
  systems,
  grades,
  subjects,
  allLabel,
  allSystemsValue = "",
  allGradesValue = "",
  selectClassName,
}: {
  idPrefix?: string;
  /** The query-string names (Discover and Explore use `system` / `grade` / `subject`). */
  systemParam?: string;
  gradeParam?: string;
  subjectParam?: string;
  educationSystemId: string;
  gradeId: string;
  subjectId?: string;
  systems: CatalogOption[];
  grades: CatalogOption[];
  subjects?: CatalogSubjectOption[];
  allLabel: string;
  /** What each "All" posts (Discover's explicit `all`, F4); empty elsewhere. */
  allSystemsValue?: string;
  allGradesValue?: string;
  /** Discover's pill shape (`rounded-full`); the default control elsewhere. */
  selectClassName?: string;
}) {
  const t = useTranslations("CatalogPicker");
  const [system, setSystem] = useState(educationSystemId);
  const [grade, setGrade] = useState(gradeId);
  const [subject, setSubject] = useState(subjectId);
  const urlSync = useUrlFilterSync();
  const [seenUrlSync, setSeenUrlSync] = useState(urlSync);
  if (urlSync !== seenUrlSync) {
    setSeenUrlSync(urlSync);
    setSystem(educationSystemId);
    setGrade(gradeId);
    setSubject(subjectId);
  }

  const fitting = (nextSystem: string, nextGrade: string) =>
    subjectsOffered(
      subjects ?? [],
      nextSystem === allSystemsValue ? "" : nextSystem,
      nextGrade === allGradesValue ? "" : nextGrade,
    );
  const narrow = (nextSystem: string, nextGrade: string) => {
    if (subject && !fitting(nextSystem, nextGrade).some((option) => option.value === subject)) setSubject("");
  };

  const field = (
    param: string,
    label: string,
    value: string,
    options: CatalogOption[],
    allValue: string,
    onChange: (next: string) => void,
  ) => (
    <FilterField label={label} htmlFor={`${idPrefix}-${param}`}>
      <Select
        id={`${idPrefix}-${param}`}
        name={param}
        value={value}
        onValueChange={onChange}
        className={selectClassName}
        submitOnChange
      >
        <option value={allValue}>{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FilterField>
  );

  return (
    <>
      {field(systemParam, t("educationSystem"), system, systems, allSystemsValue, (next) => {
        setSystem(next);
        narrow(next, grade);
      })}
      {field(gradeParam, t("grade"), grade, grades, allGradesValue, (next) => {
        setGrade(next);
        narrow(system, next);
      })}
      {subjects ? field(subjectParam, t("subject"), subject, fitting(system, grade), "", setSubject) : null}
    </>
  );
}
