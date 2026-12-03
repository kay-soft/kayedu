"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

const STATUSES = ["OVERDUE", "DUE", "DUE_SOON", "PAID_UP", "NO_PLAN"] as const;

/**
 * The billing page's one filter (Y21, D-Y21): status, applied to both lists.
 * URL state, soft; a sheet on a phone (`ListFilters`). The month the collected
 * total reads travels as a hidden field so filtering keeps it.
 */
export function BillingFilters({ status, month, resetHref }: { status: string; month: string; resetHref: string }) {
  const t = useTranslations("AdminBilling.filters");
  const tStatus = useTranslations("AdminBilling.status");
  return (
    <ListFilters
      activeCount={status ? 1 : 0}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <input type="hidden" name="month" value={month} />
          <FilterField label={t("status")} htmlFor={`${prefix}-status`} className="md:min-w-48">
            <Select id={`${prefix}-status`} name="status" defaultValue={status} submitOnChange>
              <option value="">{t("anyStatus")}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {tStatus(value)}
                </option>
              ))}
            </Select>
          </FilterField>
        </>
      )}
    />
  );
}
