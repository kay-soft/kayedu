import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The action bar (R6, docs/04-design-system.md §11.15): the row of verbs on a
 * detail page or card — Reschedule, Edit rooms, Cancel, Delete. One pattern so
 * every bar has the same height, spacing and wrapping: a two-column grid on a
 * phone (375px stays two clean columns, never a ragged flow), a wrapping row
 * from `sm`. Every button in it is `ActionBarButton` — 44px, same padding,
 * same type size; a destructive action differs by **colour only**
 * (`variant="destructive"`), never by size.
 */
export function ActionBar({
  children,
  className,
  inHeader,
}: {
  children: ReactNode;
  className?: string;
  /**
   * The bar that sits in a `PageHeader` (R10b): full width on a phone,
   * beside the title from `sm` where it fits, else under it (UI1, docs/04 §19.2).
   */
  inHeader?: boolean;
}) {
  return (
    <div
      role="group"
      className={cn(
        "grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center",
        // In a detail header it sits beside the title while there is room (UI1:
        // `PageHeader` wraps it under the title when there is not).
        inHeader && "w-full sm:w-auto",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function ActionBarButton({
  className,
  variant = "outline",
  ...props
}: Omit<ComponentProps<typeof Button>, "size">) {
  return (
    <Button
      type="button"
      variant={variant}
      // UI1: in the phone's two columns a long label takes two lines, never past the button's edge.
      className={cn("h-11 w-full min-w-0 gap-2 px-4 max-sm:px-2 max-sm:leading-tight max-sm:whitespace-normal sm:w-auto", className)}
      {...props}
    />
  );
}
