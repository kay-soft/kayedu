"use client";

import { useLocale } from "next-intl";

import { ErrorState } from "@/components/shared/error-state";
import { PublicHeader } from "@/components/shared/public-header";
import { ROUTES } from "@/lib/routes";

/**
 * What is KayEdu?'s error boundary (Z14, added in CP-B). The group has no
 * layout — the page draws its own public shell — so, like the locale-level
 * boundary, this carries the public header (mark + language) itself, and its
 * way home is Explore.
 */
export default function LandingError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const locale = useLocale();
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary">
      <PublicHeader />
      <main className="flex-1">
        <ErrorState boundary="(landing)" error={error} reset={reset} homeHref={`/${locale}${ROUTES.explore}`} />
      </main>
    </div>
  );
}
