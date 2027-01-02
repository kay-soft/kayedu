"use client";

import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function SubmitButton({
  children,
  className,
  variant,
  disabled,
  pendingLabel,
  pending: pendingProp,
  name,
  value,
  onClick,
}: {
  children: React.ReactNode;
  /** Shown instead of the label while the form submits ("Signing in…"). */
  pendingLabel?: React.ReactNode;
  className?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  /** Held disabled by the form itself — e.g. an unconfirmed double-booking (R3). */
  disabled?: boolean;
  /**
   * A form submitted through `startTransition` (Y1 — `useKeptForm`, which keeps
   * what was typed) is not a `<form action>`, so `useFormStatus` never reports
   * it: that form passes its action's pending flag here.
   */
  pending?: boolean;
  /** A form with two submit buttons (Z3: Publish / Save as draft) tells the action which was pressed. */
  name?: string;
  value?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const t = useTranslations("Shared");
  const status = useFormStatus();
  const pending = pendingProp ?? status.pending;

  return (
    <Button
      type="submit"
      name={name}
      value={value}
      onClick={onClick}
      variant={variant}
      disabled={pending || disabled}
      aria-busy={pending || undefined}
      className={cn("h-11 px-4 md:dense:h-10", className)}
    >
      {pending ? <Spinner /> : null}
      {pending && pendingLabel ? pendingLabel : children}
      {pending && !pendingLabel ? <span className="sr-only">{t("working")}</span> : null}
    </Button>
  );
}
