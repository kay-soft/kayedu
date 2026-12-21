"use client";

import { useTranslations } from "next-intl";

import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

export type PlaceOption = { id: string; name: string; workspace: boolean };

/**
 * AA8 (T48) — the teacher's Workbooks place filter: everywhere, one branch,
 * or one of their workspaces (`?place=`). The page re-checks the id against
 * the places it read (the branches in view that grant `workbook.own.view`
 * and the workspaces the teacher owns), so it can never reach another one.
 * A field of the page's FilterBar, which is already the soft GET form (the
 * period and the tab are kept): a form of its own here would nest one form in
 * another, which the browser undoes while parsing — a hydration error
 * (React #418) on the page (AA-FINAL).
 */
export function PlaceFilter({ places, value }: { places: PlaceOption[]; value: string }) {
  const t = useTranslations("Workbooks.teacher");
  return (
    <div className="flex flex-col gap-1.5 sm:w-64">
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
    </div>
  );
}
