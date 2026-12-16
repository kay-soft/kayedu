"use client";

import * as React from "react";

import { useDraftText } from "@/lib/client/form-draft";
import { cn } from "@/lib/utils";

/** AA3: inside a `FormDraft`, a named field the form leaves uncontrolled keeps what was typed (docs/02 §8). */
function Textarea({ className, onInput, defaultValue, ...props }: React.ComponentProps<"textarea">) {
  const draft = useDraftText({
    name: props.name,
    id: props.id,
    controlled: props.value !== undefined,
    defaultValue,
  });
  return (
    <textarea
      data-slot="textarea"
      onInput={(event) => {
        draft.changed(event.currentTarget);
        onInput?.(event);
      }}
      {...(props.value === undefined ? { defaultValue: draft.defaultValue } : {})}
      className={cn(
        "flex min-h-24 w-full min-w-0 rounded-lg border border-border-control bg-surface px-3 py-2 text-sm text-foreground shadow-xs transition-ui outline-none hover:border-border-control-hover",
        "placeholder:text-text-placeholder",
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

export { Textarea };
