"use client";

import { Suspense, useState, type MouseEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";

import { saveOwnLocaleAction } from "@/app/[locale]/account/locale-actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { keepDraftsAcrossSwitch, losesTypedData } from "@/lib/client/form-draft";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { routing } from "@/lib/i18n/routing";
import { cn } from "@/lib/utils";

/**
 * The language toggle (docs/04-design-system.md §5 "Language toggle") — the
 * one and only locale switch in the product. A circular button that shows the
 * code of the language you would *switch to*: "AR" while the UI is English,
 * "EN" while it is Arabic. Two states, so one button, not a dropdown and not
 * a two-segment track that makes you read which half is lit.
 *
 * For a signed-in person the click also saves the chosen language to their own
 * `User.locale` (`saveOwnLocaleAction`, Y1), so sign-in lands in the language
 * they last used; guests keep it in the `NEXT_LOCALE` cookie.
 *
 * It navigates to the *same route* in the other locale through next-intl's
 * `Link` (the existing locale-switching mechanism — there is no second one),
 * and carries the query string along, so a filtered Analytics view, a
 * paginated list or a `?next=` return path survives the switch. It **replaces**
 * the address and keeps the scroll (AA3), so Back still leaves the page rather
 * than changing the language back.
 *
 * **Nothing typed is lost (AA3, T45; docs/02 §8).** Every form on the page that
 * keeps a draft stores it before the page is rebuilt, and is rebuilt with it —
 * and only then: the toggle leaves a one-time marker for the page it switches,
 * without which no form is given a draft back (AA14, A4).
 * When something typed is in no draft — a form that keeps none, a typed code, a
 * chosen file — the toggle asks first and goes nowhere until it is answered.
 *
 * `useSearchParams` makes a client component bail out of static rendering up
 * to the nearest Suspense boundary, so the query-aware link sits inside one;
 * the fallback is the same button without the query, so there is never a
 * frame with no toggle.
 */
export function LocaleToggle({ className, persist = true }: { className?: string; persist?: boolean }) {
  return (
    <Suspense fallback={<ToggleLink query={null} className={className} persist={persist} />}>
      <ToggleWithQuery className={className} persist={persist} />
    </Suspense>
  );
}

function ToggleWithQuery({ className, persist }: { className?: string; persist: boolean }) {
  const searchParams = useSearchParams();
  // Rebuilt as a record that keeps repeated keys (`?a=1&a=2`), which
  // `Object.fromEntries` would collapse.
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of searchParams.entries()) {
    const existing = query[key];
    if (existing === undefined) query[key] = value;
    else query[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return <ToggleLink query={query} className={className} persist={persist} />;
}

/** A click that opens another tab leaves this page, and what is typed on it, alone. */
function opensElsewhere(event: MouseEvent): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function ToggleLink({
  query,
  className,
  persist,
}: {
  query: Record<string, string | string[]> | null;
  className?: string;
  /** Y19: false on the suspended and forced-change pages, whose account may save nothing. */
  persist: boolean;
}) {
  const t = useTranslations("LocaleToggle");
  const locale = useLocale();
  const pathname = usePathname();
  const [asking, setAsking] = useState(false);

  const target = routing.locales.find((loc) => loc !== locale) ?? routing.defaultLocale;
  const label = t(target === "ar" ? "toArabic" : "toEnglish");
  const href = query && Object.keys(query).length > 0 ? { pathname, query } : pathname;

  function leave(event: MouseEvent) {
    if (!opensElsewhere(event)) keepDraftsAcrossSwitch();
    // Y1 (D-Y01): a signed-in person's choice is also saved to their own
    // User.locale (a guest's is a no-op — the NEXT_LOCALE cookie keeps it).
    // Fire-and-forget: the navigation never waits on it and never fails on it.
    if (!persist) return;
    saveOwnLocaleAction(target).catch((error: unknown) => {
      console.warn("The language preference was not saved:", error);
    });
  }

  return (
    <>
      <Link
        href={href}
        locale={target}
        hrefLang={target}
        replace
        scroll={false}
        // Capture: the question comes before next-intl writes its language cookie.
        onClickCapture={(event) => {
          if (opensElsewhere(event) || !losesTypedData()) return;
          event.preventDefault();
          event.stopPropagation();
          setAsking(true);
        }}
        onClick={leave}
        aria-label={label}
        title={label}
        className={cn(
          // 44px hit area around a 36px visual (docs/04 §6).
          "group/toggle inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-ring",
          className,
        )}
      >
        <span
          aria-hidden
          className={cn(
            "flex size-9 items-center justify-center rounded-full border border-border-strong bg-surface",
            "text-xs font-bold text-text-primary shadow-card transition-ui",
            "group-hover/toggle:border-brand group-hover/toggle:bg-brand/10 group-hover/toggle:text-brand",
            "group-active/toggle:scale-95 group-active/toggle:bg-brand/15",
          )}
        >
          {t(target === "ar" ? "codeAr" : "codeEn")}
        </span>
      </Link>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="top-auto max-h-[85vh] rounded-t-xl">
          <DialogHeader>
            <DialogTitle>{t("unsavedTitle")}</DialogTitle>
            <DialogDescription>{t("unsavedDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse">
            <Button type="button" variant="outline" onClick={() => setAsking(false)}>
              {t("stay")}
            </Button>
            <Link
              href={href}
              locale={target}
              replace
              scroll={false}
              onClick={leave}
              className={buttonVariants({ variant: "danger-solid" })}
            >
              {t("switchAnyway")}
            </Link>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
