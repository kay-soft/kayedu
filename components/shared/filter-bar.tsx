import type { ReactNode } from "react";

import { UrlFilterForm } from "@/components/shared/url-filters";
import { cn } from "@/lib/utils";

/**
 * The one filter-row pattern (docs/04-design-system.md §5 "Filter row").
 *
 * Every list and report screen filters with the same shape: a GET form
 * (filter state lives in the URL, §11.7; `UrlFilterForm` makes the submit a
 * soft navigation and leaves it a plain GET without JavaScript), a row of labelled fields that wraps
 * instead of scrolling, and every control 44px tall and bottom-aligned, so a
 * select, a date control and a reset button share one baseline whatever the
 * label above them is. Below `sm` the fields stack, each full width.
 *
 * Each `FilterField` carries its own visible label — the label is what lets
 * the controls align (a label-less control beside a labelled one floats half
 * a line off), and it is what a screen-reader user needs anyway.
 */
export function FilterBar({
  children,
  action,
  className,
}: {
  children: ReactNode;
  /** A button that belongs to the row — see `FilterBarAction`. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <UrlFilterForm className={cn(FILTER_ROW_CLASS, className)}>
      {children}
      {action ? <FilterBarAction>{action}</FilterBarAction> : null}
    </UrlFilterForm>
  );
}

/**
 * The row itself, for a form that looks like a filter bar but posts to a Server
 * Action instead of the URL (AA2 — the admin's Teachers page: an email never
 * goes in an address bar). Nothing but fields and the action sits in the row:
 * a hint or an error goes **under** it, or the button lines up with the hint
 * instead of the control.
 */
export const FILTER_ROW_CLASS = "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-x-3 sm:gap-y-4";

/** The row's action slot (AA2): 44px like every control beside it; under the fields and full width below `sm`. */
export function FilterBarAction({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-col sm:flex-row [&>*]:h-11 [&>*]:w-full sm:[&>*]:w-auto">{children}</div>;
}

export function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  /** The control's id, when it has one. */
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label
        htmlFor={htmlFor}
        className="text-xs font-medium text-text-secondary"
      >
        {label}
      </label>
      {children}
    </div>
  );
}
