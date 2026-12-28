"use client";

import { useTranslations } from "next-intl";

import { Field, FieldGrid } from "@/components/shared/field";
import { NamePairFields } from "@/components/shared/name-pair-fields";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PHONE_INPUT_MAX, formatPhone } from "@/lib/phone";

export type GradeOption = { value: string; label: string };

export type StudentValues = {
  gradeId?: string;
  /** AA4 (D-AA4-8) — the education system this branch has on file. */
  educationSystemId?: string;
  /** Present only once assigned (edit context) — never sent on create. */
  studentCode?: string;
  parentFirstName?: string;
  parentLastName?: string;
  /** Z12 (D-Z12): the parent's name in Arabic. */
  parentFirstNameAr?: string;
  parentLastNameAr?: string;
  parentPhone?: string;
  parentAltPhone?: string;
};

/**
 * The center-owned half of a student record — grade and parent details
 * (docs/01-data-model.md §2, §6, `StudentProfile`). Parent info is entirely
 * optional (spec §4.1): a center may not have it yet, or the student may not
 * have a reachable guardian on file. The student code is **not** an input
 * here — it is system-assigned (`lib/db/students.ts`) and shown read-only.
 *
 * R10b split the one grid into the pieces the add dialog and the edit card
 * lay out separately — the code (edit only), the grade, and the parent
 * contact — with the same names, labels, limits and placeholders as before.
 */

/** The system-assigned code, read-only; edit context only (never submitted). */
export function StudentCodeField({
  idPrefix,
  studentCode,
}: {
  idPrefix: string;
  studentCode: string;
}) {
  const t = useTranslations("Students.fields");

  return (
    <Field id={`${idPrefix}-studentCode`} label={t("studentCode")}>
      <Input
        id={`${idPrefix}-studentCode`}
        // Never submitted: the code is system-assigned and immutable
        // (lib/db/students.ts) — this is display only.
        name="studentCodeDisplay"
        dir="ltr"
        value={studentCode}
        disabled
        readOnly
      />
    </Field>
  );
}

export function GradeField({
  idPrefix,
  gradeId,
  grades,
  fieldErrors,
  noneLabel,
  required = false,
}: {
  idPrefix: string;
  gradeId?: string;
  grades: GradeOption[];
  fieldErrors?: Record<string, string>;
  noneLabel: string;
  /** BUG5: a student a teacher registers has a grade; staff may leave it for later. */
  required?: boolean;
}) {
  const t = useTranslations("Students.fields");
  const tErrors = useTranslations("People.errors");

  return (
    <Field
      id={`${idPrefix}-gradeId`}
      label={t("grade")}
      optional={!required}
      error={fieldErrors?.gradeId ? tErrors(fieldErrors.gradeId) : undefined}
    >
      <Select
        id={`${idPrefix}-gradeId`}
        name="gradeId"
        defaultValue={gradeId ?? ""}
        aria-invalid={fieldErrors?.gradeId ? true : undefined}
      >
        <option value="">{noneLabel}</option>
        {grades.map((grade) => (
          <option key={grade.value} value={grade.value}>
            {grade.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** AA4 (T11) — the student's education system, beside the grade: this branch's own picks. */
export function EducationSystemField({
  idPrefix,
  educationSystemId,
  systems,
  fieldErrors,
  noneLabel,
  required = false,
}: {
  idPrefix: string;
  educationSystemId?: string;
  systems: GradeOption[];
  fieldErrors?: Record<string, string>;
  noneLabel: string;
  /** As `GradeField`'s. */
  required?: boolean;
}) {
  const t = useTranslations("Students.fields");
  const tErrors = useTranslations("People.errors");

  return (
    <Field
      id={`${idPrefix}-educationSystemId`}
      label={t("educationSystem")}
      optional={!required}
      error={fieldErrors?.educationSystemId ? tErrors(fieldErrors.educationSystemId) : undefined}
    >
      <Select
        id={`${idPrefix}-educationSystemId`}
        name="educationSystemId"
        defaultValue={educationSystemId ?? ""}
        aria-invalid={fieldErrors?.educationSystemId ? true : undefined}
      >
        <option value="">{noneLabel}</option>
        {systems.map((system) => (
          <option key={system.value} value={system.value}>
            {system.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function ParentFields({
  idPrefix,
  values,
  fieldErrors,
}: {
  idPrefix: string;
  values?: Pick<
    StudentValues,
    "parentFirstName" | "parentLastName" | "parentFirstNameAr" | "parentLastNameAr" | "parentPhone" | "parentAltPhone"
  >;
  fieldErrors?: Record<string, string>;
}) {
  const t = useTranslations("Students.fields");
  const tPeople = useTranslations("People.fields");
  const tErrors = useTranslations("People.errors");
  const tName = useTranslations("PersonName");

  const error = (name: string) =>
    fieldErrors?.[name] ? tErrors(fieldErrors[name]) : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Z12 (D-Z12): the parent's name in English and in Arabic — all four once any is typed. */}
      <NamePairFields
        idPrefix={idPrefix}
        parent
        optional
        hint={tName("parentHint")}
        values={{
          firstName: values?.parentFirstName,
          lastName: values?.parentLastName,
          firstNameAr: values?.parentFirstNameAr,
          lastNameAr: values?.parentLastNameAr,
        }}
        error={(field) => fieldErrors?.[field]}
        translateOther={(key) => tErrors(key)}
      />
      <FieldGrid>
        <Field
          id={`${idPrefix}-parentPhone`}
          label={t("parentPhone")}
          optional
          error={error("parentPhone")}
        >
          <Input
            id={`${idPrefix}-parentPhone`}
            name="parentPhone"
            type="tel"
            inputMode="tel"
            dir="ltr"
            defaultValue={formatPhone(values?.parentPhone)}
            maxLength={PHONE_INPUT_MAX}
            placeholder={tPeople("phonePlaceholder")}
            aria-invalid={fieldErrors?.parentPhone ? true : undefined}
          />
        </Field>
  
        <Field
          id={`${idPrefix}-parentAltPhone`}
          label={t("parentAltPhone")}
          optional
          error={error("parentAltPhone")}
        >
          <Input
            id={`${idPrefix}-parentAltPhone`}
            name="parentAltPhone"
            type="tel"
            inputMode="tel"
            dir="ltr"
            defaultValue={formatPhone(values?.parentAltPhone)}
            maxLength={PHONE_INPUT_MAX}
            placeholder={tPeople("phonePlaceholder")}
            aria-invalid={fieldErrors?.parentAltPhone ? true : undefined}
          />
        </Field>
      </FieldGrid>
    </div>
  );
}

/**
 * The grade, the education system (AA4) and the parent contact together, for the one form that is not laid
 * out in sections — the student's own profile-completion screen (M18). The add
 * dialog and the student page use the three pieces above directly.
 */
export function StudentFields({
  idPrefix,
  values,
  grades,
  systems,
  fieldErrors,
  noneLabel,
}: {
  idPrefix: string;
  values?: StudentValues;
  grades: GradeOption[];
  systems: GradeOption[];
  fieldErrors?: Record<string, string>;
  noneLabel: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      {values?.studentCode ? (
        <StudentCodeField idPrefix={idPrefix} studentCode={values.studentCode} />
      ) : null}
      <GradeField
        idPrefix={idPrefix}
        gradeId={values?.gradeId}
        grades={grades}
        fieldErrors={fieldErrors}
        noneLabel={noneLabel}
      />
      <EducationSystemField
        idPrefix={idPrefix}
        educationSystemId={values?.educationSystemId}
        systems={systems}
        fieldErrors={fieldErrors}
        noneLabel={noneLabel}
      />
      <ParentFields idPrefix={idPrefix} values={values} fieldErrors={fieldErrors} />
    </div>
  );
}
