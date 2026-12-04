import { getTranslations } from "next-intl/server";
import { ExternalLink, MapPin } from "lucide-react";

import { AnchorButton } from "@/components/shared/link-button";
import { cn } from "@/lib/utils";

/**
 * A branch's location (Y15, D-Y15): its address line and an "Open in Maps"
 * button — the branch pages of Explore and Discover. `mapUrl` has already
 * passed `safeMapUrl` (an https Google Maps link); it opens in a new tab.
 * Renders nothing when neither is set.
 */
export async function BranchLocation({
  address,
  mapUrl,
  className,
}: {
  address: string | null;
  mapUrl: string | null;
  className?: string;
}) {
  if (!address && !mapUrl) return null;
  const t = await getTranslations("Explore.branch");

  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4", className)}>
      {address ? (
        <p className="flex min-w-0 items-start gap-2 text-sm text-text-secondary">
          <MapPin className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <span className="sr-only">{t("addressLabel")}: </span>
          <span className="min-w-0 break-words">{address}</span>
        </p>
      ) : null}
      {mapUrl ? (
        <AnchorButton
          href={mapUrl}
          target="_blank"
          rel="noopener noreferrer"
          variant="outline"
          className="w-full shrink-0 sm:w-auto"
        >
          <MapPin className="size-4" aria-hidden />
          {t("openInMaps")}
          <ExternalLink className="size-3.5 text-text-muted" aria-hidden />
          <span className="sr-only">{t("opensInNewTab")}</span>
        </AnchorButton>
      ) : null}
    </div>
  );
}
