import type { Prisma, PrismaClient, Session } from "@prisma/client";

// Relative imports on purpose — `npm run check:payments` exercises this
// module directly, outside the Next.js runtime (like lib/db/payments.ts).
import { discountedSplit, type DiscountError, type DiscountInput, type DiscountedSplit } from "../money.ts";
import { writeAuditRow } from "./audit-row.ts";
import { sessionCut, sessionDiscountInput, sessionDiscountStamp, type SessionDiscountRow } from "./payments.ts";
import { ensureSessionOpenOrAutoClose, loadGateSession, runInTransaction } from "./session-lifecycle.ts";

/**
 * Discounts (Y11, D-Y11): the session-wide discount and the dialog's preview.
 * A payment's own discount is decided inside `recordPayment`
 * (lib/db/payments.ts) — the only writer of `Payment` — and the arithmetic is
 * lib/money.ts's `discountedSplit`, the only place it lives. Nothing here
 * ever touches a recorded payment (CLAUDE.md rule 2).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** The `Session` columns a page reads to show and pre-fill the session-wide discount. */
export const SESSION_DISCOUNT_SELECT = {
  discountKind: true,
  discountValue: true,
  discountBearer: true,
  discountBranchPart: true,
  discountSplitKind: true,
  discountSplitValue: true,
  discountReason: true,
  discountSetAt: true,
} as const;

/** A session-wide discount as the page shows it, plus the stamp a desk sends back. */
export type SessionDiscountView = {
  kind: "PERCENT" | "FIXED";
  value: number;
  bearer: "BRANCH" | "TEACHER" | "SPLIT";
  /** SPLIT entered as an amount (or set before Z5), piastres. */
  branchPart: number | null;
  /** Z5 — SPLIT entered as a percent: the branch's share of the discount, 0–100. */
  branchPercent: number | null;
  reason: string;
};

/** The session's discount, or null when none is set. */
export function sessionDiscountView(row: SessionDiscountRow): SessionDiscountView | null {
  const input = sessionDiscountInput(row);
  if (!input) return null;
  return {
    kind: input.kind,
    value: input.value,
    bearer: input.bearer,
    branchPart: input.branchPart ?? null,
    branchPercent: input.branchPercent ?? null,
    reason: row.discountReason ?? "",
  };
}

export { sessionDiscountStamp };

export type SetSessionDiscountResult =
  | { ok: true; session: Session; changed: boolean }
  | {
      ok: false;
      error:
        | "notFound"
        | "sessionClosed"
        | "sessionCancelled"
        | "sessionRescheduled"
        | "missingCut"
        | "reasonRequired"
        | DiscountError;
    };

/**
 * Sets (`input` given) or clears (`input` null) a session's discount (D-Y11
 * item 6). Under the session's **exclusive** lock, so every payment recorded
 * in this session is either wholly before the change or wholly after it;
 * payments already recorded are never touched. Validated against the
 * session's price and cut **now** with the same `discountedSplit` a payment
 * uses (a later price or cut change is re-checked when each payment is
 * recorded). Audited on the same transaction: `session.discount.set` /
 * `session.discount.clear`, ids and amounts only (the reason lives on the
 * session, D-20). Refused on a closed, cancelled or rescheduled session.
 * `discountSetAt` moves on every change, clear included — the stamp a desk's
 * pre-filled payment is checked against.
 *
 * `historicalBackfill` (the seed and the gates only, like every other session
 * writer's): states a past session's history directly — no auto-close.
 */
export async function setSessionDiscount(
  db: Db,
  centerId: string,
  sessionId: string,
  change: { input: DiscountInput; reason: string } | null,
  actorUserId: string,
  options: { now?: Date; historicalBackfill?: true } = {},
): Promise<SetSessionDiscountResult> {
  const now = options.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<SetSessionDiscountResult> => {
    const gate = await ensureSessionOpenOrAutoClose(tx, sessionId, centerId, now, {
      exclusive: true,
      historicalBackfill: options.historicalBackfill,
    });
    if (gate.status === "missing") return { ok: false, error: "notFound" };
    if (gate.status === "refused") return { ok: false, error: gate.reason };

    const current = await tx.session.findFirst({
      where: { id: sessionId, centerId },
      select: SESSION_DISCOUNT_SELECT,
    });
    if (!current) return { ok: false, error: "notFound" };
    const before = sessionDiscountInput(current);

    if (!change) {
      if (!before) {
        const unchanged = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
        return { ok: true, session: unchanged, changed: false };
      }
      const cleared = await tx.session.update({
        where: { id: sessionId },
        data: {
          discountKind: null,
          discountValue: null,
          discountBearer: null,
          discountBranchPart: null,
          discountSplitKind: null,
          discountSplitValue: null,
          discountReason: null,
          discountSetAt: now,
          discountSetBy: actorUserId,
        },
      });
      await writeAuditRow(tx, {
        centerId,
        actorUserId,
        action: "session.discount.clear",
        entityType: "Session",
        entityId: sessionId,
        before: discountAuditFields(before),
      });
      return { ok: true, session: cleared, changed: true };
    }

    const reason = change.reason.trim();
    if (reason.length === 0) return { ok: false, error: "reasonRequired" };
    const cut = sessionCut(gate.session);
    if (!cut) return { ok: false, error: "missingCut" };
    const priced = discountedSplit(gate.session.priceSnapshot, cut.type, cut.value, change.input);
    if (!priced.ok) return { ok: false, error: priced.error };

    // Z5 (D-Z05 item 1) — a SPLIT stores how it was entered. As an amount, the
    // part is also `discountBranchPart` (Y11's column, so a reader from before
    // Z5 still reads it); as a percent there is no fixed part — each payment's
    // part is computed from its own price when it is recorded.
    const splitKind = priced.split.splitKind;
    const splitValue = priced.split.splitValue;
    const branchPart = splitKind === "AMOUNT" ? splitValue : null;
    const updated = await tx.session.update({
      where: { id: sessionId },
      data: {
        discountKind: change.input.kind,
        discountValue: change.input.value,
        discountBearer: change.input.bearer,
        discountBranchPart: branchPart,
        discountSplitKind: splitKind,
        discountSplitValue: splitValue,
        discountReason: reason,
        discountSetAt: now,
        discountSetBy: actorUserId,
      },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "session.discount.set",
      entityType: "Session",
      entityId: sessionId,
      before: before ? discountAuditFields(before) : null,
      after: {
        ...discountAuditFields(
          splitKind === "PERCENT"
            ? { ...change.input, branchPart: null, branchPercent: splitValue }
            : { ...change.input, branchPart, branchPercent: null },
        ),
        // What it comes to at the session's current price.
        priceSnapshot: gate.session.priceSnapshot,
        discountSnapshot: priced.split.discount,
        discountCenterPartSnapshot: priced.split.centerPart,
        discountTeacherPartSnapshot: priced.split.teacherPart,
      },
    });
    return { ok: true, session: updated, changed: true };
  });
}

/**
 * A session discount's audit fields: enums and amounts only (D-20). Z5
 * (D-Z05 item 4): a SPLIT also carries its split kind and value as entered
 * (a split set before Z5 reads as AMOUNT with its part).
 */
function discountAuditFields(input: DiscountInput) {
  const split = input.bearer !== "SPLIT"
    ? { kind: null, value: null }
    : input.branchPercent !== null && input.branchPercent !== undefined
      ? { kind: "PERCENT" as const, value: input.branchPercent }
      : { kind: "AMOUNT" as const, value: input.branchPart ?? null };
  return {
    discountKind: input.kind,
    discountValue: input.value,
    discountBearer: input.bearer,
    discountBranchPart: input.branchPart ?? null,
    discountSplitKind: split.kind,
    discountSplitValue: split.value,
  };
}

export type DiscountPreview =
  | { ok: true; price: number; split: DiscountedSplit }
  | { ok: false; error: "notFound" | "missingCut" | DiscountError };

/**
 * The dialog's live preview (D-Y11 item 5): price, discount, collected and the
 * two shares for this session, computed by the same `discountedSplit` the
 * payment will use — on the server, never in the browser (CLAUDE.md rule 3).
 * Read-only and unlocked: the payment re-checks everything when it is recorded.
 */
export async function previewSessionDiscount(
  db: Db,
  centerId: string,
  sessionId: string,
  input: DiscountInput | null,
): Promise<DiscountPreview> {
  const session = await loadGateSession(db, centerId, sessionId);
  if (!session) return { ok: false, error: "notFound" };
  const cut = sessionCut(session);
  if (!cut) return { ok: false, error: "missingCut" };
  const priced = discountedSplit(session.priceSnapshot, cut.type, cut.value, input);
  if (!priced.ok) return { ok: false, error: priced.error };
  return { ok: true, price: session.priceSnapshot, split: priced.split };
}
