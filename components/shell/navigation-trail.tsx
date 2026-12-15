"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";

import { usePathname } from "@/lib/i18n/navigation";
import { recordVisit } from "@/lib/ui/nav-trail";

/**
 * Mounted once, in the root layout (under `Suspense`, for `useSearchParams`):
 * records each page visited for the Back control (`lib/ui/nav-trail.ts`).
 * Renders nothing, stores nothing beyond this tab's memory.
 */
export function NavigationTrail() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const popped = useRef(false);

  useEffect(() => {
    const onPop = () => {
      popped.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    recordVisit(
      { path, href: search ? `${path}?${search}` : path, raw: window.location.pathname + window.location.search },
      popped.current,
    );
    popped.current = false;
  }, [path, search]);

  return null;
}
