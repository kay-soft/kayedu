"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { FilterTimeField } from "@/components/shared/filter-time-field";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";

type Option = { id: string; label: string };

/**
 * The branch Audit trail's filters (Z10, D-Z10 item 1): who acted (this
 * branch's staff and teachers), and a date-and-time range in the branch's
 * timezone. URL state, soft (T4), combined with the category tabs above —
 * the tabs keep these params and these keep `?kind=`. A sheet on a phone
 * (`ListFilters`).
 */
export function AuditTrailFilters({
  person,
  from,
  fromTime,
  to,
  toTime,
  people,
  todayIso,
  resetHref,
}: {
  person: string;
  from: string;
  fromTime: string;
  to: string;
  toTime: string;
  people: Option[];
  todayIso: string;
  resetHref: string;
}) {
  const t = useTranslations("Audit.trailFilters");
  const activeCount = [person, from, fromTime, to, toTime].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("person")} htmlFor={`${prefix}-person`} className="md:min-w-48">
            <Select id={`${prefix}-person`} name="person" defaultValue={person} submitOnChange>
              <option value="">{t("anyone")}</option>
              {people.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("from")} htmlFor={`${prefix}-from`} className="md:min-w-40">
            <DatePicker id={`${prefix}-from`} name="from" defaultValue={from} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
          <FilterField label={t("fromTime")} htmlFor={`${prefix}-fromTime`} className="md:w-36">
            <FilterTimeField id={`${prefix}-fromTime`} name="fromTime" defaultValue={fromTime} placeholder={t("anyTime")} />
          </FilterField>
          <FilterField label={t("to")} htmlFor={`${prefix}-to`} className="md:min-w-40">
            <DatePicker id={`${prefix}-to`} name="to" defaultValue={to} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
          <FilterField label={t("toTime")} htmlFor={`${prefix}-toTime`} className="md:w-36">
            <FilterTimeField id={`${prefix}-toTime`} name="toTime" defaultValue={toTime} placeholder={t("anyTime")} />
          </FilterField>
        </>
      )}
    />
  );
}
