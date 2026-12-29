import { z } from "zod";

import { localeSchema } from "./auth.ts";
import { dateOnlyField } from "./class-period.ts";
import { PAID_WITH_FIELD, paidWithField } from "./paid-with.ts";
import { addDays, dateKey } from "../scheduling.ts";

/**
 * The `/settlements` screen's schemas (M14, docs/00-master-product-spec.md
 * §4.1 item 11). Two creation shapes, matching the two scopes a Settlement
 * supports (`lib/db/settlements.ts`): a single session's teacher share, or a
 * date-range roll-up for one teacher. Approve/pay/cancel share one shape —
 * which row, resolved server-side to `ctx.center.id`/`ctx.user.id`, never a
 * client-sent center or actor (the same pattern `lib/validation/approvals.ts`
 * uses).
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

/**
 * The longest period one settlement may cover (SEC-2b, D-16 (c), SEC-23): a
 * year and a day, so a whole-year payout fits and a typo like 2026 → 9999
 * cannot sweep every future payment into one row. lib/db/settlements.ts
 * re-checks it by direct call.
 */
export const MAX_SETTLEMENT_PERIOD_DAYS = 366;

/** Piastres the confirm showed — refused by the writer if the total moved (D-Y12). */
const expectedTotal = z.coerce.number().int().min(0).max(2_147_483_647);

/**
 * Y12 (D-Y12) — Pay teacher: one closed session, already PAID. The action
 * keeps its M14 name (`createSessionSettlementAction`): it still creates the
 * session's settlement, now in one step.
 */
export const createSessionSettlementSchema = z.object({
  locale: localeSchema,
  sessionId: recordId,
  expectedTotal: expectedTotal.optional(),
  // BUG1: how it was paid. Required on every form that pays a teacher.
  [PAID_WITH_FIELD]: paidWithField,
});

/**
 * The most sessions one "Pay all for <teacher>" pays — every payout runs in
 * one transaction (60 s budget), so it is bounded: a month of a busy teacher
 * is 20–40 sessions.
 */
export const MAX_PAY_ALL_SESSIONS = 150;

/** Y12 (D-Y12 item 4) — "Pay all for <teacher>": the sessions the list showed, and their total. */
export const payAllForTeacherSchema = z.object({
  locale: localeSchema,
  teacherId: recordId,
  sessionIds: z
    .string()
    .trim()
    .transform((value) => value.split(",").map((id) => id.trim()).filter(Boolean))
    .pipe(z.array(recordId).min(1, "notFound").max(MAX_PAY_ALL_SESSIONS, "tooManySessions")),
  expectedTotal,
  [PAID_WITH_FIELD]: paidWithField,
});

/**
 * A period: strict calendar days (SEC-50), `from` on or before `to`, at most a
 * year and a day (SEC-23, D-16). "`to` not in the future" needs the centre's
 * clock and is the data layer's (`settlementRangeError`), by direct call too.
 */
export const createPeriodSettlementSchema = z
  .object({
    locale: localeSchema,
    teacherId: recordId,
    from: dateOnlyField,
    to: dateOnlyField,
  })
  .superRefine((value, ctx) => {
    if (!(value.from instanceof Date) || !(value.to instanceof Date)) return;
    if (value.from > value.to) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "invalidRange" });
    } else if (addDays(value.from, MAX_SETTLEMENT_PERIOD_DAYS) <= value.to) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "rangeTooLong" });
    }
  });

export const settlementIdSchema = z.object({
  locale: localeSchema,
  id: recordId,
});

/** Mark paid on an older settlement: which one, and how it was paid (BUG1). */
export const paySettlementSchema = settlementIdSchema.extend({ [PAID_WITH_FIELD]: paidWithField });

/**
 * What a refused payout form says: the method when only that is wrong, else
 * the row that is not there ("notFound"), as before BUG1.
 */
export function payoutFormError(error: z.ZodError): string {
  const { issues } = error;
  return issues.every((issue) => issue.path[0] === PAID_WITH_FIELD) ? (issues[0]?.message ?? "invalidParts") : "notFound";
}

export type SettlementActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "created" | "approved" | "paid" | "cancelled";
  /** Y12 — what was just paid: one session's settlement, or a Pay all's count and total. */
  paid?: { sessionId: string | null; sessions: number; total: number };
};

// ── Y12 (D-Y12): the day view's URL ─────────────────────────────────────────

/**
 * The day view's period presets, through **the shared date filter** (docs/04
 * §11.7) with the page's own presets in place of Day / Week / Month: Today
 * and Yesterday for a day, the last 7 and 30 days for "Not settled only". A
 * specific day and a custom range are the calendar's.
 */
export const SETTLEMENT_PRESETS = ["day", "yesterday", "7d", "30d"] as const;
export type SettlementPreset = (typeof SETTLEMENT_PRESETS)[number];
/** The longest range the view reads, in days (inclusive) — a quarter. */
export const MAX_SETTLEMENT_VIEW_DAYS = 92;

export type SettlementViewFilters = {
  /** "Not settled only" — the money the branch holds, per teacher. */
  heldOnly: boolean;
  teacherId: string;
  period:
    | { kind: SettlementPreset }
    | { kind: "date"; date: string }
    | { kind: "range"; from: string; to: string };
  /** The URL asked for something unreadable or too long; the default is shown. */
  invalid: boolean;
};

const isoDay = z
  .string()
  .trim()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  .refine((value) => dateKey(new Date(`${value}T00:00:00.000Z`)) === value);

/** Reads the day view's URL; never throws. The default is Today, or the last 30 days with "Not settled only". */
export function parseSettlementViewFilters(raw: Record<string, string | undefined>): SettlementViewFilters {
  const heldOnly = raw.held === "1" || raw.held === "on";
  const teacherId = recordId.safeParse(raw.teacher ?? "").success ? (raw.teacher ?? "").trim() : "";
  const fallback: SettlementViewFilters["period"] = { kind: heldOnly ? "30d" : "day" };
  const range = raw.range ?? "";
  if (range === "") return { heldOnly, teacherId, period: fallback, invalid: false };
  if ((SETTLEMENT_PRESETS as readonly string[]).includes(range)) {
    return { heldOnly, teacherId, period: { kind: range as SettlementPreset }, invalid: false };
  }
  if (range === "date") {
    const day = isoDay.safeParse(raw.date ?? "");
    if (day.success) return { heldOnly, teacherId, period: { kind: "date", date: day.data }, invalid: false };
  } else if (range === "range") {
    const a = isoDay.safeParse(raw.from ?? "");
    const b = isoDay.safeParse(raw.to ?? raw.from ?? "");
    if (a.success && b.success) {
      const [from, to] = a.data <= b.data ? [a.data, b.data] : [b.data, a.data];
      const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
      if (days <= MAX_SETTLEMENT_VIEW_DAYS) return { heldOnly, teacherId, period: { kind: "range", from, to }, invalid: false };
    }
  }
  return { heldOnly, teacherId, period: fallback, invalid: true };
}

/** The `[start, end]` day markers of a period, from the branch's today. Pure. */
export function settlementViewRange(period: SettlementViewFilters["period"], today: Date): { start: Date; end: Date } {
  switch (period.kind) {
    case "day":
      return { start: today, end: today };
    case "yesterday":
      return { start: addDays(today, -1), end: addDays(today, -1) };
    case "7d":
      return { start: addDays(today, -6), end: today };
    case "30d":
      return { start: addDays(today, -29), end: today };
    case "date": {
      const day = new Date(`${period.date}T00:00:00.000Z`);
      return { start: day, end: day };
    }
    case "range":
      return { start: new Date(`${period.from}T00:00:00.000Z`), end: new Date(`${period.to}T00:00:00.000Z`) };
  }
}

/** The shared date filter's value for a period. */
export function settlementFilterValue(period: SettlementViewFilters["period"]): {
  range: string;
  date: string;
  from: string;
  to: string;
} {
  if (period.kind === "date") return { range: "date", date: period.date, from: "", to: "" };
  if (period.kind === "range") return { range: "range", date: "", from: period.from, to: period.to };
  return { range: period.kind, date: "", from: "", to: "" };
}

export const IDLE_SETTLEMENT_STATE: SettlementActionState = {};
