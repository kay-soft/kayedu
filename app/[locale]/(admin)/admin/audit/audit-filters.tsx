"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

type Option = { id: string; label: string };

/**
 * KayEdu's audit filters (Y20, D-Y20): admin, branch (on /admin/audit only),
 * action (an action or its start — "payment", "platform.support") and the
 * date (Cairo days). URL state, soft (T4); a sheet on a phone. The action
 * field applies on Enter, or when it loses focus after a change.
 */
export function AuditFilters({
  admin,
  branch,
  action,
  from,
  to,
  admins,
  branches,
  todayIso,
  resetHref,
}: {
  admin: string;
  branch: string;
  action: string;
  from: string;
  to: string;
  admins: Option[];
  /** Omitted on a branch's own audit page. */
  branches?: Option[];
  todayIso: string;
  resetHref: string;
}) {
  const t = useTranslations("AdminSupport.filters");
  const activeCount = [admin, branches ? branch : "", action, from, to].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("admin")} htmlFor={`${prefix}-admin`} className="md:min-w-44">
            <Select id={`${prefix}-admin`} name="admin" defaultValue={admin} submitOnChange>
              <option value="">{t("anyone")}</option>
              {admins.map((option) => (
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
          <FilterField label={t("from")} htmlFor={`${prefix}-from`} className="md:min-w-44">
            <DatePicker id={`${prefix}-from`} name="from" defaultValue={from} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
          <FilterField label={t("to")} htmlFor={`${prefix}-to`} className="md:min-w-44">
            <DatePicker id={`${prefix}-to`} name="to" defaultValue={to} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
        </>
      )}
    />
  );
}
