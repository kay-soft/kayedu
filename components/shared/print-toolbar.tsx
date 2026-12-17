"use client";

import { useEffect, useRef } from "react";
import { ArrowLeft, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { LinkButton } from "@/components/shared/link-button";

/**
 * On-screen controls for every print view (DES, docs/04 §14.10) — the ID
 * card, the A4 paper record and both session sheets. The way back sits at the
 * start as a ghost arrow (navigation, as on a detail page), Print is the one
 * primary at the end, and the hint says what this particular view prints.
 * It sticks to the top on a long sheet and is hidden from the printout
 * (`print:hidden`), so what comes out of the printer is only the sheet.
 *
 * `autoPrint` (AA7): the view was opened by a Print button, so the print window
 * opens by itself, once, when the sheet's pictures (a logo, a signature) are in.
 */
export function PrintToolbar({
  backHref,
  backLabel,
  title,
  hint,
  printLabel,
  autoPrint = false,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  hint: string;
  printLabel: string;
  autoPrint?: boolean;
}) {
  const printed = useRef(false);
  useEffect(() => {
    if (!autoPrint) return;
    const print = () => {
      if (printed.current) return;
      printed.current = true;
      window.print();
    };
    if (document.readyState === "complete") {
      const timer = setTimeout(() => {
        const pending = [...document.images].filter((image) => !image.complete);
        void Promise.allSettled(pending.map((image) => image.decode())).then(print);
      }, 0);
      return () => clearTimeout(timer);
    }
    window.addEventListener("load", print, { once: true });
    return () => window.removeEventListener("load", print);
  }, [autoPrint]);

  return (
    <div className="sticky top-0 z-10 border-b border-border bg-surface print:hidden">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-8">
        <LinkButton
          href={backHref}
          variant="ghost"
          className="-ms-3 w-fit shrink-0 text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
          {backLabel}
        </LinkButton>

        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-text-primary">{title}</h1>
          <p className="text-xs text-text-secondary">{hint}</p>
        </div>

        <Button
          type="button"
          className="w-full shrink-0 sm:w-auto"
          // The browser's own dialog is the print path — no server round-trip,
          // and the user keeps their printer, paper size and margins.
          onClick={() => window.print()}
        >
          <Printer className="size-4" aria-hidden />
          {printLabel}
        </Button>
      </div>
    </div>
  );
}
