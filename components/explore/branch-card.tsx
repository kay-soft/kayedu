import type { ReactNode } from "react";
import { MapPin } from "lucide-react";

import { PausedNote } from "@/components/explore/paused-note";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * A branch card (Y15, D-Y15) — Explore's Branches view and Discover's
 * Branches tab: the logo, the name in the active locale, the address when the
 * branch set one, and one muted line the caller supplies (Discover: how many
 * classes are open; Explore: a hint). The whole card is the link; equal size
 * in its grid (`BranchCardGrid`).
 */
export function BranchCard({
  href,
  name,
  logoUrl,
  themeColor,
  address,
  pausedUntil,
  hint,
}: {
  href: string;
  name: string;
  logoUrl: string | null;
  themeColor: string;
  address: string | null;
  pausedUntil: Date | null;
  hint: ReactNode;
}) {
  return (
    <Link
      href={href}
      data-branch-card
      className={cn(
        "flex h-full min-h-16 items-start gap-3 rounded-xl border border-border bg-surface p-4 shadow-card transition-ui focus-ring",
        "hover:border-border-strong hover:shadow-card-hover motion-safe:hover:-translate-y-0.5",
      )}
    >
      <BrandAvatar name={name} logoUrl={logoUrl} themeColor={themeColor} size="lg" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="block truncate font-semibold text-text-primary">{name}</span>
        {address ? (
          <span className="flex min-w-0 items-start gap-1.5 text-sm text-text-secondary">
            <MapPin className="mt-0.5 size-3.5 shrink-0 text-text-muted" aria-hidden />
            <span className="line-clamp-2 min-w-0">{address}</span>
          </span>
        ) : null}
        {pausedUntil ? <PausedNote until={pausedUntil} /> : null}
        <span className="block truncate text-sm text-text-muted">{hint}</span>
      </span>
    </Link>
  );
}

/** Branch cards: one column at 375px, two from `sm`, three from `lg`, rows of one height. */
export function BranchCardGrid({ children }: { children: ReactNode }) {
  return <ul className="grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</ul>;
}
