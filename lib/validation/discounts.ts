import { z } from "zod";

// Relative imports on purpose: `npm run check:payments` parses these outside
// the Next.js runtime (like lib/validation/sessions.ts).
import { toAsciiDigits } from "../digits.ts";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres, type DiscountInput } from "../money.ts";
import type { PaymentDiscountChoice } from "../db/payments.ts";
import { localeSchema } from "./auth.ts";

/**
 * Discount form fields (Y11, D-Y11). The same field names everywhere a
 * payment is recorded (the reception confirm panel, the desk's check-in form,
 * the session roster) and in the session-wide dialog, so one parser answers
 * them all. Messages are i18n keys under `Sessions.errors`.
 *
 * What the form posts is **what staff typed** — a whole percent or an EGP
 * amount, a bearer, and for a split how it was entered (Z5, D-Z05 item 1:
 * `discountSplitKind` PERCENT or AMOUNT) with the branch's part — a percent
 * of the discount, or EGP. The piastres taken off and the shares are never
 * posted: the server computes them (lib/money.ts `discountedSplit`).
 */

export const DISCOUNT_REASON_MAX = 200;

/** A blank hidden input is "not sent". */
const blank = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const discountKind = z.preprocess(blank, z.enum(["PERCENT", "FIXED"], { error: "invalidDiscount" }).optional());
const discountBearer = z.preprocess(blank, z.enum(["BRANCH", "TEACHER", "SPLIT"], { error: "invalidDiscount" }).optional());
/** Z5 — how the split's branch part was typed. Not sent = AMOUNT (Y11's form). */
const discountSplitKind = z.preprocess(blank, z.enum(["PERCENT", "AMOUNT"], { error: "invalidSplit" }).optional());
const shortText = z.preprocess(blank, z.string().trim().max(20, "invalidDiscount").optional());

/** The discount fields a payment form carries. */
export const paymentDiscountFieldsSchema = z.object({
  /** `session` (default): the session-wide discount, if any. `none`: removed for this student. `custom`: their own. */
  discountMode: z.preprocess(blank, z.enum(["session", "none", "custom"], { error: "invalidDiscount" }).default("session")),
  /** The session discount's stamp as the desk saw it ("" = none set). */
  discountStamp: z.string().max(40, "invalidDiscount").optional(),
  discountKind,
  discountValue: shortText,
  discountBearer,
  discountSplitKind,
  discountBranchPart: shortText,
  discountReason: z.preprocess(blank, z.string().trim().max(DISCOUNT_REASON_MAX, "tooLong").optional()),
});

export type PaymentDiscountFields = z.infer<typeof paymentDiscountFieldsSchema>;

type InputResult =
  | { ok: true; input: DiscountInput }
  | { ok: false; field: "discountValue" | "discountBranchPart"; error: "invalidDiscount" | "invalidSplit" };

/**
 * What staff typed → a `DiscountInput` (no money math: the percent stays a
 * percent, an EGP amount becomes piastres through `parseEgpToPiastres`).
 * Whether it fits the price and the shares is `discountedSplit`'s answer.
 */
export function discountInputFrom(fields: {
  discountKind?: "PERCENT" | "FIXED";
  discountValue?: string;
  discountBearer?: "BRANCH" | "TEACHER" | "SPLIT";
  discountSplitKind?: "PERCENT" | "AMOUNT";
  discountBranchPart?: string;
}): InputResult {
  const kind = fields.discountKind;
  const raw = fields.discountValue;
  if (!kind || !raw) return { ok: false, field: "discountValue", error: "invalidDiscount" };
  let value: number | null;
  if (kind === "PERCENT") {
    const digits = toAsciiDigits(raw).trim();
    value = /^\d{1,3}$/.test(digits) ? Number(digits) : null;
    if (value !== null && (value < 1 || value > 100)) value = null;
  } else {
    value = parseEgpToPiastres(raw, MAX_PRICE_PIASTRES);
    if (value !== null && value < 1) value = null;
  }
  if (value === null) return { ok: false, field: "discountValue", error: "invalidDiscount" };
  const bearer = fields.discountBearer;
  if (!bearer) return { ok: false, field: "discountValue", error: "invalidDiscount" };
  if (bearer !== "SPLIT") return { ok: true, input: { kind, value, bearer } };
  // Z5 (D-Z05 item 1) — the branch's part as a whole percent of the discount (0–100).
  if (fields.discountSplitKind === "PERCENT") {
    const digits = toAsciiDigits(fields.discountBranchPart ?? "").trim();
    const percent = /^\d{1,3}$/.test(digits) ? Number(digits) : null;
    if (percent === null || percent > 100) return { ok: false, field: "discountBranchPart", error: "invalidSplit" };
    return { ok: true, input: { kind, value, bearer, branchPercent: percent } };
  }
  const part = fields.discountBranchPart ? parseEgpToPiastres(fields.discountBranchPart, MAX_PRICE_PIASTRES) : null;
  if (part === null) return { ok: false, field: "discountBranchPart", error: "invalidSplit" };
  return { ok: true, input: { kind, value, bearer, branchPart: part } };
}

/**
 * A payment form's discount fields → `recordPayment`'s choice, or the error
 * key to show. The caller checks `payment.discount` when the choice is
 * `none` or `custom` (`discountNeedsPermission`).
 */
export function paymentDiscountChoiceFrom(
  fields: PaymentDiscountFields,
): { ok: true; choice: PaymentDiscountChoice } | { ok: false; error: string; field?: string } {
  if (fields.discountMode === "none") return { ok: true, choice: { mode: "none" } };
  if (fields.discountMode === "session") {
    return { ok: true, choice: { mode: "session", stamp: fields.discountStamp ?? "" } };
  }
  const parsed = discountInputFrom(fields);
  if (!parsed.ok) return { ok: false, error: parsed.error, field: parsed.field };
  const reason = fields.discountReason ?? "";
  if (reason.length === 0) return { ok: false, error: "required", field: "discountReason" };
  return { ok: true, choice: { mode: "custom", input: parsed.input, reason } };
}

/** A choice other than the session's own default needs `payment.discount` (D-Y11 item 7). */
export function discountNeedsPermission(choice: PaymentDiscountChoice): boolean {
  return choice.mode !== "session";
}

/** The session-wide discount dialog (D-Y11 item 6). `clear` removes it. */
export const sessionDiscountSchema = z.object({
  locale: localeSchema,
  sessionId: z.string().trim().min(1, "notFound").max(64, "notFound"),
  intent: z.enum(["set", "clear"], { error: "invalidDiscount" }),
  discountKind,
  discountValue: shortText,
  discountBearer,
  discountSplitKind,
  discountBranchPart: shortText,
  discountReason: z.preprocess(blank, z.string().trim().max(DISCOUNT_REASON_MAX, "tooLong").optional()),
});

/** The live preview's arguments (a Server Action called with values, not a form). */
export const discountPreviewSchema = z.object({
  sessionId: z.string().trim().min(1).max(64),
  discountKind,
  discountValue: shortText,
  discountBearer,
  discountSplitKind,
  discountBranchPart: shortText,
});

export type DiscountPreviewArgs = z.input<typeof discountPreviewSchema>;

/** What the preview answers: piastres, or an error key. Shares only for `center.profit.view`. */
export type DiscountPreviewState =
  | {
      ok: true;
      price: number;
      discount: number;
      collected: number;
      centerPart: number;
      teacherPart: number;
      /**
       * Z5 (D-Z05 item 1) — each side's part as a percent of the discount, for
       * the preview's "in money and in percent" (one decimal, server-computed).
       */
      centerPartPercent: number;
      teacherPartPercent: number;
      centerShare: number | null;
      teacherShare: number | null;
    }
  | { ok: false; error: string; field?: string };
