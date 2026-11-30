import type { ReactNode } from "react";

/**
 * One titled group inside a teacher's request form (Y9): a small heading and
 * its fields, no card — the form already sits in one (docs/04 §15: a card of
 * one or two fields is not a card). A `<fieldset>` so a screen reader hears
 * the group's name before its fields.
 */
export function RequestFormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="@container flex min-w-0 flex-col gap-3">
      <legend className="mb-3 flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-text-primary">{title}</span>
        {description ? <span className="text-xs text-text-muted">{description}</span> : null}
      </legend>
      {children}
    </fieldset>
  );
}
