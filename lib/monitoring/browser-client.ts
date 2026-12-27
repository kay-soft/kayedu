import { captureException, init } from "@sentry/nextjs";

import { cleanTags, errorCode, type ReportTags } from "@/lib/monitoring/event";
import { monitoringOptions } from "@/lib/monitoring/options";
import { ROUTES } from "@/lib/routes";

/**
 * The part of `browser.ts` that needs Sentry's code, loaded with the first
 * error and never before.
 */
const WORDS = new Set(
  Object.values(ROUTES)
    .filter((route): route is Extract<typeof route, string> => typeof route === "string")
    .flatMap((route) => route.split("?")[0].split("/"))
    .filter(Boolean),
);

/** The page without anything that points at a person: an id, a branch or a one-time code becomes `[id]`. */
export function pagePattern(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean).slice(1);
  return `/${["[locale]", ...parts.map((part) => (WORDS.has(part) ? part : "[id]"))].join("/")}`;
}

let started = false;

export function capture(dsn: string, error: unknown, tags: ReportTags): void {
  // A refused promise can carry anything; only a real error says where it happened.
  if (!(error instanceof Error)) return;
  if (!started) {
    started = true;
    init(
      monitoringOptions(dsn, {
        environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "unknown",
        release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
      }),
    );
  }
  captureException(error, {
    tags: cleanTags({ ...tags, side: "browser", route: pagePattern(window.location.pathname), code: errorCode(error) }),
  });
}
