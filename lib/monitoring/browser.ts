import { monitoringDsn } from "@/lib/monitoring/options";
import type { ReportTags } from "@/lib/monitoring/event";

/**
 * Error reports from the browser (GO4, D-GO4-1). Off while
 * `NEXT_PUBLIC_SENTRY_DSN` is empty (it is built into the bundle): nothing is
 * listened to, and Sentry's code — a file of its own — is never downloaded.
 */
const DSN = monitoringDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);

let client: Promise<typeof import("@/lib/monitoring/browser-client")> | null = null;

function send(error: unknown, tags: ReportTags): void {
  if (!DSN) return;
  client ??= import("@/lib/monitoring/browser-client");
  client.then((loaded) => loaded.capture(DSN, error, tags)).catch(() => undefined);
}

/** From `instrumentation-client.ts`, before the page wakes up. */
export function startBrowserMonitoring(): void {
  if (!DSN) return;
  window.addEventListener("error", (event) => send(event.error, {}));
  window.addEventListener("unhandledrejection", (event) => send(event.reason, {}));
}

/** From an error screen. One with a digest failed on the server, which has reported it already. */
export function reportBrowserError(error: Error & { digest?: string }, boundary: string): void {
  if (!error.digest) send(error, { boundary });
}
