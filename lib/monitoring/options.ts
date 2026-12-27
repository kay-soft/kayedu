import type { BrowserOptions } from "@sentry/nextjs";

import { cleanEvent } from "./event.ts";

/**
 * Sentry's settings, the same in the browser and on the server (GO4, D-GO4-1).
 * **Errors only, and nothing collected on its own:** no tracing, replay, logs,
 * breadcrumbs, sessions or feedback, and none of the SDK's own integrations.
 * Its defaults collect cookies, headers, bodies and the person, so each kind is
 * named here and switched off, and `cleanEvent` builds what is sent.
 */
export const NOTHING_COLLECTED = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

export function monitoringOptions(dsn: string, where: { environment: string; release: string | undefined }) {
  return {
    dsn,
    environment: where.environment,
    release: where.release,
    defaultIntegrations: false,
    integrations: [],
    dataCollection: NOTHING_COLLECTED,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: cleanEvent,
    // "static": the SDK's newer way of sending ignores the line below.
    traceLifecycle: "static" as const,
    beforeSendTransaction: () => null,
  } satisfies BrowserOptions;
}

/** The key, when it is one: `https://<key>@<host>/<number>`. Anything else is off. */
export function monitoringDsn(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? "");
    return /^https?:$/.test(url.protocol) && url.username && /^\/\d+$/.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

/** Where the browser sends reports — for the Content-Security-Policy. */
export function monitoringOrigin(value: string | undefined): string | null {
  const dsn = monitoringDsn(value);
  return dsn ? new URL(dsn).origin : null;
}
