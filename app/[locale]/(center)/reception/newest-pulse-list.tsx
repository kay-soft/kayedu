"use client";

import { useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Z17 (D-Z17 item 2; docs/04 §17.2 "pulse-success") — the desk's success
 * feedback: when a check-in lands, the page refreshes (`revalidatePath`) and
 * a new row heads "Recent check-ins"; that first row pulses once. Never on
 * page load (the first id is the starting point, as `usePulseOnChange`), and
 * nothing waits for it — the scan field is free the whole time.
 *
 * The list itself is a server component's markup passed as children; this
 * only adds the class to its first `li` while the pulse runs. Under reduced
 * motion `pulse-success` does not animate and the class simply stays until
 * the next change.
 */
export function NewestPulseList({
  newestId,
  className,
  children,
}: {
  newestId: string | null;
  className?: string;
  children: ReactNode;
}) {
  const [previous, setPrevious] = useState(newestId);
  const [pulsing, setPulsing] = useState(false);
  if (previous !== newestId) {
    setPrevious(newestId);
    if (newestId !== null) setPulsing(true);
  }

  return (
    <ul
      className={cn(className, pulsing && "[&>li:first-child]:pulse-success")}
      onAnimationEnd={(event) => {
        if ((event.target as HTMLElement).parentElement === event.currentTarget) setPulsing(false);
      }}
    >
      {children}
    </ul>
  );
}
