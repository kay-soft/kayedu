/**
 * The ONE place center-cut math and piastre conversion live
 * (CLAUDE.md rule 3, docs/01-data-model.md §3).
 *
 * Money is stored as **integer piastres** (EGP × 100). Never floats, never a
 * second copy of the split formula. Display formatting lives in lib/format.ts
 * (`formatMoney`) because it is locale-dependent; the arithmetic is here.
 */
import type { ShareType } from "@prisma/client";

import { toAsciiDigits } from "./digits.ts";

/**
 * The largest single amount any form accepts: 10,000,000 EGP. Used for an
 * expense, which can legitimately be large (a year's rent). Below the Postgres
 * `integer` ceiling every money column uses.
 */
export const MAX_PIASTRES = 1_000_000_000;

/**
 * The largest **price** a session, class or centre cut may carry: 100,000 EGP
 * (SEC-2b, D-17 (b), SEC-24). A real per-session price at an Egyptian centre
 * is tens to a few thousand EGP, so this leaves ~30× headroom while keeping a
 * single payment ≤ 0.5 % of the `integer` ceiling — a typo or a malicious
 * "10M EGP session" can no longer overflow a sum in a handful of payments.
 * Every money aggregate is a 64-bit sum anyway (lib/db/money-sums.ts); this cap
 * is the second guard, not the only one.
 */
export const MAX_PRICE_PIASTRES = 10_000_000;

/**
 * The Postgres `integer` ceiling. A stored total (`Settlement.totalAmount`)
 * that would exceed it is refused, never truncated or thrown.
 */
export const MAX_STORED_PIASTRES = 2_147_483_647;

export function fromPiastres(piastres: number): number {
  return piastres / 100;
}

/** Plain decimal EGP: digits, optionally a point and at most two decimals. */
const EGP_PATTERN = /^\d{1,10}(?:\.\d{1,2})?$/;

/**
 * Parses an EGP amount typed into a form into piastres. Returns null for
 * anything that is not a plain decimal amount within `max` (default
 * `MAX_PIASTRES`). Strict on purpose (SEC-74): `Number()` used to accept
 * `1e3`, `0x10` and `0.001` (silently 0) — none of those is an amount a person
 * typed. Arabic-Indic digits are folded first (lib/digits.ts), so an Arabic
 * keyboard's "١٢٠" is 120 EGP.
 */
export function parseEgpToPiastres(input: string, max: number = MAX_PIASTRES): number | null {
  const trimmed = toAsciiDigits(input).trim();
  if (!EGP_PATTERN.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const piastres = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(piastres) || piastres > max) return null;
  return piastres;
}

/** EGP with up to 2 decimals, for pre-filling a form input from stored piastres. */
export function piastresToInputValue(piastres: number): string {
  return (piastres / 100).toFixed(2);
}

export type ShareSplit = {
  /** Piastres the center keeps. */
  centerShare: number;
  /** Piastres the teacher is owed. */
  teacherShare: number;
};

/**
 * The center's cut of one collected amount. This is the formula that gets
 * frozen onto a Payment as `centerShareSnapshot` / `teacherShareSnapshot`
 * (docs/01-data-model.md §3) — never recomputed from current config afterwards.
 *
 *   FIXED       → shareValue is piastres taken by the center
 *   PERCENTAGE  → shareValue is a whole-number percent, rounded to the nearest
 *                 piastre with Math.round (the documented rounding rule)
 *
 * The center can never take more than was collected, and never less than zero.
 * Since SEC-2b (D-15) a FIXED cut above the price is refused when it is
 * configured (`centerCutError`); this clamp stays as the backstop for rows
 * configured before that.
 */
export function splitShare(
  amount: number,
  shareType: ShareType,
  shareValue: number,
): ShareSplit {
  const raw =
    shareType === "FIXED"
      ? shareValue
      : Math.round((amount * shareValue) / 100);
  const centerShare = Math.min(Math.max(raw, 0), amount);
  return { centerShare, teacherShare: amount - centerShare };
}

export type CenterCutError = "invalidPercent" | "invalidAmount" | "fixedAbovePrice";

/**
 * Is this cut a valid configuration for this price? (SEC-2b, D-15 (c),
 * SEC-22.) The one rule every place that configures a cut — a class, a
 * one-time session, a session's override — and every place that lowers a price
 * runs, in zod and in the data layer alike:
 * - PERCENTAGE: a whole percent 0–100.
 * - FIXED: whole piastres from 0 up to the price itself. A FIXED cut above the
 *   price would silently give the teacher 0 on every payment
 *   (`splitShare`'s clamp), so it is refused instead (`fixedAbovePrice`).
 */
export function centerCutError(
  price: number,
  shareType: ShareType,
  shareValue: number,
): CenterCutError | null {
  if (shareType === "PERCENTAGE") {
    return Number.isInteger(shareValue) && shareValue >= 0 && shareValue <= 100 ? null : "invalidPercent";
  }
  if (!Number.isInteger(shareValue) || shareValue < 0 || shareValue > MAX_PRICE_PIASTRES) return "invalidAmount";
  return shareValue > price ? "fixedAbovePrice" : null;
}

// ── Discounts (Y11, D-Y11) ──────────────────────────────────────────────────

export type DiscountKind = "PERCENT" | "FIXED";
export type DiscountBearer = "BRANCH" | "TEACHER" | "SPLIT";
/**
 * Z5 (D-Z05 item 1) — how a SPLIT was entered: the branch's share of the
 * discount as a whole percent (`PERCENT`), or as an amount (`AMOUNT`, Y11's).
 */
export type DiscountSplitKind = "PERCENT" | "AMOUNT";

/** A discount as staff entered it. */
export type DiscountInput = {
  kind: DiscountKind;
  /** PERCENT: a whole percent 1–100. FIXED: piastres, ≥ 1. */
  value: number;
  bearer: DiscountBearer;
  /** SPLIT entered as an amount: the piastres the branch bears; the teacher bears the rest. */
  branchPart?: number | null;
  /**
   * Z5 — SPLIT entered as a percent: the branch's share **of the discount**, a
   * whole percent 0–100; the teacher bears the rest. A SPLIT carries exactly
   * one of `branchPart` and `branchPercent`.
   */
  branchPercent?: number | null;
};

export type DiscountError =
  /** Not a whole percent 1–100 / a whole positive amount, or it rounds to 0 (or the price is 0). */
  | "invalidDiscount"
  /** More than the price. */
  | "discountExceedsPrice"
  /**
   * SPLIT: the branch's part is not a whole amount from 0 to the discount, nor
   * a whole percent 0–100 (or both, or neither, were given).
   */
  | "invalidSplit"
  /** A side's part is larger than that side's share of the full price. */
  | "discountExceedsShare";

export type DiscountedSplit = ShareSplit & {
  /** Collected: price − discount. */
  amount: number;
  /** Piastres taken off the price (0 with no discount). */
  discount: number;
  /** The discount's part taken off the centre's share. */
  centerPart: number;
  /** The discount's part taken off the teacher's share. */
  teacherPart: number;
  /** Z5 — SPLIT only: how the split was entered (null for Branch / Teacher / no discount). */
  splitKind: DiscountSplitKind | null;
  /** Z5 — SPLIT only: the percent, or the branch's piastres, as entered. */
  splitValue: number | null;
};

/**
 * **The one discount step** (Y11, D-Y11 item 3) — server only, like every cut
 * computation (CLAUDE.md rule 3); the dialog's live preview asks the server.
 *
 *   1. The base shares are the cut of the **full price** P, exactly as
 *      without a discount (`splitShare`): baseCenter, baseTeacher = P − baseCenter.
 *   2. D = round(P × percent / 100) for PERCENT, the amount for FIXED; 0 < D ≤ P.
 *   3. The bearer splits D into centerPart + teacherPart (Branch: all centre;
 *      Teacher: all teacher; Split: the branch's typed part, the rest teacher).
 *      Z5 (D-Z05 item 1): a Split typed as a percent q of the discount is
 *      centerPart = round(D × q / 100) — one rounding, in piastres, with
 *      `Math.round` — and teacherPart = D − centerPart.
 *   4. centerShare = baseCenter − centerPart, teacherShare = baseTeacher −
 *      teacherPart — refused (`discountExceedsShare`) when a part is larger
 *      than its side's base share, never clamped.
 *
 * So centerShare + teacherShare = amount = P − D, always (also a CHECK on
 * `Payment`). With no discount this is exactly `splitShare(P, …)`.
 */
export function discountedSplit(
  price: number,
  shareType: ShareType,
  shareValue: number,
  discount: DiscountInput | null,
): { ok: true; split: DiscountedSplit } | { ok: false; error: DiscountError } {
  const base = splitShare(price, shareType, shareValue);
  if (!discount) {
    return {
      ok: true,
      split: { ...base, amount: price, discount: 0, centerPart: 0, teacherPart: 0, splitKind: null, splitValue: null },
    };
  }
  const amountOff = discountAmount(price, discount.kind, discount.value);
  if (amountOff === null) return { ok: false, error: "invalidDiscount" };
  if (amountOff > price) return { ok: false, error: "discountExceedsPrice" };

  let centerPart: number;
  let splitKind: DiscountSplitKind | null = null;
  let splitValue: number | null = null;
  if (discount.bearer === "BRANCH") centerPart = amountOff;
  else if (discount.bearer === "TEACHER") centerPart = 0;
  else {
    const part = discount.branchPart ?? null;
    const percent = discount.branchPercent ?? null;
    if ((part === null) === (percent === null)) return { ok: false, error: "invalidSplit" };
    if (percent !== null) {
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) return { ok: false, error: "invalidSplit" };
      centerPart = Math.round((amountOff * percent) / 100);
      splitKind = "PERCENT";
      splitValue = percent;
    } else {
      if (part === null || !Number.isInteger(part) || part < 0 || part > amountOff) {
        return { ok: false, error: "invalidSplit" };
      }
      centerPart = part;
      splitKind = "AMOUNT";
      splitValue = part;
    }
  }
  const teacherPart = amountOff - centerPart;
  if (centerPart > base.centerShare || teacherPart > base.teacherShare) {
    return { ok: false, error: "discountExceedsShare" };
  }
  return {
    ok: true,
    split: {
      centerShare: base.centerShare - centerPart,
      teacherShare: base.teacherShare - teacherPart,
      amount: price - amountOff,
      discount: amountOff,
      centerPart,
      teacherPart,
      splitKind,
      splitValue,
    },
  };
}

/**
 * Z5 (D-Z05 item 1) — each side's part as a whole percent **of the
 * discount**, for the preview and the receipt ("Branch bears EGP 6.00 ·
 * 25%"). A split entered as a percent is shown as entered; otherwise the
 * branch's part is rounded with `Math.round` and the teacher's is the rest,
 * so the two always add up to 100. Display only: never stored, never used to
 * compute money.
 */
export function discountPartPercents(split: {
  discount: number;
  centerPart: number;
  splitKind: DiscountSplitKind | null;
  splitValue: number | null;
}): { center: number; teacher: number } {
  if (split.discount <= 0) return { center: 0, teacher: 0 };
  const center =
    split.splitKind === "PERCENT" && split.splitValue !== null
      ? split.splitValue
      : Math.round((split.centerPart * 100) / split.discount);
  return { center, teacher: 100 - center };
}

/**
 * The piastres a discount takes off a price, or null when it is not a valid
 * discount (a percent outside 1–100, an amount below 1 piastre or above the
 * price cap, or one that rounds to 0). Not clamped to the price: the caller
 * refuses `discountExceedsPrice`.
 */
function discountAmount(price: number, kind: DiscountKind, value: number): number | null {
  if (!Number.isInteger(value) || value < 1) return null;
  if (kind === "PERCENT") {
    if (value > 100) return null;
    const off = Math.round((price * value) / 100);
    return off > 0 ? off : null;
  }
  return value > MAX_PRICE_PIASTRES ? null : value;
}

// ── Workbooks (Y13, D-Y13) ──────────────────────────────────────────────────

/** The most copies one workbook sale or stock movement may carry. */
export const MAX_WORKBOOK_QUANTITY = 10_000;

export type WorkbookSaleSplit = ShareSplit & {
  /** unitPrice × quantity. */
  amount: number;
  /** The branch's cut of one copy (the `splitShare` of the unit price). */
  centerPerCopy: number;
  /** The teacher's part of one copy. */
  teacherPerCopy: number;
};

/**
 * **A workbook sale's split** (Y13, D-Y13 item 1): the branch's cut of ONE
 * copy is the same rule a session uses (`splitShare` of the unit price — a
 * FIXED cut is piastres per copy, a PERCENTAGE is rounded per copy with
 * `Math.round`), then each side × quantity. So the shares always sum to the
 * amount (a CHECK on `WorkbookSale` too), and a sale of n copies equals n
 * sales of one. Server only, like every cut computation (CLAUDE.md rule 3);
 * the result is frozen on the sale and never recomputed.
 */
export function workbookSaleSplit(
  unitPrice: number,
  quantity: number,
  shareType: ShareType,
  shareValue: number,
): WorkbookSaleSplit {
  const perCopy = splitShare(unitPrice, shareType, shareValue);
  return {
    amount: unitPrice * quantity,
    centerShare: perCopy.centerShare * quantity,
    teacherShare: perCopy.teacherShare * quantity,
    centerPerCopy: perCopy.centerShare,
    teacherPerCopy: perCopy.teacherShare,
  };
}

// ── How money that goes out was paid (BUG1, D-BUG1) ─────────────────────────

/** The most methods one payout is split over. */
export const MAX_PAID_WITH_PARTS = 10;

/** One method of a payout as the form sent it: `amount` null = "all of it" (one method only). */
export type PaidWithInput = { paymentMethodId: string; amount: number | null };
/** One method's part of a payout, in piastres. */
export type PaidWithPart = { paymentMethodId: string; amount: number };

/**
 * **The parts of one payout** (D-BUG1-2): what each method paid of `total`.
 * One method with no amount pays all of it. Otherwise every part is a positive
 * whole number of piastres, no method is named twice, and the parts add up to
 * `total` **exactly** — refused (`partsMismatch`), never adjusted, when they are
 * a piastre off. `total` is the server's own figure, never the form's.
 */
export function paidWithParts(
  input: readonly PaidWithInput[],
  total: number,
): { ok: true; parts: PaidWithPart[] } | { ok: false; error: "invalidParts" | "partsMismatch" } {
  if (input.length === 0 || input.length > MAX_PAID_WITH_PARTS || !Number.isSafeInteger(total) || total <= 0) {
    return { ok: false, error: "invalidParts" };
  }
  if (input.length === 1 && input[0].amount === null) {
    return { ok: true, parts: [{ paymentMethodId: input[0].paymentMethodId, amount: total }] };
  }
  const parts: PaidWithPart[] = [];
  for (const { paymentMethodId, amount } of input) {
    if (amount === null || !Number.isSafeInteger(amount) || amount <= 0) return { ok: false, error: "invalidParts" };
    if (parts.some((part) => part.paymentMethodId === paymentMethodId)) return { ok: false, error: "invalidParts" };
    parts.push({ paymentMethodId, amount });
  }
  const sum = parts.reduce((value, part) => value + part.amount, 0);
  return sum === total ? { ok: true, parts } : { ok: false, error: "partsMismatch" };
}

/**
 * **One split over several payouts** (Pay all, D-BUG1-3). The payouts are
 * filled in the order given (oldest session first), each from the methods in the
 * order they were typed: the first method is used up before the next one starts.
 * No rounding, so each payout's parts add up to it and each method's parts add
 * up to what was typed, to the piastre. `parts` and `totals` must have the same
 * sum (`paidWithParts` checked it); a caller that breaks this is a bug and throws.
 */
export function shareOutParts(parts: readonly PaidWithPart[], totals: readonly number[]): PaidWithPart[][] {
  const left = parts.map((part) => ({ ...part }));
  let at = 0;
  const shared = totals.map((total) => {
    const own: PaidWithPart[] = [];
    let due = total;
    while (due > 0 && at < left.length) {
      const take = Math.min(due, left[at].amount);
      own.push({ paymentMethodId: left[at].paymentMethodId, amount: take });
      left[at].amount -= take;
      due -= take;
      if (left[at].amount === 0) at += 1;
    }
    if (due !== 0) throw new RangeError("The parts are less than the payouts.");
    return own;
  });
  if (at !== left.length) throw new RangeError("The parts are more than the payouts.");
  return shared;
}
