"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { DatePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import { BAN_FILTERS, PREMIUM_FILTERS, USER_KINDS } from "@/lib/admin-user-filters";

/**
 * The Users list's filters (Y19, D-Y19): kind, banned, premium and the
 * created date (from / to, Cairo days). URL state, soft (T4); a sheet on a
 * phone (`ListFilters`). The search box stays outside, so Reset keeps it.
 */
export function UserFilters({
  kind,
  banned,
  premium,
  from,
  to,
  todayIso,
  resetHref,
}: {
  kind: string;
  banned: string;
  premium: string;
  from: string;
  to: string;
  todayIso: string;
  resetHref: string;
}) {
  const t = useTranslations("AdminUsers.filters");
  const activeCount = [kind, banned, premium, from, to].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("kind")} htmlFor={`${prefix}-kind`} className="md:min-w-40">
            <Select id={`${prefix}-kind`} name="kind" defaultValue={kind} submitOnChange>
              <option value="">{t("anyKind")}</option>
              {USER_KINDS.map((value) => (
                <option key={value} value={value}>
                  {t(`kinds.${value}`)}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("banned")} htmlFor={`${prefix}-banned`} className="md:min-w-36">
            <Select id={`${prefix}-banned`} name="banned" defaultValue={banned} submitOnChange>
              <option value="">{t("anyBan")}</option>
              {BAN_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {t(`bans.${value}`)}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("premium")} htmlFor={`${prefix}-premium`} className="md:min-w-44">
            <Select id={`${prefix}-premium`} name="premium" defaultValue={premium} submitOnChange>
              <option value="">{t("anyPremium")}</option>
              {PREMIUM_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {t(`premiums.${value}`)}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("createdFrom")} htmlFor={`${prefix}-from`} className="md:min-w-44">
            <DatePicker id={`${prefix}-from`} name="from" defaultValue={from} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
          <FilterField label={t("createdTo")} htmlFor={`${prefix}-to`} className="md:min-w-44">
            <DatePicker id={`${prefix}-to`} name="to" defaultValue={to} todayIso={todayIso} clearable submitOnChange />
          </FilterField>
        </>
      )}
    />
  );
}
