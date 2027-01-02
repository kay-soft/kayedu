"use client";

import { Toast } from "@base-ui/react/toast";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, type RefObject } from "react";

import { useToastPlace } from "@/components/ui/toast-place";
import { cn } from "@/lib/utils";

/**
 * The one toast layer (docs/04-design-system.md §14.2) — every mutation
 * answers. Built on Base UI's `Toast` (already a dependency), with a global
 * manager so a toast can be raised from any client component or hook.
 *
 * Bottom-centre on a phone; the bottom **end** corner from `sm` (a logical
 * inset, so it sits on the left in Arabic); above an open window, and above any
 * bar or keyboard at the foot of the screen (`toast-place.ts`, UP1). Each closes by itself (AA1, D-AA1):
 * success and info after 6s, an error after 10s — long enough to read. Base UI
 * pauses every timer while the pointer is over the stack, keyboard focus is in
 * it or the window is in the background, and runs it again on leave. Leaving
 * is a fade; the small drop is skipped under `prefers-reduced-motion`.
 */
export const toastManager = Toast.createToastManager();

export type ToastKind = "success" | "error" | "info";

export const TOAST_TIMEOUT: Record<ToastKind, number> = { success: 6000, info: 6000, error: 10_000 };

export function notify(
  kind: ToastKind,
  title: string,
  options?: { description?: string; action?: { label: string; onClick: () => void } },
) {
  return toastManager.add({
    type: kind,
    title,
    description: options?.description,
    timeout: TOAST_TIMEOUT[kind],
    priority: kind === "error" ? "high" : "low",
    actionProps: options?.action
      ? { children: options.action.label, onClick: options.action.onClick }
      : undefined,
  });
}

const ICON = {
  success: { Icon: CheckCircle2, className: "text-success-fg" },
  error: { Icon: AlertCircle, className: "text-danger-fg" },
  info: { Icon: Info, className: "text-info-fg" },
} as const;

function ToastList({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const { toasts } = Toast.useToastManager();
  useToastPlace(viewport, toasts.length > 0);
  const t = useTranslations("Shared.toast");

  return toasts.map((toast) => {
    const kind = (toast.type as ToastKind | undefined) ?? "info";
    const { Icon, className } = ICON[kind] ?? ICON.info;
    return (
      <Toast.Root
        key={toast.id}
        toast={toast}
        className={cn(
          "flex w-full items-start gap-3 rounded-xl border border-border bg-surface p-3 pe-1.5 text-sm text-text-primary shadow-popover",
          // Z16 (docs/04 §17.2): it arrives on a short arc (`toast-arc`, up and in
          // from its corner's side) and leaves ease-in, sinking a little.
          "toast-arc transition-[opacity,translate] duration-(--motion-base)",
          "data-[ending-style]:opacity-0 data-[ending-style]:ease-(--ease-in) motion-safe:data-[ending-style]:translate-y-(--motion-distance-sm)",
          "data-[limited]:hidden",
        )}
      >
        <Icon className={cn("mt-0.5 size-5 shrink-0", className)} aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
          <Toast.Title className="font-medium text-pretty" />
          <Toast.Description className="text-text-secondary text-pretty" />
          {toast.actionProps ? (
            <Toast.Action className="mt-1.5 inline-flex h-11 w-fit md:h-9 items-center rounded-lg border border-border-control bg-surface px-3 text-sm font-medium transition-ui focus-ring hover:bg-surface-hover active:bg-surface-active" />
          ) : null}
        </div>
        <Toast.Close
          aria-label={t("close")}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary md:size-9 transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary"
        >
          <X className="size-4" aria-hidden />
        </Toast.Close>
      </Toast.Root>
    );
  });
}

/** Mounted once, in the locale root layout, so every experience shares it. */
export function Toaster() {
  const t = useTranslations("Shared.toast");
  const viewport = useRef<HTMLDivElement>(null);
  return (
    <Toast.Provider toastManager={toastManager} limit={4}>
      <Toast.Portal>
        <Toast.Viewport
          ref={viewport}
          data-toast-viewport=""
          aria-label={t("region")}
          className="fixed print:hidden inset-x-4 bottom-[calc(var(--toast-lift,0px)+1rem)] z-[70] mx-auto flex max-w-[22.5rem] flex-col-reverse gap-2 outline-none sm:inset-x-auto sm:end-6 sm:bottom-[calc(var(--toast-lift,0px)+1.5rem)] sm:mx-0 sm:w-[22.5rem]"
        >
          <ToastList viewport={viewport} />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
