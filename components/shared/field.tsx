"use client";

import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { FieldError } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";

/**
 * One labelled form control with its hint and error. Every people form is
 * built from these, so spacing, label size and error placement stay identical
 * across screens instead of being re-invented per form (docs/04 §4).
 *
 * `optional` is the mandatory form convention (docs/04 §5 "Form fields"): a
 * field that is genuinely always optional gets a dimmed "(optional)" beside
 * its label, so staff never have to guess or hit a validation error to find
 * out. Never set it on a field that is *conditionally* required (e.g. "phone
 * or email") — a hint sentence says that better than a wrong "(optional)" tag.
 */
export function Field({
  id,
  label,
  optional,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  /** Already-translated message; the caller owns the i18n lookup. */
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("Shared");
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  // DES (docs/04 §14.1): a screen reader hears *why* a field is invalid — the
  // hint and the error are wired to the control. Only for a plain text field
  // (Input / Textarea / a DOM element), where the props reach the DOM; a
  // composite control (Select, DatePicker) is described by its own label.
  const control =
    isValidElement(children) &&
    (typeof children.type === "string" || children.type === Input || children.type === Textarea)
      ? cloneElement(children as ReactElement<Record<string, unknown>>, {
          "aria-describedby":
            (children.props as Record<string, unknown>)["aria-describedby"] ?? describedBy,
          "aria-invalid":
            (children.props as Record<string, unknown>)["aria-invalid"] ?? (error ? true : undefined),
        })
      : children;

  return (
    // 8px from the label to the field (docs/04 §15); a hint or error sits 4px
    // under the field it belongs to (the `-mt-1`s below).
    <div className={`flex min-w-0 flex-col gap-2 ${className ?? ""}`}>
      <Label htmlFor={id}>
        {label}
        {optional ? (
          <span className="font-normal text-text-muted">{t("optional")}</span>
        ) : null}
      </Label>
      {control}
      {hint ? (
        <p id={hintId} className="-mt-1 text-xs text-text-secondary">
          {hint}
        </p>
      ) : null}
      {error ? (
        <div className="-mt-1">
          <FieldError id={errorId}>{error}</FieldError>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Related fields side by side (Y4, docs/04 §15): first + last name, date +
 * time, price + cut, phone + alternate phone. The columns come from the width
 * of the **container** the grid sits in — the dialog body, a `FormSection`, a
 * `Card` that is a container — never the screen's, so the same fields pair up
 * in a 42rem dialog on a 1440px monitor and stack in a 343px phone sheet.
 * `cols={2}` pairs from 24rem; `cols={3}` goes 2-up from 24rem and 3-up from
 * 32rem. A field that wants the whole row takes `col-span-full`. The grid is
 * its own container (a wrapper), so it works in an inline edit row or a card as
 * well as in a dialog; `className` lands on that wrapper.
 */
export function FieldGrid({
  cols = 2,
  className,
  children,
}: {
  cols?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("@container min-w-0", className)}>
      <div className={cn("grid items-start gap-3 @sm:grid-cols-2", cols === 3 && "@lg:grid-cols-3")}>
        {children}
      </div>
    </div>
  );
}

/** A label→value pair, used by the detail panels and the paper printout. */
export function DetailRow({
  label,
  value,
  ltr,
  phone,
  stacked,
  children,
}: {
  label: string;
  value?: string | null;
  /** A value that is not plain text (a badge, a computed label), laid out as every other row (UI1). */
  children?: ReactNode;
  /** Phone numbers and emails stay LTR in both locales (docs/04 §7). */
  ltr?: boolean;
  /** A phone: shown in the one display form, `+20 101 234 5678`, LTR (U4). */
  phone?: boolean;
  /** Keep the label over the value at every width — for a half-width column,
   *  where a side label left an email too narrow to fit (DES, docs/04 §14.10). */
  stacked?: boolean;
}) {
  const shown = phone ? formatPhone(value) : value;
  return (
    // Y4 (docs/04 §15): the label sits beside the value only when the card is
    // 24rem wide (a container query) — a one-third side column at 1280px is not,
    // and a 9rem label had left its value a 40px sliver.
    <div className="@container border-b border-border-subtle last:border-0">
      <div
        className={cn(
          "flex flex-col gap-0.5 py-2",
          !stacked && "@sm:flex-row @sm:items-baseline @sm:gap-3",
        )}
      >
        <span className={cn("text-xs font-medium text-text-secondary", !stacked && "@sm:w-32 @sm:shrink-0")}>
          {label}
        </span>
        <span className="min-w-0 text-sm break-words text-text-primary">
          {children ? children : shown && shown.length > 0 ? ltr || phone ? <Ltr>{shown}</Ltr> : shown : "—"}
        </span>
      </div>
    </div>
  );
}

/**
 * A titled group of fields inside a form that lives in a card (R10b, the edit
 * form on the student and teacher pages): a 14px semibold heading, an optional
 * one-line hint, then the fields. Groups are separated by a hairline, not
 * boxed — a bordered `FormSection` inside a `Card` would be a card in a card.
 * (`FormSection` in `dialog-shell.tsx` is the boxed form of the same idea,
 * for a dialog body.)
 */
export function FormGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t border-border-subtle pt-5 first:border-t-0 first:pt-0">
      <header>
        <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
        {description ? (
          <p className="mt-0.5 text-xs text-text-muted">{description}</p>
        ) : null}
      </header>
      {children}
    </section>
  );
}
