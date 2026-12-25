import { cn } from "@/lib/utils";

/**
 * A two-way choice drawn as one bar (docs/04 §11): "Choose a term / Custom
 * dates", "One of my classes / One-time session". One look for every form.
 * Each half keeps a 44px touch area on a phone through `after:`, although the
 * bar itself is 44px tall with its padding.
 */
export const SEGMENTED_GROUP =
  "flex h-11 items-center gap-0.5 rounded-lg border border-border bg-surface-subtle p-0.5";

export function segmentClass(selected: boolean, className?: string) {
  return cn(
    "relative flex h-full min-w-11 flex-1 items-center justify-center rounded-md px-3 text-sm font-medium",
    "after:absolute after:inset-x-0 after:-inset-y-1 md:after:hidden",
    "transition-ui focus-ring disabled:cursor-not-allowed disabled:opacity-50",
    selected
      ? "bg-surface text-text-primary shadow-card"
      : "text-text-secondary hover:bg-surface-hover hover:text-text-primary active:bg-surface-active",
    className,
  );
}
