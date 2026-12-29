"use client";

import type { ReactNode } from "react";
import { Send } from "lucide-react";

import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";

/**
 * The request form's own Send and Cancel inside its dialog (UI1): they stay at
 * the foot of the scrolling body, like every other dialog's buttons.
 */
export const REQUEST_DIALOG_ACTIONS =
  "sticky -bottom-4 z-10 -mx-4 -mb-4 flex flex-col gap-2 border-t border-border bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row-reverse sm:justify-start short:py-2";

/**
 * A teacher's request form in a dialog (Z3, D-Z03 item 6, docs/04 §11.12): a
 * page-header button opens the unchanged request form (`SessionRequestForm`,
 * `ClassRequestForm`) in the shared `DialogShell` — a full-screen sheet below
 * `md`. The form brings its own Send and Cancel, so the shell draws no footer;
 * a sent request closes the dialog and says so in a toast (the request is then
 * in the list on the page). Each open starts fresh (`DialogLauncher`).
 *
 * BUG5 (note 32): the Branches page opens the same dialog from a card's own
 * button (`trigger`), one per branch and kind, so each names its own `draft`.
 */
export function RequestDialog({
  label,
  title,
  description,
  cancelLabel,
  draft = "request",
  trigger,
  children,
}: {
  /** The page-header button's label. */
  label: string;
  title: string;
  description: string;
  cancelLabel: string;
  /** What was typed is kept under this name across a language or theme switch; unique on the page. */
  draft?: string;
  /** Another opener than the page-header button. */
  trigger?: (openDialog: () => void) => ReactNode;
  /** The form: told how to close the dialog, and how to report a sent request. */
  children: (controls: { close: () => void; sent: (message: string) => void }) => ReactNode;
}) {
  return (
    <DialogLauncher
      draft={draft}
      button={trigger ?? ((openDialog) => (
        <Button className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <Send className="size-4 rtl:-scale-x-100" aria-hidden />
          {label}
        </Button>
      ))}
      render={({ open, onOpenChange }) => (
        <DialogShell
          open={open}
          onOpenChange={onOpenChange}
          title={title}
          description={description}
          cancelLabel={cancelLabel}
          hideFooter
        >
          {children({
            close: () => onOpenChange(false),
            sent: (message) => {
              onOpenChange(false);
              notify("success", message);
            },
          })}
        </DialogShell>
      )}
    />
  );
}
