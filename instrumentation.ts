import type { Instrumentation } from "next";

/**
 * Server start-up hook (Next.js instrumentation). Two jobs:
 *
 * - `register`: the SEC-2a production auth guard — a production deployment
 *   refuses to start when Supabase auto-confirms sign-ups or
 *   REQUIRE_EMAIL_CONFIRMATION is not "true" (lib/auth/production-guard.ts),
 *   plus Z1's non-fatal NEXT_PUBLIC_APP_URL warning, and Z2's one line naming
 *   the file store (Cloudinary or Supabase). A no-op off the Node runtime.
 * - `onRequestError` (Z1, D-Z01): one greppable line per server-side failure —
 *   the route *pattern*, the kind of work, the error's class and its digest —
 *   so the digest a broken page carries (`data-dgst`, the error boundary's
 *   report) leads straight to the failing route in the Vercel log. Next prints
 *   the error and its stack itself; this line adds the route. Never the
 *   request's path, query, headers or the error's message: those can carry a
 *   person's data. Since GO4 the same failure also goes to Sentry when its key
 *   is set, by the same rule (lib/monitoring/event.ts).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { enforceProductionAuthSettings } = await import("./lib/auth/production-guard");
  await enforceProductionAuthSettings();
  // Z2 (D-Z02): which file store this instance uses — once, never a secret.
  const { storageDescription } = await import("./lib/storage");
  console.info(`[kayedu] file storage: ${storageDescription()}`);
  // GO4 (D-GO4-1): error reports, off without the key. A bad key must not stop the server.
  const { startServerMonitoring } = await import("./lib/monitoring/server");
  const reporting = await startServerMonitoring().catch(() => false);
  console.info(`[kayedu] error monitoring: ${reporting ? "on" : "off"}`);
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : "none";
  const name = error instanceof Error ? error.name : typeof error;
  const code = typeof error === "object" && error !== null && "code" in error ? ` code=${String(error.code)}` : "";
  console.error(
    `[kayedu] request error route=${context.routePath} type=${context.routeType} method=${request.method} ` +
      `digest=${digest} error=${name}${code}`,
  );
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportServerError } = await import("./lib/monitoring/server");
  await reportServerError(error, { route: context.routePath, routeType: context.routeType, method: request.method });
};
