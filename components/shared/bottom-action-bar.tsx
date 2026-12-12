import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A page's one main action, at the thumb on a phone (Z16, D-Z16 item 3 —
 * Fitts; docs/04 §17.5). Below `md` the action sits in a bar fixed to the
 * bottom of the screen — full width, 44px, padded for the device's safe area,
 * on the surface with elevation 3 — and a spacer of the same height keeps the
 * page's last row clear of it. From `md` the action renders inline where the
 * page put it (a `PageHeader`'s end edge), so nothing moves on a desk.
 *
 * Only for a page with **one** main action (Add student, Add class): a page of
 * several verbs keeps its `ActionBar`. Pages adopt it in Z17.
 */
export function BottomActionBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <>
      <div className="hidden md:contents">{children}</div>
      <div aria-hidden className="h-[calc(4.25rem+env(safe-area-inset-bottom))] md:hidden" />
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-popover backdrop-blur md:hidden",
          "[&>*]:h-11 [&>*]:w-full",
          className,
        )}
      >
        {children}
      </div>
    </>
  );
}
