"use client";

import { useTranslations } from "next-intl";

import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { UrlFilterForm } from "@/components/shared/url-filters";

export type PlaceOption = { id: string; name: string; workspace: boolean };

/**
 * AA8 (T48) — the teacher's Workbooks place filter: everywhere, one branch,
 * or one of their workspaces (`?place=`). The page re-checks the id against
 * the places it read (the branches in view that grant `workbook.own.view`
 * and the workspaces the teacher owns), so it can never reach another one. A
 * soft GET form, so the period and the tab are kept.
 */
export function PlaceFilter({ places, value }: { places: PlaceOption[]; value: string }) {
  const t = useTranslations("Workbooks.teacher");
  return (
    <UrlFilterForm className="flex flex-col gap-1.5 sm:w-64">
      <Label htmlFor="filter-place">{t("place")}</Label>
      <Select
        id="filter-place"
        name="place"
        defaultValue={value}
        submitOnChange
        options={[
          { value: "", label: t("everywhere") },
          ...places.map((place) => ({
            value: place.id,
            label: place.workspace ? t("workspaceOption", { name: place.name }) : place.name,
          })),
        ]}
      />
    </UrlFilterForm>
  );
}
