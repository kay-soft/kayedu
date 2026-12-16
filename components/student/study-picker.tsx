"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { Select } from "@/components/ui/select";
import { useDraftState } from "@/lib/client/form-draft";
import type { StudyPickerData } from "@/lib/student-grade-options";

/**
 * Grade, then education system (F4; AA4, docs/04 §11.23): one control for the
 * account's own study details, shared by onboarding's "Your studies", Account →
 * Study details and the admin's user page. Two independent lists — every grade
 * belongs to every system — posting `gradeId` and `educationSystemId`.
 * `optional` adds an empty choice to each, so either can be cleared.
 */
export function StudyPicker({
  data,
  defaultGradeId,
  defaultSystemId,
  optional,
  errors,
  idPrefix = "study",
}: {
  data: StudyPickerData;
  defaultGradeId: string;
  defaultSystemId: string;
  optional?: boolean;
  /** Already-translated messages. */
  errors?: { gradeId?: string; educationSystemId?: string };
  idPrefix?: string;
}) {
  const t = useTranslations("Account.study.picker");
  const [gradeId, setGradeId] = useDraftState(`${idPrefix}.gradeId`, defaultGradeId);
  const [systemId, setSystemId] = useDraftState(`${idPrefix}.systemId`, defaultSystemId);

  const field = (
    name: "gradeId" | "educationSystemId",
    label: string,
    placeholder: string,
    value: string,
    onChange: (next: string) => void,
    options: { value: string; label: string }[],
  ) => (
    <Field id={`${idPrefix}-${name}`} label={label} optional={optional} error={errors?.[name]}>
      <Select
        id={`${idPrefix}-${name}`}
        name={name}
        value={value}
        onValueChange={onChange}
        placeholder={placeholder}
        required={!optional}
        aria-invalid={errors?.[name] ? true : undefined}
      >
        {optional ? <option value="">{t("none")}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </Field>
  );

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {field("gradeId", t("grade"), t("gradePlaceholder"), gradeId, setGradeId, data.grades)}
      {field("educationSystemId", t("system"), t("systemPlaceholder"), systemId, setSystemId, data.systems)}
    </div>
  );
}
