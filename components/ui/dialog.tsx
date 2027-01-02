"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * The add-entity dialog pattern (docs/04-design-system.md §5 "Dialog"):
 * a centered modal from `sm` up, a **full-screen sheet below `sm`** per the
 * existing modal→sheet rule (docs/04 §6). One implementation for every
 * "Add X" flow, so a new entity screen reuses it rather than re-inventing a
 * modal.
 *
 * Wraps Base UI's Dialog primitives — already a dependency (`components/ui/
 * button.tsx` uses the same package) — so no new library is introduced.
 */
const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

function DialogContent({
  className,
  children,
  showClose = true,
  backdropClassName,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Popup> & {
  showClose?: boolean;
  /** W5: the role switcher dims nothing from `sm` up, where it is a header panel. */
  backdropClassName?: string;
}) {
  const t = useTranslations("Shared");
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        className={cn(
          // Staging (Z16, docs/04 §17.2): the backdrop fades in with the panel
          // and out a step faster.
          "fixed inset-0 z-50 bg-sidebar/50 transition-opacity duration-(--motion-slow) ease-(--ease-out)",
          "data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
          "data-[ending-style]:duration-(--motion-base) data-[ending-style]:ease-(--ease-in)",
          backdropClassName,
        )}
      />
      <DialogPrimitive.Popup
        className={cn(
          // Mobile: a full-screen sheet — no floating card on a 375px phone.
          // `dense` (docs/04 §15): controls inside a dialog may be 40px from md.
          "dense fixed inset-0 z-50 flex flex-col overflow-y-auto bg-surface outline-none",
          // Opacity, scale and translate only (DES, docs/04 §14.1a) — it had
          // been `transition-all`, which also animated the insets on a resize.
          // Z16 (§17.2): it enters ease-out over --motion-slow and leaves
          // ease-in over --motion-base; on a phone it comes up from the bottom
          // edge (a full-screen sheet and a bottom sheet alike), from sm it
          // scales in. Reduced motion: the global rule makes it a cut.
          "transition-[opacity,scale,translate] duration-(--motion-slow) ease-(--ease-out)",
          "data-[ending-style]:duration-(--motion-base) data-[ending-style]:ease-(--ease-in)",
          "data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
          "max-sm:data-[starting-style]:translate-y-full max-sm:data-[ending-style]:translate-y-full",
          // Nothing in a dialog that is animating out takes input (DES).
          "data-[ending-style]:pointer-events-none",
          // Desktop: a centered card. Horizontally by symmetric insets and
          // auto margins — direction-agnostic. (SYS: it was `start-1/2` plus a
          // physical `-translate-x-1/2`, which in RTL resolves `start` to
          // `right` and pushed every dialog half its width off-centre.)
          // DES: a 16px gutter until the max width takes over.
          "sm:inset-x-0 sm:bottom-auto sm:top-1/2 sm:mx-auto sm:max-h-[85vh] sm:w-[calc(100%-2rem)]",
          "sm:max-w-lg sm:-translate-y-1/2 sm:rounded-xl",
          // UI1 (D-UI1-3): on a very short window it takes the height there is.
          "short:sm:max-h-[calc(100dvh-1rem)]",
          "shadow-dialog sm:ring-1 sm:ring-foreground/10",
          "sm:data-[starting-style]:scale-95 sm:data-[ending-style]:scale-95",
          className,
        )}
        {...props}
      >
        {showClose ? (
          <DialogPrimitive.Close
            className="absolute end-3 top-0.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary active:bg-surface-active sm:top-1.5 sm:size-9"
            aria-label={t("close")}
          >
            <X className="size-5 sm:size-4" aria-hidden />
          </DialogPrimitive.Close>
        ) : null}
        {children}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        // Y4 (docs/04 §15): a 16px gutter at every width, a 12px band above and below.
        "flex flex-col gap-1 border-b border-border px-4 py-3 pe-14 short:py-2",
        className,
      )}
      {...props}
    />
  );
}

function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      // `@container`: what is inside a dialog body lays itself out by the body's own
      // width (docs/04 §15), not the viewport's — a 42rem dialog on a 1440px screen
      // is still a 42rem dialog.
      className={cn("@container flex-1 p-4", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      // UP1: a toast stands above a window's own buttons.
      data-bottom-bar=""
      className={cn(
        // The device's safe area under the stacked buttons on a phone (DES).
        "flex flex-col gap-2 border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end short:pt-2 short:pb-2",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn("text-base font-semibold text-text-primary", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-sm text-text-secondary", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogClose,
};
