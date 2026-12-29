"use client";

import { useEffect, useTransition } from "react";
import { Check, MonitorSmartphone } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { lookForInstalledApp, openInstallWindow, useHomeScreenWay } from "@/lib/client/home-screen";
import type { HomeScreenWay } from "@/lib/home-screen";

/** The steps of each way, in order; their words are `Account.homeScreen.steps.<way>.<step>`. */
const STEPS = {
  iosSafari: ["share", "add", "confirm"],
  iosOther: ["safari", "share", "add"],
  menu: ["open", "choose", "confirm"],
  macSafari: ["file", "confirm"],
} as const satisfies Partial<Record<HomeScreenWay, readonly string[]>>;

/**
 * Account → App → "Add to home screen" (BUG9, note 43, D-BUG9-4; docs/04
 * §11.20): the browser's own install window where there is one, else the few
 * steps of the browser in use. What a browser can do is known only in it, so the
 * card says nothing about it until the page has woken up.
 */
export function HomeScreenCard() {
  const t = useTranslations("Account.homeScreen");
  const way = useHomeScreenWay();
  const [opening, startOpening] = useTransition();
  useEffect(() => void lookForInstalledApp(), []);

  return (
    <Card>
      {/* The words come a moment after the page: read out when they do. */}
      <CardContent className="flex min-h-24 flex-col gap-4" aria-live="polite">
        {way === "installed" ? (
          <p className="flex items-start gap-2 text-sm text-text-primary">
            <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            {t("installed")}
          </p>
        ) : way === "button" ? (
          <>
            <p className="text-sm text-text-secondary">{t("button.hint")}</p>
            <Button type="button" className="h-11 w-full px-4 sm:w-fit" disabled={opening} onClick={() => startOpening(openInstallWindow)}>
              <MonitorSmartphone className="size-4" aria-hidden />
              {t("button.label")}
            </Button>
          </>
        ) : way === "other" ? (
          <p className="text-sm text-text-secondary">{t("other")}</p>
        ) : way ? (
          <>
            <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm text-text-primary marker:text-text-muted">
              {STEPS[way].map((step) => (
                <li key={step}>{t(`steps.${way}.${step}`)}</li>
              ))}
            </ol>
            {way === "menu" ? <p className="text-xs text-text-muted">{t("maybeThere")}</p> : null}
            {way === "iosSafari" || way === "iosOther" ? <p className="text-xs text-text-muted">{t("signInAgain")}</p> : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
