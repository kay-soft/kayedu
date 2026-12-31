import type { CodeRefusal } from "../db/phone-code-gate.ts";

/**
 * How long until the next phone code may be asked (FIX2, D-FIX2-2), as a page
 * gets it: seconds, worked out on the server's own clock, so a wrong clock on
 * the device changes nothing. The page only counts them down; a direct call is
 * refused by the same gate.
 */
export type CodeWait = {
  /** Why it was refused; null = the last code went out and this is the wait after it. */
  reason: CodeRefusal | null;
  /** Null = nobody knows (KayEdu paused all codes). */
  seconds: number | null;
};

export function codeWaitOf(input: { reason: CodeRefusal | null; until: Date | null }, now: Date = new Date()): CodeWait {
  return { reason: input.reason, seconds: input.until ? Math.max(0, Math.ceil((input.until.getTime() - now.getTime()) / 1000)) : null };
}
