import { z } from "zod";

// Relative imports on purpose — the gates read these schemas outside Next.
import { catalogNameKey } from "../catalog.ts";
import { MAX_PAID_WITH_PARTS, parseEgpToPiastres, type PaidWithInput } from "../money.ts";

/**
 * How money that goes out was paid, as a form sends it (BUG1, D-BUG1-2). Shape
 * only: that a method is this branch's own and active, and that the parts make
 * the exact total, is decided on the server's own figures inside the write
 * (`frozenParts`, `frozenMethod` — lib/db/payment-methods.ts).
 */

const methodId = z.string({ error: "methodRequired" }).trim().min(1, "methodRequired").max(64, "invalidMethod");

/** One method for the whole amount: a refund, an expense, a workbook payment. */
export const payoutMethodField = methodId;

/** The field a payout's methods travel in, as JSON (`paidWithValue`). */
export const PAID_WITH_FIELD = "paidWith";

const paidWithRows = z
  .array(z.object({ method: methodId, amount: z.string().max(20).nullable() }))
  .min(1, "methodRequired")
  .max(MAX_PAID_WITH_PARTS, "invalidParts");

/**
 * Pay teacher's method, or its split: `[{ method, amount }]`, the amounts as
 * typed (EGP) and `null` for "all of it", which only a lone method may be.
 */
export const paidWithField = z
  .string({ error: "methodRequired" })
  .max(4_000, "invalidParts")
  .transform((value, ctx): PaidWithInput[] => {
    let rows: ReturnType<typeof paidWithRows.safeParse>;
    try {
      rows = paidWithRows.safeParse(JSON.parse(value));
    } catch {
      ctx.addIssue({ code: "custom", message: "invalidParts" });
      return z.NEVER;
    }
    if (!rows.success) {
      ctx.addIssue({ code: "custom", message: rows.error.issues[0]?.message === "methodRequired" ? "methodRequired" : "invalidParts" });
      return z.NEVER;
    }
    const parts: PaidWithInput[] = [];
    for (const { method, amount } of rows.data) {
      const piastres = amount === null ? null : parseEgpToPiastres(amount);
      if (amount === null ? rows.data.length > 1 : piastres === null || piastres < 1) {
        ctx.addIssue({ code: "custom", message: "invalidParts" });
        return z.NEVER;
      }
      parts.push({ paymentMethodId: method, amount: piastres });
    }
    return parts;
  });

/** What the picker posts: the amounts as typed, or null for "all of it". */
export function paidWithValue(rows: readonly { method: string; amount: string | null }[]): string {
  return JSON.stringify(rows.map(({ method, amount }) => ({ method, amount })));
}

/** The name a new branch's first method has (`DEFAULT_PAYMENT_METHOD_NAMES`, lib/db/payment-methods.ts). */
export const CASH_METHOD_NAME = "Cash";

/**
 * The method a money-**out** form starts on (D-BUG1-4): Cash when the branch has
 * an active method of that name, else its first one (a renamed Cash is still the
 * oldest, so still the first). `methods` is the picker's own list. A default
 * only: the person sees it and may change it, and the server never falls back
 * to it.
 */
export function defaultPayoutMethodId(methods: readonly { id: string; name: string }[]): string {
  const cash = catalogNameKey(CASH_METHOD_NAME);
  return (methods.find((method) => catalogNameKey(method.name) === cash) ?? methods[0])?.id ?? "";
}
