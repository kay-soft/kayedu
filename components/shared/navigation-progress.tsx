"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** A link that redirects back to the page it was on never changes the address: give up then. */
const GIVE_UP_MS = 12_000;

/**
 * A thin line along the top of the window while the next page is on its way
 * (UI1, docs/04 §19.6). Next keeps the old page on screen until the new one is
 * ready, so on a slow connection a tapped link looked as if it had done nothing.
 *
 * One listener for every link in the product, in the root layout. It shows only
 * after the pending delay, so a quick page never flashes it. A link that changes
 * only the query is left alone: `ResultsRegion` dims the list for those.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const [target, setTarget] = useState<{ from: string; at: number } | null>(null);
  const waiting = target !== null && target.from === pathname;

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      // Cancelled already: the "leave without saving?" question is up.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname) return;
      setTarget({ from: window.location.pathname, at: event.timeStamp });
    };
    // Capture: Next's own handler cancels the click, and some menus stop it.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setTarget(null), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [waiting, target]);

  if (!waiting) return null;
  return (
    <div aria-hidden data-slot="navigation-progress" className="motion-appear-late pointer-events-none fixed inset-x-0 top-0 z-50 h-0.75 print:hidden">
      <div className="h-full bg-brand motion-safe:animate-pulse" />
    </div>
  );
}
