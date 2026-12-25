"use client";

import { type ComponentProps } from "react";

import { useSyncNativeChecked } from "@/lib/ui/use-sync-native-checked";

/**
 * One native radio of a group whose choice React holds (AA13, D-AA13-2;
 * docs/04-design-system.md §5 "Checkbox & switch"). It draws nothing of its
 * own — the caller's classes dress it (an `sr-only peer` behind a card, or a
 * small `accent-*` dot) — but it posts what the screen shows, also after a
 * refused save (`useSyncNativeChecked`). `checked` is required on purpose: an
 * uncontrolled radio falls back to its first choice on React's form reset.
 */
export function Radio({
  checked,
  ...props
}: Omit<ComponentProps<"input">, "type" | "ref" | "checked" | "defaultChecked"> & { checked: boolean }) {
  const input = useSyncNativeChecked(checked);
  return <input {...props} ref={input} type="radio" checked={checked} />;
}
