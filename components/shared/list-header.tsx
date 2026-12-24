import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The column-header row of a list-style table (docs/04-design-system.md §5
 * "List"). In a narrow list the rows are cards whose own cells carry their
 * labels, so this row is hidden there (and `aria-hidden` — the labels are
 * repeated per card); where the list is wide enough (`tbl:`, UI1) it is the
 * table's header, a hairline above the rows.
 *
 * Nine screens carried a copy of this class string, and they had started to
 * drift. The columns' widths stay with the caller — they must match the row
 * cells beneath, which is the part that genuinely differs per list.
 */
export function ListHeader({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <li
      aria-hidden
      className={cn(
        "hidden items-center gap-4 border-b border-border px-2 pb-2 text-xs font-medium text-text-muted tbl:flex",
        className,
      )}
    >
      {children}
    </li>
  );
}

/**
 * The list itself (UI1, docs/04 §19.3): cards while it is narrow, one across on
 * a phone and two from 40rem, and a table once it has 56rem of its own width
 * (`short`: 42rem, for three or four columns). It asks the list, not the screen:
 * at 1024px beside the sidebar a list has some 700px, and as a table it cut names
 * and phone numbers. Its rows use the `tbl:` variant where they had used `md:`.
 */
export function ListTable({ children, short, className }: { children: ReactNode; short?: boolean; className?: string }) {
  return (
    <div className={short ? "@container/shortlist" : "@container/list"}>
      <ul
        className={cn(
          "grid grid-cols-1 gap-3 tbl:flex tbl:flex-col tbl:gap-0",
          short ? "@min-[34rem]/shortlist:grid-cols-2" : "@min-[40rem]/list:grid-cols-2",
          className,
        )}
      >
        {children}
      </ul>
    </div>
  );
}
