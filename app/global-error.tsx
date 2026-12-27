"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Cairo } from "next/font/google";

import { buttonVariants } from "@/components/ui/button";
import { applyTheme } from "@/lib/client/theme";
import { reportBrowserError } from "@/lib/monitoring/browser";
import texts from "@/messages/global-error.json";
import "./globals.css";

const cairo = Cairo({ variable: "--font-sans", subsets: ["arabic", "latin"] });

const noChange = () => () => undefined;

/**
 * The last screen (GO4, SEC-75): shown when the root layout itself fails, where
 * no `error.tsx` can stand. It replaces the whole document, so there is no
 * translation provider: its words are the same as every error screen's, in a small
 * file of their own (`messages/global-error.json`, held to `Shared.error` by
 * `check:messages`), and the language is the address's.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const segment = useSyncExternalStore(
    noChange,
    () => window.location.pathname.split("/")[1] ?? "",
    () => "en",
  );
  const locale = segment === "ar" ? "ar" : "en";
  const t = texts[locale];

  useEffect(() => {
    applyTheme();
    reportBrowserError(error, "global");
  }, [error]);

  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} className={`${cairo.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col bg-canvas text-text-primary">
        <title>KayEdu</title>
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
          <div className="flex max-w-md flex-col gap-1">
            <h1 className="text-lg font-semibold">{t.title}</h1>
            <p className="text-sm text-text-secondary">{t.description}</p>
          </div>
          <div className="grid w-full max-w-xs gap-2 sm:flex sm:w-auto sm:max-w-none">
            <button type="button" onClick={reset} className={buttonVariants()}>
              {t.retry}
            </button>
            {/* A full load on purpose: the layout that failed must be built again. */}
            <a href={`/${locale}`} className={buttonVariants({ variant: "outline" })}>
              {t.home}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
