"use client";

import { useSyncExternalStore } from "react";
import { Maximize, Minimize } from "lucide-react";
import { useTranslations } from "next-intl";

import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/** Full screen by the browser's own key (F11): a page may see it, and may not leave it. */
const BY_KEY = "(display-mode: fullscreen)";

function subscribe(changed: () => void): () => void {
  const byKey = window.matchMedia(BY_KEY);
  document.addEventListener("fullscreenchange", changed);
  byKey.addEventListener("change", changed);
  return () => {
    document.removeEventListener("fullscreenchange", changed);
    byKey.removeEventListener("change", changed);
  };
}

const isFull = () => document.fullscreenElement !== null || window.matchMedia(BY_KEY).matches;
const isSupported = () => document.fullscreenEnabled === true;
const never = () => () => {};

/**
 * Full screen and back (docs/04 §5 "Full-screen button"), in the signed-in top
 * bars from `md`: a phone's browser has no use for it, and an iPhone's can not do
 * it. The icon follows the browser, so Esc and F11 change it too. It lasts while
 * the person moves inside the app; a reload ends it, which is the browser's rule.
 */
export function FullscreenToggle() {
  const t = useTranslations("Shell.fullscreen");
  const full = useSyncExternalStore(subscribe, isFull, () => false);
  const supported = useSyncExternalStore(never, isSupported, () => true);
  if (!supported) return null;

  const label = t(full ? "exit" : "enter");
  const Icon = full ? Minimize : Maximize;

  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (full) notify("info", t("useKey"));
      else await document.documentElement.requestFullscreen();
    } catch {
      notify("error", t("failed"));
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={label}
      // The theme toggle's own size and shape: a 36px face in a 44px target.
      className="group/full hidden size-11 shrink-0 items-center justify-center rounded-full focus-ring md:inline-flex"
    >
      <span
        aria-hidden
        className={cn(
          "flex size-9 items-center justify-center rounded-full border border-border-strong bg-surface",
          "text-text-primary shadow-card transition-ui",
          "group-hover/full:border-brand group-hover/full:bg-brand/10 group-hover/full:text-brand",
          "group-active/full:scale-95 group-active/full:bg-brand/15",
        )}
      >
        <Icon className="size-4" />
      </span>
    </button>
  );
}
