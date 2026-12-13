"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { UrlFilterForm } from "@/components/shared/url-filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { RESULT_SORTS, RESULT_STATUSES } from "@/lib/assessment-results";
import { usePathname } from "@/lib/i18n/navigation";

/**
 * Search by name, filter by status, sort by name, score or time taken (W4, D-W33).
 * State lives in the URL (a soft GET through `UrlFilterForm`, docs/02 §14), and the
 * page does the work in memory, so the summary above stays the whole class's.
 *
 * Z17 (D-Z17): the search stays at the top at every width (Jakob); status and
 * sort are a `ListFilters` — inline from `md`, one **Filters · n** button
 * opening a bottom sheet on a phone (docs/04 §17.6). Two soft forms, each
 * keeping the other's params; the sheet's Reset keeps the search.
 */
export function ResultsFilters({ query, status, sort }: { query: string; status: string; sort: string }) {
  const t = useTranslations("TeacherAssessments.results");
  const pathname = usePathname();
  const activeCount = (status ? 1 : 0) + (sort && sort !== RESULT_SORTS[0] ? 1 : 0);
  const resetHref = query ? `${pathname}?${new URLSearchParams({ q: query }).toString()}` : pathname;

  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end">
      <UrlFilterForm className="flex min-w-0 flex-1 items-end gap-2">
        <FilterField label={t("filters.search")} htmlFor="results-search" className="min-w-0 flex-1">
          <Input
            key={query}
            id="results-search"
            name="q"
            type="search"
            className="h-11"
            defaultValue={query}
            placeholder={t("filters.searchPlaceholder")}
          />
        </FilterField>
        <Button type="submit" variant="outline" className="h-11">
          {t("filters.apply")}
        </Button>
      </UrlFilterForm>

      <ListFilters
        activeCount={activeCount}
        resetHref={resetHref}
        fields={(prefix) => (
          <>
            <FilterField label={t("filters.status")} htmlFor={`${prefix}-status`} className="md:w-48">
              <Select
                id={`${prefix}-status`}
                name="status"
                defaultValue={status}
                submitOnChange
                options={[
                  { value: "", label: t("filters.allStatuses") },
                  ...RESULT_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })),
                ]}
              />
            </FilterField>
            <FilterField label={t("filters.sort")} htmlFor={`${prefix}-sort`} className="md:w-56">
              <Select
                id={`${prefix}-sort`}
                name="sort"
                defaultValue={sort}
                submitOnChange
                options={RESULT_SORTS.map((value) => ({ value, label: t(`filters.sorts.${value}`) }))}
              />
            </FilterField>
          </>
        )}
      />
    </div>
  );
}
