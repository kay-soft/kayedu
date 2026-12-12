import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The one pending indicator (Z16, D-Z16; docs/04 §4 "Motion"). A control
 * acknowledges a press at once — it disables, `aria-busy` is set, the button
 * presses — and the spinner itself fades in only after
 * `--motion-pending-delay` (300ms): a server answer that comes back sooner
 * never flashes a spinner (the Doherty threshold). The slot is reserved from
 * the first frame, so the label does not jump when the spinner appears.
 *
 * Under reduced motion the global rule stops the spin; the delayed fade still
 * reveals a still icon.
 */
export function Spinner({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("motion-appear-late inline-flex shrink-0", className)}>
      <Loader2 className="size-4 animate-spin" />
    </span>
  );
}
