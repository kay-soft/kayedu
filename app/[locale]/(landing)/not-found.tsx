"use client";

import { SearchX } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { AnchorButton } from "@/components/shared/link-button";
import { PublicHeader } from "@/components/shared/public-header";
import { ROUTES } from "@/lib/routes";

/**
 * A 404 under What is KayEdu? (Z14, added in CP-B). A **client** boundary on
 * purpose: Next renders a segment's not-found beside the page, and this page is
 * static (`dynamic = "error"`) — a server boundary's translations could read
 * the request before the page sets its locale. Like the locale-level 404, it
 * carries the public header itself (the group has no layout), with a way to
 * Explore.
 */
export default function LandingNotFound() {
  const locale = useLocale();
  const t = useTranslations("Shared.notFound");
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary">
      <PublicHeader />
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 pb-16 text-center">
        <span aria-hidden className="flex size-12 items-center justify-center rounded-full bg-surface-hover text-text-secondary">
          <SearchX className="size-6" />
        </span>
        <div className="flex max-w-md flex-col gap-1">
          <h1 className="text-xl font-semibold text-balance text-text-primary">{t("recordTitle")}</h1>
          <p className="text-sm text-pretty text-text-secondary">{t("recordDescription")}</p>
        </div>
        <AnchorButton href={`/${locale}${ROUTES.explore}`} variant="default">
          {t("home")}
        </AnchorButton>
      </main>
    </div>
  );
}
