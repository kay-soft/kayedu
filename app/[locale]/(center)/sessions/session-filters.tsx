"use client";

import { useTranslations } from "next-intl";

import { DateFilter, type DateFilterValue } from "@/components/shared/date-filter";
import { FilterBar, FilterField } from "@/components/shared/filter-bar";
import { FilterSwitch } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

export type SelectOption = { value: string; label: string };

/**
 * Today's Sessions dashboard filters (spec §4.1 item 7 "filterable...by
 * date/week/month, teacher, subject, class, status"). A plain GET form —
 * filter state lives in the URL, and changing any control re-submits
 * immediately, matching `ClassFilters`. The date portion is the one shared
 * `DateFilter` component (M18, docs/04 §11.7) every other date-filtered
 * screen in the app also renders.
 */
export function SessionFilters({
  dateFilter,
  todayIso,
  resetHref,
  teacherId,
  subjectId,
  classGroupId,
  status,
  moved,
  teachers,
  subjects,
  classes,
  allLabel,
}: {
  dateFilter: DateFilterValue;
  todayIso: string;
  resetHref: string;
  teacherId: string;
  subjectId: string;
  classGroupId: string;
  status: string;
  /** U2 — "Show moved" (off by default): sessions rescheduled away, greyed. */
  moved: boolean;
  teachers: SelectOption[];
  subjects: SelectOption[];
  classes: SelectOption[];
  allLabel: string;
}) {
  const t = useTranslations("Sessions.filters");
  const tStatus = useTranslations("Sessions.status");

  return (
    <FilterBar className="sm:flex-col sm:items-stretch">
      <DateFilter value={dateFilter} todayIso={todayIso} resetHref={resetHref} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FilterField label={t("status")} htmlFor="filter-status">
          <Select
            id="filter-status"
            name="status"
            defaultValue={status}
            submitOnChange
          >
            <option value="">{allLabel}</option>
            <option value="SCHEDULED">{tStatus("SCHEDULED")}</option>
            <option value="LIVE">{tStatus("LIVE")}</option>
            <option value="COMPLETED">{tStatus("COMPLETED")}</option>
            <option value="CANCELLED">{tStatus("CANCELLED")}</option>
          </Select>
        </FilterField>

        <FilterField label={t("teacher")} htmlFor="filter-teacherId">
          <Select
            id="filter-teacherId"
            name="teacherId"
            defaultValue={teacherId}
            submitOnChange
          >
            <option value="">{allLabel}</option>
            {teachers.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FilterField>

        <FilterField label={t("subject")} htmlFor="filter-subjectId">
          <Select
            id="filter-subjectId"
            name="subjectId"
            defaultValue={subjectId}
            submitOnChange
          >
            <option value="">{allLabel}</option>
            {subjects.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FilterField>

        <FilterField label={t("class")} htmlFor="filter-classGroupId">
          <Select
            id="filter-classGroupId"
            name="classGroupId"
            defaultValue={classGroupId}
            submitOnChange
          >
            <option value="">{allLabel}</option>
            {classes.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FilterField>
      </div>

      <FilterSwitch name="moved" defaultChecked={moved} label={t("showMoved")} />
    </FilterBar>
  );
}
