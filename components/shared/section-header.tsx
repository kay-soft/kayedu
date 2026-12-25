import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Section heading — 18px / 600 per docs/04 §3. Sits below a PageHeader. */
export function SectionHeader({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // UI1 (docs/04 §19.2): one row at every width; the action wraps under the
        // title only when the title would get less than 9rem (18rem with a description).
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2",
        className,
      )}
    >
      <div className={cn("min-w-0", description ? "flex-[1_1_18rem]" : "flex-[1_1_9rem]")}>
        <h2 className="text-base font-semibold text-text-primary sm:text-lg">{title}</h2>
        {description ? (
          <p className="mt-1 text-sm text-text-secondary">{description}</p>
        ) : null}
      </div>
      {action ? <div className="max-w-full max-sm:has-[[data-row-actions]]:w-full">{action}</div> : null}
    </div>
  );
}
