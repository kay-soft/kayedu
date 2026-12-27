import { cleanTags, errorCode, errorDigest, type ReportTags } from "./event.ts";
import { monitoringDsn, monitoringOptions } from "./options.ts";

/**
 * Error reports from the server (GO4, D-GO4-1). Off while
 * `NEXT_PUBLIC_SENTRY_DSN` is empty: the SDK is then never even loaded.
 */
type Sentry = typeof import("@sentry/nextjs");

/** On the process: Next builds `instrumentation.ts` and each route apart, so a module's own variable would not be shared. */
const holder = globalThis as typeof globalThis & { kayeduSentry?: Sentry };

/** Once, at server start (`instrumentation.ts`). */
export async function startServerMonitoring(): Promise<boolean> {
  const dsn = monitoringDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (!dsn) return false;
  const loaded = await import("@sentry/nextjs");
  loaded.init({
    ...monitoringOptions(dsn, {
      environment: process.env.VERCEL_ENV ?? process.env.KAYEDU_ENV ?? "local",
      release: process.env.VERCEL_GIT_COMMIT_SHA,
    }),
    // No tracing: the SDK must not wrap fetch, http or the database.
    enableOpenTelemetrySetup: false,
    includeServerName: false,
  });
  holder.kayeduSentry = loaded;
  return true;
}

/** Reports one failure and waits, at most two seconds, until it has left. Never throws. */
export async function reportServerError(error: unknown, tags: ReportTags): Promise<void> {
  const sentry = holder.kayeduSentry;
  if (!sentry) return;
  try {
    sentry.captureException(error, { tags: cleanTags({ ...tags, side: "server", code: errorCode(error), digest: errorDigest(error) }) });
    await sentry.flush(2000);
  } catch {
    // The report is lost; the server's own log line is not.
  }
}
