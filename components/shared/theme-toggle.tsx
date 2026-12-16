"use client";

import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { saveOwnThemeAction } from "@/app/[locale]/account/theme-actions";
import { pickTheme } from "@/lib/client/theme";
import { cn } from "@/lib/utils";

/**
 * The light/dark toggle (AA3, T19; docs/04 §5 "Theme toggle") — beside the
 * language toggle in every shell, and the same size and shape. It shows what
 * you would *switch to*, like the language toggle: a moon in light, a sun in
 * dark. Until someone picks, the app follows the device.
 *
 * Both faces are always rendered and the theme class shows one (`dark:`), so it
 * is right on the first paint without knowing the theme in React.
 */
export function ThemeToggle({
  className,
  persist = true,
}: {
  className?: string;
  /** False on the suspended and forced-change pages, whose account may save nothing (Y19). */
  persist?: boolean;
}) {
  const t = useTranslations("ThemeToggle");

  return (
    <button
      type="button"
      onClick={() => {
        const next = document.documentElement.classList.contains("dark") ? "light" : "dark";
        pickTheme(next);
        if (!persist) return;
        // Fire-and-forget, as the language toggle: a guest's is a no-op.
        saveOwnThemeAction(next).catch((error: unknown) => {
          console.warn("The theme preference was not saved:", error);
        });
      }}
      className={cn(
        // 44px hit area around a 36px visual (docs/04 §6).
        "group/theme inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-ring",
        className,
      )}
    >
      <span className="sr-only dark:hidden">{t("toDark")}</span>
      <span className="hidden dark:sr-only dark:inline">{t("toLight")}</span>
      <span
        aria-hidden
        className={cn(
          "flex size-9 items-center justify-center rounded-full border border-border-strong bg-surface",
          "text-text-primary shadow-card transition-ui",
          "group-hover/theme:border-brand group-hover/theme:bg-brand/10 group-hover/theme:text-brand",
          "group-active/theme:scale-95 group-active/theme:bg-brand/15",
        )}
      >
        <Moon className="size-4 dark:hidden" />
        <Sun className="hidden size-4 dark:block" />
      </span>
    </button>
  );
}
