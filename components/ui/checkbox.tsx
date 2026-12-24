"use client";

import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Check, Minus } from "lucide-react";

import { draftName, useDraftForm, useDraftState } from "@/lib/client/form-draft";
import { cn } from "@/lib/utils";

/**
 * The product's checkbox (docs/04-design-system.md §5 "Checkbox & switch").
 *
 * Replaces the raw `<input type="checkbox" className="accent-[…]">` the
 * permissions matrix and the two class-request forms were using: `accent-color`
 * tints the OS control but leaves its size, radius, focus ring and disabled
 * treatment to the browser, so the densest screen in the product (the
 * permission grid) was drawn by the operating system rather than the design
 * system. Base UI's Checkbox renders the box itself and still posts a real
 * form value from `name`, so no form's payload changes.
 */
function Checkbox({
  className,
  indeterminate,
  checked,
  defaultChecked,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  // AA3: an uncontrolled, named box keeps its tick inside a `FormDraft` (docs/02 §8).
  const kept = useDraftForm() !== null && checked === undefined && props.name !== undefined;
  const [on, setOn] = useDraftState(kept ? draftName(props.name!, props.id) : null, defaultChecked ?? false);

  // What the box shows. Base UI posts it through a hidden native checkbox whose `checked`
  // React sets, but never its `defaultChecked`; React 19 resets a `<form action>` after every
  // answer, and a reset puts each box back to its `defaultChecked`. So after a refused submit
  // the box still looked ticked while the next submit posted it unticked — a conflict tick
  // given before the answer came back was never sent, and Save kept coming back refused
  // (AA-FINAL, found by AA6's Overtime test). Keep the native box equal to what is shown:
  // `defaultChecked` always, and `checked` again after a reset (layout effects run after it).
  const [uncontrolled, setUncontrolled] = React.useState(defaultChecked ?? false);
  const shown = Boolean(kept ? on : (checked ?? uncontrolled));
  const nativeInput = React.useRef<HTMLInputElement | null>(null);
  React.useLayoutEffect(() => {
    const input = nativeInput.current;
    if (!input) return;
    input.defaultChecked = shown;
    input.checked = shown;
  }, [shown]);

  return (
    <CheckboxPrimitive.Root
      indeterminate={indeterminate}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md border border-border-control-hover bg-surface",
        // Z16 (Fitts, docs/04 §17.5): a 44px hit area below md around the 20px box.
        "relative after:absolute after:-inset-3 md:after:hidden",
        "transition-ui-fast outline-none",
        "hover:border-brand hover:bg-brand/5",
        "focus-visible:ring-3 focus-visible:ring-brand/25 focus-visible:border-brand",
        "data-[checked]:border-brand data-[checked]:bg-brand data-[checked]:text-brand-foreground",
        "data-[indeterminate]:border-brand data-[indeterminate]:bg-brand data-[indeterminate]:text-brand-foreground",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
      inputRef={nativeInput}
      checked={kept ? on : checked}
      defaultChecked={kept ? undefined : defaultChecked}
      onCheckedChange={(next, details) => {
        if (kept) setOn(next);
        onCheckedChange?.(next, details);
        if (!kept && checked === undefined && !details.isCanceled) setUncontrolled(next);
      }}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center">
        {indeterminate ? (
          <Minus className="size-3.5" />
        ) : (
          <Check className="size-3.5" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
