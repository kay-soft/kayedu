"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { Select } from "@/components/ui/select";
import { subjectsOffered, type CatalogPickerData } from "@/lib/catalog-picker";
import { useDraftState } from "@/lib/client/form-draft";

export type CatalogPickerValues = {
  educationSystemId: string;
  gradeId: string;
  subjectId: string;
};

/**
 * The education system → grade → subject picker every catalog form shares (U3;
 * AA4, docs/04-design-system.md §5 "Catalog pickers"): class create/edit, the
 * one-time session, both teacher requests and the workspace class.
 *
 * - The three lists are independent: grades are shared by every system, and a
 *   subject is offered everywhere unless the branch limits it — then it leaves
 *   the list for a grade or a system outside its limit, and a subject already
 *   chosen is cleared with a word under the field.
 * - The system is **required** (D-AA4-4): two classes with the same grade and
 *   subject in different systems are different classes.
 * - `preferredSubjectId` (T35) fills an **empty** subject: the teacher's
 *   default on their own forms, the chosen teacher's on the branch's. It
 *   follows a change of teacher until someone picks a subject themselves.
 *
 * The server re-checks the three either way (`isOffered`, refused as
 * `subjectNotInGrade`). Renders three `Field`s as siblings — the caller owns
 * the grid.
 */
export function CatalogPickerFields({
  idPrefix,
  data,
  defaultValues,
  preferredSubjectId = null,
  noneLabel,
  errors,
  branchMissing,
  systemOptional = false,
  onSystemChange,
}: {
  idPrefix: string;
  data: CatalogPickerData;
  defaultValues?: Partial<CatalogPickerValues>;
  preferredSubjectId?: string | null;
  noneLabel: string;
  errors?: Partial<Record<keyof CatalogPickerValues, string | undefined>>;
  /** UI1: the form has a Branch field above and nothing is chosen there yet. */
  branchMissing?: boolean;
  /** ADD8 — Quick session only: a one-time session may be saved without one. */
  systemOptional?: boolean;
  onSystemChange?: (educationSystemId: string) => void;
}) {
  const t = useTranslations("CatalogPicker");
  const [systemId, setSystemId] = useDraftState(`${idPrefix}.systemId`, defaultValues?.educationSystemId ?? "");
  const [gradeId, setGradeId] = useDraftState(`${idPrefix}.gradeId`, defaultValues?.gradeId ?? "");
  const offeredFor = (nextSystemId: string, nextGradeId: string) =>
    subjectsOffered(data.subjects, nextSystemId, nextGradeId);
  const preferred = (nextSystemId: string, nextGradeId: string) =>
    preferredSubjectId && offeredFor(nextSystemId, nextGradeId).some((option) => option.value === preferredSubjectId)
      ? preferredSubjectId
      : "";

  const [subjectId, setSubjectId] = useDraftState(
    `${idPrefix}.subjectId`,
    defaultValues?.subjectId || preferred(systemId, gradeId),
  );
  // A subject someone picked (or a record already had) is never replaced by a default.
  const [touched, setTouched] = useDraftState(`${idPrefix}.subjectTouched`, Boolean(defaultValues?.subjectId));
  const [cleared, setCleared] = useState(false);

  // Adjusted while rendering, like every "reset when a prop changes" here: the
  // default belongs to the teacher now chosen.
  const [seenPreferred, setSeenPreferred] = useState(preferredSubjectId);
  if (seenPreferred !== preferredSubjectId) {
    setSeenPreferred(preferredSubjectId);
    if (!touched) setSubjectId(preferred(systemId, gradeId));
  }

  const subjectOptions = offeredFor(systemId, gradeId);
  function narrow(nextSystemId: string, nextGradeId: string) {
    const stays = offeredFor(nextSystemId, nextGradeId).some((option) => option.value === subjectId);
    if (subjectId && !stays) {
      setSubjectId("");
      setTouched(false);
      setCleared(true);
    } else if (!subjectId && !touched) {
      setSubjectId(preferred(nextSystemId, nextGradeId));
    }
  }

  const subjectHint = cleared
    ? t("subjectCleared")
    : subjectOptions.length === 0 && data.subjects.length > 0
      ? t("noSubjectsHere")
      : undefined;

  return (
    <>
      <Field
        id={`${idPrefix}-educationSystemId`}
        label={t("educationSystem")}
        optional={systemOptional}
        hint={branchMissing ? t("branchFirst") : data.systems.length === 0 ? t("noSystems") : undefined}
        error={errors?.educationSystemId}
      >
        <Select
          id={`${idPrefix}-educationSystemId`}
          name="educationSystemId"
          value={systemId}
          onValueChange={(next) => {
            setSystemId(next);
            narrow(next, gradeId);
            onSystemChange?.(next);
          }}
          required={!systemOptional}
          aria-invalid={errors?.educationSystemId ? true : undefined}
        >
          <option value="" disabled={!systemOptional}>
            {systemOptional ? noneLabel : t("chooseSystem")}
          </option>
          {data.systems.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field id={`${idPrefix}-gradeId`} label={t("grade")} optional error={errors?.gradeId}>
        <Select
          id={`${idPrefix}-gradeId`}
          name="gradeId"
          value={gradeId}
          onValueChange={(next) => {
            setGradeId(next);
            narrow(systemId, next);
          }}
        >
          <option value="">{noneLabel}</option>
          {data.grades.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field id={`${idPrefix}-subjectId`} label={t("subject")} optional hint={subjectHint} error={errors?.subjectId}>
        <Select
          id={`${idPrefix}-subjectId`}
          name="subjectId"
          value={subjectId}
          onValueChange={(next) => {
            setSubjectId(next);
            setTouched(true);
            setCleared(false);
          }}
        >
          <option value="">{noneLabel}</option>
          {subjectOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}
