"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

export type FilterOption = { value: string; label: string };

/**
 * The Approvals teacher queues' filters (Y9, D-Y09): **Teacher** (whoever has
 * a class or session request waiting here) and **Sort** (oldest first, the
 * default, or newest first). URL state (`?teacher=`, `?sort=newest`), soft
 * (T4); a sheet on a phone (`ListFilters`). F7's type tabs are unchanged and
 * carry these along.
 */
export function ApprovalFilters({
  teacher,
  sort,
  teachers,
  resetHref,
}: {
  teacher: string;
  sort: "oldest" | "newest";
  teachers: FilterOption[];
  resetHref: string;
}) {
  const t = useTranslations("Approvals.filters");
  const activeCount = (teacher ? 1 : 0) + (sort === "newest" ? 1 : 0);

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      labels={{ open: t("open"), title: t("title"), done: t("done"), reset: t("reset") }}
      fields={(prefix) => (
        <>
          <FilterField label={t("teacher")} htmlFor={`${prefix}-teacher`} className="md:min-w-56">
            <Select id={`${prefix}-teacher`} name="teacher" defaultValue={teacher} submitOnChange>
              <option value="">{t("allTeachers")}</option>
              {teachers.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label={t("sort")} htmlFor={`${prefix}-sort`} className="md:min-w-44">
            <Select id={`${prefix}-sort`} name="sort" defaultValue={sort === "newest" ? "newest" : ""} submitOnChange>
              <option value="">{t("oldest")}</option>
              <option value="newest">{t("newest")}</option>
            </Select>
          </FilterField>
        </>
      )}
    />
  );
}
