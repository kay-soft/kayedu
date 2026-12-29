"use client";

import { useTranslations } from "next-intl";

import { Field } from "@/components/shared/field";
import { Select } from "@/components/ui/select";

/**
 * **Default subject** (BUG3, note 16), on Add teacher, the class dialog's New
 * teacher and Edit teacher — the Excel import's own column. This branch's
 * choice: it starts new classes and sessions for the teacher and limits
 * nothing. `fromAccount`: what they chose in their own account, used while this
 * is empty.
 */
export function DefaultSubjectField({
  id,
  subjects,
  defaultValue = "",
  fromAccount = null,
  error,
  onValueChange,
}: {
  id: string;
  subjects: { value: string; label: string }[];
  defaultValue?: string;
  fromAccount?: string | null;
  /** A key under `People.errors`. */
  error?: string;
  onValueChange?: (subjectId: string) => void;
}) {
  const t = useTranslations("Teachers.defaultSubject");
  const tErrors = useTranslations("People.errors");
  return (
    <Field id={id} label={t("label")} hint={t("hint")} error={error ? tErrors(error) : undefined}>
      <Select id={id} name="defaultSubjectId" defaultValue={defaultValue} onValueChange={onValueChange}>
        <option value="">{fromAccount ? t("fromAccount", { subject: fromAccount }) : t("none")}</option>
        {subjects.map((subject) => (
          <option key={subject.value} value={subject.value}>
            {subject.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}
