import type { Prisma } from "@prisma/client";

/**
 * The audit trail's categories (SEC-07; Z10 added Discounts, D-Z10 item 1) —
 * the branch Audit trail's tabs and KayEdu's category filter on its two audit
 * pages. `unpaid` is a tab of the branch trail only: it lists attendance,
 * not audit rows. Pure (no `@/` imports): gates import it directly.
 */

export const AUDIT_FILTERS = ["all", "voids", "absent", "refunds", "discounts", "settlements", "pricing", "unpaid"] as const;
export type AuditFilter = (typeof AUDIT_FILTERS)[number];
/** The categories that are audit rows (`unpaid` is attendance) — also KayEdu's category filter. */
export type AuditCategory = Exclude<AuditFilter, "unpaid">;
export const AUDIT_CATEGORIES = AUDIT_FILTERS.filter((filter): filter is AuditCategory => filter !== "unpaid");

/** Price and centre-cut configuration — every place money is configured. */
const PRICING_ACTIONS = [
  "classGroup.create",
  "classGroup.update",
  "session.create",
  "session.shareOverride.update",
  // AA6 (T21) — a session's own cut, changed with its recorded payments split again.
  "session.cut.change",
  // Y11 (D-Y11) — discounts change what a session's payments collect.
  "session.discount.set",
  "session.discount.clear",
  "payment.discount",
  // Y13 (D-Y13) — a workbook's price and the branch's cut per copy.
  "workbook.create",
  "workbook.update",
  "center.settings.update",
  "catalog.selection.update",
  "catalog.scope.update",
];

const FILTER_WHERE: Record<AuditCategory, Prisma.AuditLogWhereInput> = {
  all: {},
  // Y13: a workbook sale's void is a void too.
  voids: { action: { in: ["payment.void", "expense.void", "workbook.sale.void"] } },
  absent: { action: "attendance.correct", after: { path: ["attendanceStatus"], equals: "ABSENT" } },
  refunds: { action: "payment.refund" },
  // Z10 (D-Z10 item 1): a payment's discount, and a session-wide one set or cleared.
  discounts: { OR: [{ action: "payment.discount" }, { action: { startsWith: "session.discount." } }] },
  settlements: { action: { startsWith: "settlement." } },
  pricing: { action: { in: PRICING_ACTIONS } },
};

/**
 * What a branch reads of its own trail (Y20; BUG4, note 24, D-BUG4-13): never
 * what KayEdu wrote in support mode, and never that KayEdu came to look. Those
 * rows stay complete on KayEdu's own audit pages. The one place that rule
 * lives; every branch-side read of `AuditLog` spreads it.
 */
export const BRANCH_TRAIL_WHERE = {
  actorKind: "USER",
  NOT: { OR: [{ action: { startsWith: "platform.support." } }, { action: "platform.workspace.view" }] },
} satisfies Prisma.AuditLogWhereInput;

/** One category's condition on `AuditLog`. */
export function auditCategoryWhere(category: AuditCategory): Prisma.AuditLogWhereInput {
  return FILTER_WHERE[category];
}
