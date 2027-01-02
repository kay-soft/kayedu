"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { DialogShell } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/**
 * The one confirmation for a destructive or irreversible verb on a row or a
 * card (docs/04-design-system.md §14.6): the trigger, then the shared narrow
 * `DialogShell` — the title names the act, the description states the
 * consequence, Keep it / the solid destructive confirm.
 *
 * It posts the caller's existing form action with the same hidden fields the
 * one-tap form did, so the Server Action, its rules and its result shape are
 * untouched; the row keeps rendering the result (its inline error, or the
 * success toast). The dialog closes as the form submits.
 *
 * BUG1: `children` puts a field in the confirmation (how a payout was paid),
 * and `check` runs on the press of the confirm: `false` keeps the dialog open,
 * nothing sent and what was typed in place. It is a help, never the rule: the
 * action checks everything again.
 */
export function ConfirmAction({
  label,
  icon,
  variant = "ghost",
  triggerClassName,
  title,
  description,
  confirmLabel,
  cancelLabel,
  action,
  fields,
  disabled,
  tone = "destructive",
  iconOnly,
  children,
  check,
  onOpen,
}: {
  /** The trigger's label (already translated). */
  label: string;
  icon?: ReactNode;
  variant?: ComponentProps<typeof Button>["variant"];
  triggerClassName?: string;
  title: string;
  /** The consequence, in one or two sentences. */
  description: string;
  /** Defaults to the trigger's label. */
  confirmLabel?: string;
  /** Defaults to "Keep it" — wrong where nothing is kept (GO3: "Are you sure?" on an answer). */
  cancelLabel?: string;
  /** The form action the one-tap form used (`useActionState`'s, or a Server Action). */
  action: (formData: FormData) => void | Promise<void>;
  /** Hidden fields posted with it. */
  fields: Record<string, string | undefined>;
  disabled?: boolean;
  /**
   * `default` for a verb that is final but not destructive (approve, mark
   * paid): the confirm is the brand primary, not red.
   */
  tone?: "destructive" | "default";
  /** Show only the icon on the trigger; `label` becomes its accessible name. */
  iconOnly?: boolean;
  /** Fields of the confirmation itself, posted with `fields`. */
  children?: ReactNode;
  /** False keeps the dialog open and sends nothing; the caller says why in `children`. */
  check?: (formData: FormData) => boolean;
  onOpen?: () => void;
}) {
  const t = useTranslations("Shared");
  const [open, setOpen] = useState(false);
  // UP1: the window has closed, so the button it came from says it is working,
  // from the press until the caller lets it be pressed again.
  const [sent, setSent] = useState<"no" | "sent" | "working">("no");
  if (sent === "sent" && disabled) setSent("working");
  if (sent === "working" && !disabled) setSent("no");
  const working = sent === "working";

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (next) {
          onOpen?.();
          setSent("no");
        }
        setOpen(next);
      }}
      size="narrow"
      trigger={
        <Button
          type="button"
          variant={variant}
          disabled={disabled}
          aria-busy={working || undefined}
          className={triggerClassName}
          aria-label={iconOnly ? label : undefined}
          title={iconOnly ? label : undefined}
        >
          {working ? <Spinner /> : icon}
          {iconOnly ? null : label}
        </Button>
      }
      title={title}
      description={description}
      cancelLabel={cancelLabel ?? t("keep")}
      submitLabel={confirmLabel ?? label}
      submitVariant={tone}
      formProps={{
        action,
        onSubmit: (event) => {
          if (check && !check(new FormData(event.currentTarget))) {
            event.preventDefault();
            return;
          }
          setSent("sent");
          setOpen(false);
        },
      }}
    >
      {Object.entries(fields).map(([name, value]) =>
        value === undefined ? null : <input key={name} type="hidden" name={name} value={value} />,
      )}
      {children}
    </DialogShell>
  );
}
