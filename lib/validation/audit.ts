import { z } from "zod";

// Relative imports on purpose — `npm run check:admin` exercises these outside
// the Next.js runtime.
import { AUDIT_TRAIL_DEFAULT_DAYS } from "../audit-retention.ts";
import { addDays, dateKey, dayMarker, isValidTime, parseTimeToMinutes, zonedDateTimeToUtc } from "../scheduling.ts";
import { dateKeyField } from "./class-period.ts";

/**
 * The Audit trail's shared filters (Z10, D-Z10 item 1) — the branch's
 * `/audit` and KayEdu's two audit pages read the same URL params:
 *
 * - `from` / `to` — days ("YYYY-MM-DD"), inclusive, in the page's timezone
 *   (the branch's; Cairo on /admin/audit);
 * - `fromTime` / `toTime` — "HH:mm" on those days; a time without its day is
 *   ignored. `to` with a time includes that whole minute;
 * - `person` — a user id: who acted.
 *
 * Every value is parsed leniently (`catch(undefined)`): a hand-edited URL
 * drops the bad filter, never the page.
 */

const timeField = z
  .string()
  .trim()
  .refine((value) => isValidTime(value));

const idField = z.string().trim().min(1).max(64);

export const auditFilterParamsSchema = z.object({
  person: idField.optional().catch(undefined),
  from: dateKeyField.optional().catch(undefined),
  fromTime: timeField.optional().catch(undefined),
  to: dateKeyField.optional().catch(undefined),
  toTime: timeField.optional().catch(undefined),
});

export type AuditFilterParams = z.infer<typeof auditFilterParamsSchema>;

/** One value of a `searchParams` entry (the first, when repeated). */
export function firstParam(value: string | string[] | undefined): string | undefined {
  const one = Array.isArray(value) ? value[0] : value;
  return one && one.length > 0 ? one : undefined;
}

/** Parses the shared filters out of raw `searchParams`. */
export function parseAuditFilterParams(raw: Record<string, string | string[] | undefined>): AuditFilterParams {
  return auditFilterParamsSchema.parse({
    person: firstParam(raw.person),
    from: firstParam(raw.from),
    fromTime: firstParam(raw.fromTime),
    to: firstParam(raw.to),
    toTime: firstParam(raw.toTime),
  });
}

/**
 * The instants a range covers: `from` inclusive, `to` exclusive. A missing
 * end is open. `to` without a time runs to the end of that day; with one, to
 * the end of that minute.
 */
export function auditRangeBounds(
  params: Pick<AuditFilterParams, "from" | "fromTime" | "to" | "toTime">,
  timeZone: string,
): { from: Date | null; to: Date | null } {
  const from = params.from
    ? zonedDateTimeToUtc(params.from, params.fromTime ? parseTimeToMinutes(params.fromTime) : 0, timeZone)
    : null;
  const to = params.to
    ? params.toTime
      ? zonedDateTimeToUtc(params.to, parseTimeToMinutes(params.toTime) + 1, timeZone)
      : zonedDateTimeToUtc(dateKey(addDays(dayMarker(params.to), 1)), 0, timeZone)
    : null;
  return { from, to };
}

/**
 * The branch Audit trail's default floor (D-Z10 item 4): with no `from`, it
 * shows the last 30 days; a `from` reaches further back (to whatever the
 * retention prune kept).
 */
export function auditTrailDefaultFloor(now: Date): Date {
  return new Date(now.getTime() - AUDIT_TRAIL_DEFAULT_DAYS * 24 * 60 * 60 * 1000);
}
