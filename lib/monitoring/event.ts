import type { ErrorEvent, StackFrame } from "@sentry/nextjs";

/**
 * **What may leave KayEdu in an error report (GO4, D-GO4-1)** — Sentry's
 * `beforeSend`, in the browser and on the server. A new report is built from a
 * short list and the SDK's own one is thrown away, so a field nobody thought of
 * cannot slip through.
 *
 * - **Kept:** the error's class, its Prisma or React code, Next's digest, the
 *   stack (file and function names of our own bundles), the *pattern* of the
 *   route (`/[locale]/students/[id]`), and which part of the app showed it.
 * - **Never sent:** the error's message (it can quote a name or a phone), any
 *   person, address, query, header, cookie, form, breadcrumb or variable.
 *
 * Types only are imported, so the browser and `check:security` run it as it is.
 */

/** The labels we set ourselves, and what each may look like. */
const TAGS: Record<string, RegExp> = {
  side: /^(server|browser)$/,
  route: /^\/[\w\-/()[\].]{0,200}$/,
  routeType: /^[a-z-]{1,24}$/,
  method: /^[A-Z]{1,8}$/,
  boundary: /^[\w()[\]-]{1,24}$/,
  digest: /^[\w@:;.-]{1,96}$/,
  code: /^[\w-]{1,40}$/,
};

export type ReportTags = Partial<Record<"side" | "route" | "routeType" | "method" | "boundary" | "digest" | "code", string>>;

/** The labels that fit their shape; anything else is dropped. */
export function cleanTags(tags: Record<string, unknown> | undefined): ReportTags {
  const clean: Record<string, string> = {};
  for (const [key, shape] of Object.entries(TAGS)) {
    const value = tags?.[key];
    if (typeof value === "string" && shape.test(value)) clean[key] = value;
  }
  return clean;
}

/** `P2002`, `ECONNRESET`, or React's own error number — never the message around it. */
export function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string" && TAGS.code.test(error.code)) return error.code;
  const react = error instanceof Error ? /^Minified React error #(\d{1,4});/.exec(error.message) : null;
  return react ? `react-${react[1]}` : undefined;
}

/** Next's digest, when the error came from the server. */
export function errorDigest(error: unknown): string | undefined {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : "";
  return TAGS.digest.test(digest) ? digest : undefined;
}

/** A file of our own build or of a package; a page's address (it can hold an id or a one-time code) is not one. */
function cleanFile(filename: string | undefined): string {
  const path = (filename ?? "").replace(/\\/g, "/").replace(/[?#].*$/, "");
  const own = /(?:\/_next\/|\/\.next\/|\/node_modules\/)[\w@.\-/()[\]~%+]+$/.exec(path);
  if (own) return own[0];
  return /^node:[\w/]+$/.test(path) ? path : "app";
}

function cleanFrame(frame: StackFrame): StackFrame {
  const name = frame.function && /^[\w$.<>[\] ]{1,120}$/.test(frame.function) ? frame.function : undefined;
  return {
    filename: cleanFile(frame.filename),
    ...(name ? { function: name } : {}),
    ...(typeof frame.lineno === "number" ? { lineno: frame.lineno } : {}),
    ...(typeof frame.colno === "number" ? { colno: frame.colno } : {}),
    in_app: !cleanFile(frame.filename).includes("node_modules"),
  };
}

/** The report that is sent instead of the SDK's. Null when it holds no error. */
export function cleanEvent(event: ErrorEvent): ErrorEvent | null {
  const errors = event.exception?.values;
  if (!errors?.length) return null;
  const tags = cleanTags(event.tags);
  const detail = [tags.code, tags.boundary, tags.digest && `digest ${tags.digest}`].filter(Boolean).join(" · ");
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: "error",
    environment: event.environment,
    release: event.release,
    sdk: event.sdk && { name: event.sdk.name, version: event.sdk.version, settings: { infer_ip: "never" } },
    ...(tags.route ? { transaction: tags.route } : {}),
    tags,
    exception: {
      values: errors.map((error) => ({
        type: error.type && /^\w{1,48}$/.test(error.type) ? error.type : "Error",
        value: detail,
        ...(error.stacktrace?.frames ? { stacktrace: { frames: error.stacktrace.frames.map(cleanFrame) } } : {}),
      })),
    },
  };
}
