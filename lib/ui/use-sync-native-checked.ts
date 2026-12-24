"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Keeps a native checkbox or radio equal to what the screen shows (AA-FINAL,
 * AA13 — D-AA13-2; docs/02-architecture.md §7).
 *
 * React 19 resets a `<form action>` after every answer, and a reset puts each
 * native box back to its `defaultChecked`, which React sets only when the
 * input is first drawn. So after a refused save the screen still showed one
 * choice while the next submit posted the first one. With `defaultChecked`
 * kept equal to `shown`, a reset puts back exactly what is on screen.
 *
 * Returns the ref to put on the native input.
 *
 * `Checkbox` and `Radio` (`components/ui/`) are its only callers: a form uses
 * those, never a raw named `<input type="radio">` (`check:design`).
 */
export function useSyncNativeChecked(shown: boolean): RefObject<HTMLInputElement | null> {
  const input = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const box = input.current;
    if (!box) return;
    box.defaultChecked = shown;
    box.checked = shown;
  }, [shown]);
  return input;
}
