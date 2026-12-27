import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";

/**
 * **The one amount field with arrows** (BUG1 note 9, docs/04 §5): an EGP amount
 * whose arrows move by 1 EGP and stop at 0, while any amount with piastres
 * (250.50) can still be typed. That is what a browser does with `step="any"`:
 * the arrows go by 1 and nothing typed is "not a step". `step="0.01"` made
 * every press one piastre (`check:design` refuses it).
 *
 * A field that is an amount or a percent by turns (the branch's cut) passes
 * `step={1} max={100}` while it is a percent. The server parses and bounds the
 * value whatever the browser let through (`parseEgpToPiastres`).
 */
export function MoneyInput(props: Omit<ComponentProps<typeof Input>, "type" | "dir" | "inputMode">) {
  return <Input min={0} step="any" {...props} type="number" dir="ltr" inputMode="decimal" />;
}
