"use client";

import { FilterField } from "@/components/shared/filter-bar";
import { ListFilters } from "@/components/shared/list-filters";
import { Select } from "@/components/ui/select";

type Option = { value: string; label: string };

/**
 * The Workbooks / Codes list's filters (Y13, D-Y13 item 3): teacher (not in a
 * workspace), class and Active / Inactive / All, read by the server view
 * (`WorkbookListView`). Z17 (D-Z17): a `ListFilters` — inline from `md`, one
 * **Filters · n** button opening a bottom sheet on a phone (docs/04 §17.6).
 * The words come from the server (`getProductText`: a workbook's or a code's).
 */
export function WorkbookFilters({
  teacher,
  classId,
  status,
  teachers,
  classes,
  resetHref,
  labels,
}: {
  teacher: string;
  classId: string;
  status: string;
  /** Omitted in a workspace (the owner's own products). */
  teachers?: Option[];
  /** Omitted on the Codes list (AA8): no class filter. */
  classes?: Option[];
  resetHref: string;
  labels: {
    teacher: string;
    allTeachers: string;
    class: string;
    allClasses: string;
    status: string;
    active: string;
    inactive: string;
    all: string;
  };
}) {
  const activeCount = (teacher ? 1 : 0) + (classId ? 1 : 0) + (status !== "active" ? 1 : 0);

  return (
    <ListFilters
      activeCount={activeCount}
      resetHref={resetHref}
      fields={(prefix) => (
        <>
          {teachers ? (
            <FilterField label={labels.teacher} htmlFor={`${prefix}-teacher`} className="md:w-56">
              <Select
                id={`${prefix}-teacher`}
                name="teacher"
                defaultValue={teacher}
                submitOnChange
                options={[{ value: "", label: labels.allTeachers }, ...teachers]}
              />
            </FilterField>
          ) : null}
          {/* AA8 (D-AA8-4): the Codes list passes no classes — a codes product has none. */}
          {classes ? (
            <FilterField label={labels.class} htmlFor={`${prefix}-class`} className="md:w-56">
              <Select
                id={`${prefix}-class`}
                name="class"
                defaultValue={classId}
                submitOnChange
                options={[{ value: "", label: labels.allClasses }, ...classes]}
              />
            </FilterField>
          ) : null}
          <FilterField label={labels.status} htmlFor={`${prefix}-status`} className="md:w-44">
            <Select
              id={`${prefix}-status`}
              name="status"
              defaultValue={status}
              submitOnChange
              options={[
                { value: "active", label: labels.active },
                { value: "inactive", label: labels.inactive },
                { value: "all", label: labels.all },
              ]}
            />
          </FilterField>
        </>
      )}
    />
  );
}
