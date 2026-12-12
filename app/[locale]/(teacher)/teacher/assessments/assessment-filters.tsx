"use client";

import { useTranslations } from "next-intl";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";
import { usePathname } from "@/lib/i18n/navigation";

/**
 * Filters for the teacher's exams and homework (W2): type, class, and — under
 * All branches with two or more — branch. State lives in the URL (a soft GET
 * through `UrlFilterForm`, docs/02 §14); the page re-checks the branch against
 * the branches in view, so the filter can only narrow.
 *
 * W9 (D-W42 item 7): with any PERSONAL workspace, the branch filter becomes a
 * **Source** filter — All, each branch, each workspace (tagged Private) — still
 * the `branch` URL key, still re-checked by the page against the teacher's own
 * branches and workspaces.
 *
 * Z17 (D-Z17): a `ListFilters` — inline from `md`, one **Filters · n** button
 * opening a bottom sheet on a phone (docs/04 §17.6); Reset is this list
 * without its query (the teacher's page or the assistant's).
 */
export function AssessmentFilters({
  type,
  classGroupId,
  classes,
  branches,
  branch,
  workspaces = [],
}: {
  type: string;
  classGroupId: string;
  classes: { value: string; label: string }[];
  branches: { id: string; name: string }[];
  branch: string;
  /** W9: the teacher's own workspaces; with any, the filter is the Source filter. */
  workspaces?: { id: string; name: string }[];
}) {
  const t = useTranslations("TeacherAssessments.filters");
  const tType = useTranslations("TeacherAssessments.type");
  const tScope = useTranslations("TeacherScope");
  const tAssessments = useTranslations("TeacherAssessments");
  const pathname = usePathname();
  const withSource = workspaces.length > 0 && branches.length + workspaces.length > 1;
  const withFilter = branches.length > 1 || withSource;
  const activeCount = [type, classGroupId, withFilter ? branch : ""].filter(Boolean).length;

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={pathname}
      inlineClassName={withFilter ? "grid gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))_auto] md:items-end" : "grid gap-3 md:grid-cols-[repeat(2,minmax(0,1fr))_auto] md:items-end"}
      fields={(prefix) => (
        <>
          <FilterField label={t("type")} htmlFor={`${prefix}-type`}>
            <Select
              id={`${prefix}-type`}
              name="type"
              defaultValue={type}
              submitOnChange
              options={[
                { value: "", label: t("allTypes") },
                { value: "EXAM", label: tType("EXAM") },
                { value: "HOMEWORK", label: tType("HOMEWORK") },
              ]}
            />
          </FilterField>
          <FilterField label={t("class")} htmlFor={`${prefix}-class`}>
            <Select
              id={`${prefix}-class`}
              name="class"
              defaultValue={classGroupId}
              submitOnChange
              options={[{ value: "", label: t("allClasses") }, ...classes]}
            />
          </FilterField>
          {withFilter ? (
            <FilterField label={withSource ? t("source") : tScope("branch")} htmlFor={`${prefix}-branch`}>
              <Select
                id={`${prefix}-branch`}
                name="branch"
                defaultValue={branch}
                submitOnChange
                options={[
                  { value: "", label: withSource ? t("allSources") : tScope("allBranches") },
                  ...branches.map((item) => ({ value: item.id, label: item.name })),
                  ...workspaces.map((item) => ({ value: item.id, label: `${item.name} · ${tAssessments("privateTag")}` })),
                ]}
              />
            </FilterField>
          ) : null}
        </>
      )}
    />
  );
}
