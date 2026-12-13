"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { FilterTimeField } from "@/components/shared/filter-time-field";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AUDIT_CATEGORIES } from "@/lib/audit-categories";

type Option = { id: string; label: string };

/** The categories KayEdu can filter on — the branch trail's, without "Everything". */
const CATEGORY_OPTIONS = AUDIT_CATEGORIES.filter((category) => category !== "all");

/**
 * KayEdu's audit filters (Y20, D-Y20; Z10, D-Z10 item 1): who acted (any user
 * who acted in this scope), branch (on /admin/audit only), category (the
 * branch trail's — Discounts …), action (an action or its start — "payment",
 * "platform.support") and a date-and-time range in the page's timezone. URL
 * state, soft (T4); a sheet on a phone. The action field applies on Enter, or
 * when it loses focus after a change.
 */
export function AuditFilters({
  person,
  branch,
  category,
  action,
  from,
  fromTime,
  to,
  toTime,
  people,
  branches,
  todayIso,
  resetHref,
}: {
  person: string;
  branch: string;
  category: string;
  action: string;
  from: string;
  fromTime: string;
  to: string;
  toTime: string;
  people: Option[];
  /** Omitted on a branch's own audit page. */
  branches?: Option[];
  todayIso: string;
  resetHref: string;
}) {
  const t = useTranslations("AdminSupport.filters");
  const tCategory = useTranslations("Audit.filters");
  const activeCount = [person, branches ? branch : "", category, action, from, fromTime, to, toTime].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("admin")} htmlFor={`${prefix}-person`} className="md:min-w-44">
            <Select id={`${prefix}-person`} name="person" defaultValue={person} submitOnChange>
              <option value="">{t("anyone")}</option>
              {people.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          {branches ? (
            <FilterField label={t("branch")} htmlFor={`${prefix}-branch`} className="md:min-w-44">
              <Select id={`${prefix}-branch`} name="branch" defaultValue={branch} submitOnChange>
                <option value="">{t("anyBranch")}</option>
                {branches.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FilterField>
          ) : null}
          <FilterField label={t("category")} htmlFor={`${prefix}-category`} className="md:min-w-44">
            <Select id={`${prefix}-category`} name="category" defaultValue={category} submitOnChange>
              <option value="">{t("anyCategory")}</option>
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {tCategory(option)}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("action")} htmlFor={`${prefix}-action`} className="md:min-w-44">
            <Input
              id={`${prefix}-action`}
              name="action"
              defaultValue={action}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              placeholder={t("actionPlaceholder")}
              className="h-11"
              onBlur={(event) => {
                if (event.currentTarget.value.trim() !== action) event.currentTarget.form?.requestSubmit();
              }}
            />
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
