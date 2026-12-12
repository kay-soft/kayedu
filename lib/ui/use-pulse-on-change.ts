"use client";

import { useState } from "react";

/**
 * Z16 (D-Z16 item 2; docs/04 §17.2) — exaggerated feedback: a surface pulses
 * once (`pulse-success`) when `key` changes to a non-null value after the
 * first render — a roster card the moment its student is checked in, never on
 * page load. Spread the result on the element:
 *
 *   const pulse = usePulseOnChange(arrived ? "in" : null);
 *   <li className={cn(..., pulse.className)} onAnimationEnd={pulse.onAnimationEnd}>
 *
 * The previous key is held in state and compared during render (React's
 * "storing information from previous renders"), so there is no effect and no
 * timer; the class drops when its animation ends. Under reduced motion the
 * utility does not animate and `animationend` never fires — the class stays,
 * harmless, until the next change.
 */
export function usePulseOnChange(key: string | null): {
  className: string | undefined;
  onAnimationEnd: (event: React.AnimationEvent) => void;
} {
  const [previous, setPrevious] = useState(key);
  const [pulsing, setPulsing] = useState(false);
  if (previous !== key) {
    setPrevious(key);
    if (key !== null) setPulsing(true);
  }
  return {
    className: pulsing ? "pulse-success" : undefined,
    onAnimationEnd: (event) => {
      if (event.target === event.currentTarget) setPulsing(false);
    },
  };
}
