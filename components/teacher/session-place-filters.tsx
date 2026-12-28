"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { UrlFilterForm } from "@/components/shared/url-filters";
import { WorkspaceDot } from "@/components/shared/workspace-dot";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ALL_WORKSPACES_PLACE } from "@/lib/validation/teacher";

export type PlaceOption = { id: string; name: string };
export type WorkspacePlaceOption = { id: string; name: string; color: string | null };
export type CatalogFilterOption = { id: string; name: string };


/**
 * The teacher's Sessions filters (AA10, T32, D-AA10-2; docs/04 §11.29):
 * **Place** — All · each branch · My workspaces · each workspace (with its
 * colour) — then **Class** and the dates (BUG8, note 36), **Grade** and
 * **System**. A soft GET form (`UrlFilterForm`), so the tab is kept and the
 * pager resets; the page re-checks every value against what the teacher holds
 * (a branch in view, a workspace they own, a class of theirs), so a typed id
 * reaches nothing more. The workspace half shows only when the teacher owns a
 * workspace. BUG5: the Requested tab passes no classes, dates, grades or
 * systems — its rows are requests — and only the Place is asked.
 */
export function SessionPlaceFilters({
  branches,
  workspaces,
  classes,
  dates,
  grades,
  systems,
  place,
  classId,
  gradeId,
  systemId,
}: {
  branches: PlaceOption[];
  workspaces: WorkspacePlaceOption[];
  classes: CatalogFilterOption[];
  /** The date filter, built by the page (`SessionDateFilter`) — it submits with this form. */
  dates: ReactNode;
  grades: CatalogFilterOption[];
  systems: CatalogFilterOption[];
  place: string;
  classId: string;
  gradeId: string;
  systemId: string;
}) {
  const t = useTranslations("TeacherSessions.filters");
  const showPlace = branches.length + workspaces.length > 1;
  const showCatalog = grades.length + systems.length > 0;
  if (!showPlace && !showCatalog && !dates && classes.length === 0) return null;
  return (
    <UrlFilterForm className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      {showPlace ? (
        <div className="col-span-2 flex flex-col gap-1.5 sm:w-64">
          <Label htmlFor="filter-place">{t("place")}</Label>
          <Select
            id="filter-place"
            name="place"
            defaultValue={place}
            submitOnChange
            options={[
              { value: "", label: t("allPlaces") },
              ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
              ...(workspaces.length > 0
                ? [
                    { value: ALL_WORKSPACES_PLACE, label: t("myWorkspaces") },
                    ...workspaces.map((workspace) => ({
                      value: workspace.id,
                      label: (
                        <span className="flex min-w-0 items-center gap-2">
                          <WorkspaceDot color={workspace.color} />
                          <span className="min-w-0 truncate">{workspace.name}</span>
                        </span>
                      ),
                    })),
                  ]
                : []),
            ]}
          />
        </div>
      ) : null}
      {classes.length > 0 ? (
        <div className="col-span-2 flex min-w-0 flex-col gap-1.5 sm:w-64">
          <Label htmlFor="filter-class">{t("class")}</Label>
          <Select
            id="filter-class"
            name="class"
            defaultValue={classId}
            submitOnChange
            options={[{ value: "", label: t("allClasses") }, ...classes.map((row) => ({ value: row.id, label: row.name }))]}
          />
        </div>
      ) : null}
      {dates ? <div className="col-span-2 min-w-0 sm:w-auto">{dates}</div> : null}
      {showCatalog ? (
      <>
      <div className="flex min-w-0 flex-col gap-1.5 sm:w-48">
        <Label htmlFor="filter-grade">{t("grade")}</Label>
        <Select
          id="filter-grade"
          name="grade"
          defaultValue={gradeId}
          submitOnChange
          options={[{ value: "", label: t("allGrades") }, ...grades.map((grade) => ({ value: grade.id, label: grade.name }))]}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 sm:w-48">
        <Label htmlFor="filter-system">{t("system")}</Label>
        <Select
          id="filter-system"
          name="system"
          defaultValue={systemId}
          submitOnChange
          options={[{ value: "", label: t("allSystems") }, ...systems.map((system) => ({ value: system.id, label: system.name }))]}
        />
      </div>
      </>
      ) : null}
    </UrlFilterForm>
  );
}
