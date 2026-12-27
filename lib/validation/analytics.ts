import { z } from "zod";

// Relative imports on purpose, matching lib/validation/sessions.ts and
// lib/validation/settings.ts: this module stays resolvable outside the
// Next.js runtime so `npm run check:analytics` can exercise the real schemas.
import { localeSchema } from "./auth.ts";
import { dateFilterSchema } from "./date-filter.ts";
import { dateOnlyField } from "./class-period.ts";
import { mutationIdField } from "./mutation-id.ts";
import { payoutMethodField } from "./paid-with.ts";
import { MAX_PIASTRES, parseEgpToPiastres } from "../money.ts";

/**
 * Analytics & Expenses schemas (M6). Every Server Action parses its input
 * through one of these before touching the database (docs/02 §7).
 *
 * Messages are **i18n keys** — `Analytics.errors` / `Expenses.errors` — never
 * user-facing copy.
 */

const recordId = z.string().trim().min(1, "notFound").max(64, "notFound");

const optionalRef = z
  .string()
  .trim()
  .max(64, "notFound")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

const entityName = z.string().trim().min(1, "required").max(80, "tooLong");

const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on" || value === "true");

const base = { locale: localeSchema };

// ── Date filters (Analytics + Expenses share the shared date filter, M18) ──

/** Analytics adds one dimension (teacher) on top of the shared date filter. */
export const analyticsFilterSchema = dateFilterSchema.extend({
  teacherId: optionalRef,
});

/**
 * Z5 (D-Z05 item 2) — the Discounts page: the shared date filter plus, under
 * the organization roll-up, one branch (blank = every branch the viewer may read).
 */
export const discountsFilterSchema = dateFilterSchema.extend({
  branch: optionalRef,
});

/** BUG1B — the Corrected payment methods page: Analytics' own filters, and a branch under the roll-up. */
export const methodCorrectionsFilterSchema = analyticsFilterSchema.extend({ branch: optionalRef });

/** Expenses reuse the exact same date filter, with no teacher dimension. */
export const expenseFilterSchema = dateFilterSchema;

// ── Expense categories (master data — same shape as lib/validation/settings.ts) ─

/** AA1 (D-AA1): two names, English and Arabic, both required — free text in either script. */
export const expenseCategorySchema = z.object({ ...base, nameEn: entityName, nameAr: entityName });
export const expenseCategoryUpdateSchema = expenseCategorySchema.extend({ id: recordId });
export const expenseCategoryToggleSchema = z.object({
  ...base,
  id: recordId,
  active: checkbox,
});
export const expenseCategoryDeleteSchema = z.object({ ...base, id: recordId });

// ── Expenses (append, void with a reason, audit — D-24) ─────────────────────

export const expenseCreateSchema = z.object({
  ...base,
  categoryId: optionalRef,
  amount: z
    .string()
    .trim()
    .min(1, "required")
    .transform((value, ctx) => {
      const piastres = parseEgpToPiastres(value);
      if (piastres === null || piastres > MAX_PIASTRES || piastres <= 0) {
        ctx.addIssue({ code: "custom", message: "invalidAmount" });
        return z.NEVER;
      }
      return piastres;
    }),
  // SEC-50: a strict calendar day. "Not in the future and not older than the
  // centre's visibility window" (D-24) needs the centre's clock, so the
  // action checks it (lib/db/expenses.ts's `expenseDateError`).
  mutationId: mutationIdField,
  date: dateOnlyField,
  // BUG1: how it was paid.
  paymentMethodId: payoutMethodField,
  note: z
    .string()
    .trim()
    .max(200, "tooLong")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

/** D-24: an expense is voided with a reason, never deleted. */
export const expenseVoidSchema = z.object({
  ...base,
  id: recordId,
  reason: z.string().trim().min(1, "required").max(200, "tooLong"),
});
