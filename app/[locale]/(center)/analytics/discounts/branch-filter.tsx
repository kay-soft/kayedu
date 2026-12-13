"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { Select } from "@/components/ui/select";

export type BranchOption = { value: string; label: string };

/**
 * Z5 (D-Z05 item 2) — the Discounts page's branch dimension, shown only under
 * the organization roll-up: every branch the viewer may read, or one. The
 * shared `Select` in the shared filter-row field, re-querying on change (the
 * same pattern as Analytics' teacher filter).
 */
export function BranchFilter({ branch, branches }: { branch: string; branches: BranchOption[] }) {
  const t = useTranslations("Analytics.discountsPage.filters");
  return (
    <FilterField label={t("branch")} htmlFor="filter-branch" className="sm:w-60">
      <Select
        id="filter-branch"
        name="branch"
        defaultValue={branch}
        submitOnChange
        options={[{ value: "", label: t("allBranches") }, ...branches]}
      />
    </FilterField>
  );
}
