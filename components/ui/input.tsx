"use client";

import * as React from "react";

import { useDraftText } from "@/lib/client/form-draft";
import { toAsciiDigits } from "@/lib/digits";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";

/**
 * Postel (Z16, D-Z16 item 3; docs/04 §17.5): accept every reasonable format,
 * then show the normal one. On blur, an uncontrolled field shows what the
 * server will store: a phone that parses (any spacing, `0020…`, Arabic-Indic
 * digits) becomes `+20 101 234 5678` — the display form the server already
 * accepts (U4) — and a numeric field's Arabic-Indic digits become Latin. A
 * value that does not parse is left exactly as typed (the server stays the
 * authority and says why). A controlled field (`value`) is its owner's to
 * change, so it is left alone.
 */
function showNormalised(element: HTMLInputElement, type: string | undefined, inputMode: string | undefined) {
  if (element.readOnly || element.disabled) return;
  const typed = element.value;
  let shown = typed;
  if (type === "tel") {
    const phone = normalizePhone(typed);
    if (phone) shown = formatPhone(phone);
  } else if (inputMode === "numeric" || inputMode === "decimal") {
    shown = toAsciiDigits(typed);
  }
  if (shown !== typed) element.value = shown;
}

/** AA3: inside a `FormDraft`, a named field the form leaves uncontrolled keeps what was typed (docs/02 §8). */
function Input({ className, type, onBlur, onInput, defaultValue, ...props }: React.ComponentProps<"input">) {
  const draft = useDraftText({
    name: props.name,
    id: props.id,
    type,
    controlled: props.value !== undefined,
    defaultValue,
  });
  return (
    <input
      type={type}
      data-slot="input"
      onBlur={(event) => {
        if (props.value === undefined) showNormalised(event.currentTarget, type, props.inputMode);
        draft.changed(event.currentTarget);
        onBlur?.(event);
      }}
      onInput={(event) => {
        draft.changed(event.currentTarget);
        onInput?.(event);
      }}
      {...(props.value === undefined ? { defaultValue: draft.defaultValue } : {})}
      className={cn(
        // 44px min touch target (docs/04 §6) — inputs are used at the desk; 40px from md
        // inside a dense surface (docs/04 §15).
        "flex h-11 md:dense:h-10 w-full min-w-0 rounded-lg border border-border-control bg-surface px-3 py-2 text-sm text-foreground shadow-xs transition-ui outline-none hover:border-border-control-hover",
        "placeholder:text-text-placeholder selection:bg-brand selection:text-brand-foreground",
        "file:inline-flex file:border-0 file:bg-transparent file:text-sm file:font-medium",
        "focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        // Read-only looks read-only (an invitation's fixed email), DES §14.1.
        "read-only:bg-surface-subtle read-only:text-text-secondary read-only:hover:border-border-control",
        "aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-danger/20",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
