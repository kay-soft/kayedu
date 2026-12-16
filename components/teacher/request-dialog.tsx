"use client";

import type { ReactNode } from "react";
import { Send } from "lucide-react";

import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";

/**
 * A teacher's request form in a dialog (Z3, D-Z03 item 6, docs/04 §11.12): a
 * page-header button opens the unchanged request form (`SessionRequestForm`,
 * `ClassRequestForm`) in the shared `DialogShell` — a full-screen sheet below
 * `md`. The form brings its own Send and Cancel, so the shell draws no footer;
 * a sent request closes the dialog and says so in a toast (the request is then
 * in the list on the page). Each open starts fresh (`DialogLauncher`).
 */
export function RequestDialog({
  label,
  title,
  description,
  cancelLabel,
  children,
}: {
  /** The page-header button's label. */
  label: string;
  title: string;
  description: string;
  cancelLabel: string;
  /** The form: told how to close the dialog, and how to report a sent request. */
  children: (controls: { close: () => void; sent: (message: string) => void }) => ReactNode;
}) {
  return (
    <DialogLauncher
      draft="request"
      button={(openDialog) => (
        <Button className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <Send className="size-4 rtl:-scale-x-100" aria-hidden />
          {label}
        </Button>
      )}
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
