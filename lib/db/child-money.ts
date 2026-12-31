import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: the gates run this module outside the Next.js runtime.
import { salePart, sessionPart, type RecordPart } from "./record-part.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * What a parent reads of their child's money (AA14, A2, D-AA14-22 — D-AA9-10
 * re-decided): the child's **own** paid amounts and purchases, at a branch and
 * in a PERSONAL workspace alike. Through the child's own profile at one place
 * (`centerId` + `studentProfileId`, an option of `requireParentUser()`) — never
 * a `where` across centres.
 *
 * The selects are the rule: the amount paid, whether it was refunded or
 * voided, the product's title and quantity — never a share, a cut, a price
 * before discount, a discount or its reason, a void's reason, who recorded it,
 * or another student's row (`check:parent`).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type ChildPaymentState = "PAID" | "REFUNDED" | "VOIDED";
export type ChildPayment = { amount: number; state: ChildPaymentState };

/** The rows one session's attendance may carry, newest first: the standing one, else the refunded one, else the voided one. */
export function shownPayment(rows: readonly { amount: number; voided: boolean; refunded: boolean }[]): ChildPayment | null {
  const paid = rows.find((row) => !row.voided && !row.refunded);
  if (paid) return { amount: paid.amount, state: "PAID" };
  const refunded = rows.find((row) => !row.voided);
  if (refunded) return { amount: refunded.amount, state: "REFUNDED" };
  const voided = rows[0];
  return voided ? { amount: voided.amount, state: "VOIDED" } : null;
}

/** The child's own payment for each of these sessions, by session id. A session with none is absent. */
export async function childSessionPayments(
  db: Db,
  centerId: string,
  studentProfileId: string,
  sessionIds: readonly string[],
  part: RecordPart,
): Promise<Map<string, ChildPayment>> {
  if (sessionIds.length === 0) return new Map();
  const rows = await db.payment.findMany({
    where: scopedWhere(centerId, { studentProfileId, sessionId: { in: [...new Set(sessionIds)] }, session: sessionPart(part) }),
    select: { sessionId: true, amount: true, voided: true, refunded: true },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
  });
  const bySession = new Map<string, typeof rows>();
  for (const row of rows) bySession.set(row.sessionId, [...(bySession.get(row.sessionId) ?? []), row]);
  return new Map(
    [...bySession].flatMap(([sessionId, own]) => {
      const shown = shownPayment(own);
      return shown ? [[sessionId, shown] as const] : [];
    }),
  );
}

export type ChildPurchase = {
  id: string;
  title: string;
  kind: "WORKBOOK" | "CODE";
  quantity: number;
  amount: number;
  soldAt: Date;
  voided: boolean;
};

/** The workbooks and code cards sold to the child at one place, newest first (the last 100). */
export async function childPurchases(db: Db, centerId: string, studentProfileId: string, part: RecordPart): Promise<ChildPurchase[]> {
  const rows = await db.workbookSale.findMany({
    where: scopedWhere(centerId, { studentProfileId, ...salePart(part) }),
    select: {
      id: true,
      quantity: true,
      amount: true,
      soldAt: true,
      voided: true,
      workbook: { select: { title: true, kind: true } },
    },
    orderBy: [{ soldAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  return rows.map(({ workbook, ...row }) => ({ ...row, title: workbook.title, kind: workbook.kind }));
}
