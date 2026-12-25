"use server";

import { z } from "zod";

import { clientIp } from "@/lib/auth/request-ip";
import { ERROR_BOUNDARIES } from "@/lib/error-boundaries";
import { checkRateLimits } from "@/lib/rate-limit";

const reportSchema = z.object({
  boundary: z.enum(ERROR_BOUNDARIES),
  // A Next digest is a short hash string; nothing longer or wider is accepted.
  digest: z.string().regex(/^[\w@:;.-]{1,96}$/).optional(),
  // The error's class name only (TypeError, ChunkLoadError) — never its message.
  name: z.string().regex(/^\w{1,48}$/).optional(),
});

/**
 * Z1 (D-Z01): an error boundary's server-side log line. Every `error.tsx`
 * renders `ErrorState`, which calls this once per error, so the Vercel log
 * shows which boundary a person saw and with which digest — the digest that
 * `onRequestError` (instrumentation.ts) logs beside the failing route. A
 * client-only failure (no digest) is logged here too, where nothing else on
 * the server would see it.
 *
 * Ids and closed values only: the boundary from a fixed list, the digest, the
 * error's class name. Never the path, the message or anything about who was
 * signed in. It needs no session (a signed-out page can fail) and answers
 * whether it logged. UI2 (D-UI2-5): anyone can call it, so it is counted per
 * client address like the other public actions (`errorReportPerIp`) and writes
 * no line past the limit; `onRequestError` logs every server failure anyway.
 */
export async function reportBoundaryErrorAction(input: {
  boundary: string;
  digest?: string;
  name?: string;
}): Promise<{ logged: boolean }> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { logged: false };
  if (!(await checkRateLimits([{ name: "errorReportPerIp", key: await clientIp() }]))) return { logged: false };
  const { boundary, digest, name } = parsed.data;
  console.error(
    `[kayedu] error boundary=${boundary} digest=${digest ?? "none (client-side error)"} error=${name ?? "unknown"}`,
  );
  return { logged: true };
}
