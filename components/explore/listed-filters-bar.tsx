"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { UrlFilterForm } from "@/components/shared/url-filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { withListedParams, type ListedFilterView } from "@/lib/listed-filters";

/**
 * UP2 (D-UP2-5, docs/04 §11.24): the search and the selects inside a branch,
 * and the selects on a teacher's page. One bar for Discover and Explore; the
 * state is the address. A select with one thing to offer is not drawn.
 */
export function ListedFiltersBar({ view, path, search = true }: { view: ListedFilterView; path: string; search?: boolean }) {
  const t = useTranslations("ListedFilters");
  const fields = view.fields.filter((field) => field.options.length > 1 || field.selected !== field.allValue);
  return (
    <div className="flex flex-col gap-3" data-listed-filters>
      {search ? (
        <UrlFilterForm className="flex min-w-0 items-end gap-2">
          <FilterField label={t("search")} htmlFor="listed-search" className="min-w-0 flex-1 md:max-w-md">
            <Input key={view.query} id="listed-search" name="q" type="search" className="h-11" maxLength={80} defaultValue={view.query} placeholder={t("searchHint")} />
          </FilterField>
          <Button type="submit" variant="outline" className="h-11 gap-2">
            <Search className="size-4" aria-hidden />
            {t("searchButton")}
          </Button>
        </UrlFilterForm>
      ) : null}
      {fields.length > 0 ? (
        <ListFilters
          activeCount={view.activeCount}
          resetHref={withListedParams(path, view.reset)}
          inlineClassName="grid gap-3 md:grid-cols-2 lg:grid-cols-4"
          fields={(prefix) =>
            fields.map((field) => (
              <FilterField key={field.param} label={t(field.param)} htmlFor={`${prefix}-${field.param}`}>
                <Select
                  id={`${prefix}-${field.param}`}
                  name={field.param}
                  defaultValue={field.selected}
                  className="rounded-full"
                  submitOnChange
                  options={[{ value: field.allValue, label: t("all") }, ...field.options]}
                />
              </FilterField>
            ))
          }
        />
      ) : null}
    </div>
  );
}
