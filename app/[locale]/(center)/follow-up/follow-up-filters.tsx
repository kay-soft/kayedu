"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import type { FollowUpReasonKind } from "@/lib/follow-up";

type Option = { value: string; label: string };
const REASONS: readonly FollowUpReasonKind[] = ["absent", "away", "homework"];

/** Follow up's filters (ADD3): reason, class, teacher — only the classes and teachers somebody on the list has. URL state, soft. */
export function FollowUpFilters({
  reason,
  classId,
  classes,
  teacherId,
  teachers,
  resetHref,
}: {
  reason: FollowUpReasonKind | "";
  classId: string;
  classes: Option[];
  teacherId: string;
  teachers: Option[];
  resetHref: string;
}) {
  const t = useTranslations("FollowUp.filters");
  const select = (prefix: string, name: string, label: string, all: string, value: string, options: readonly Option[], className: string) => (
    <FilterField label={label} htmlFor={`${prefix}-${name}`} className={className}>
      <Select id={`${prefix}-${name}`} name={name} defaultValue={value} submitOnChange>
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FilterField>
  );
  return (
    <ListFilters
      activeCount={[reason, classId, teacherId].filter(Boolean).length}
      resetHref={resetHref}
      fields={(prefix) => (
        <>
          {select(prefix, "reason", t("reason"), t("allReasons"), reason, REASONS.map((kind) => ({ value: kind, label: t(`reasons.${kind}`) })), "md:min-w-52")}
          {select(prefix, "class", t("class"), t("allClasses"), classId, classes, "md:min-w-64")}
          {select(prefix, "teacher", t("teacher"), t("allTeachers"), teacherId, teachers, "md:min-w-52")}
        </>
      )}
    />
  );
}
