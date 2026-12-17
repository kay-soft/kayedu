import type { AttendanceStatus } from "@prisma/client";

/**
 * What the one-page session receipt says happened (AA7, T18, D-AA7-5) — the
 * short version of the Details tab's log. Pure, so `check:payments` runs it
 * directly.
 *
 * Only three things are worth a line on paper: a student who was Present or
 * Late and is no longer, a voided payment, a refund. A void or a refund also
 * resets the student (T5), so the two are **one** line, with both statuses on
 * it. The branch cut's own line (AA6) is the receipt's, beside these.
 */

type CheckedIn = Extract<AttendanceStatus, "PRESENT" | "LATE">;

/** The parts of a student's timeline this reads (`ReceiptChangeEvent`, receipt-data.ts). */
type TimelineEvent =
  | { kind: "checkIn"; at: Date }
  | { kind: "payment"; at: Date }
  | { kind: "reversal"; at: Date; paymentId: string }
  | { kind: "change"; at: Date; fromStatus: AttendanceStatus; toStatus: AttendanceStatus; reason: string | null };

export type ReceiptShortChange = {
  key: string;
  kind: "absent" | "void" | "refund";
  studentName: string;
  at: Date | null;
  /** Present or Late, when the student was checked in and no longer is. */
  from: CheckedIn | null;
  /** The voided or refunded amount, piastres; null for an attendance change alone. */
  amount: number | null;
  reason: string | null;
};

const checkedIn = (status: AttendanceStatus): status is CheckedIn => status !== "ABSENT";

export function receiptShortChanges(view: {
  changes: readonly { studentProfileId: string; studentName: string; events: readonly TimelineEvent[] }[];
  voids: readonly { paymentId: string; studentName: string; amount: number; voidedAt: Date | null; reason: string | null }[];
  refunds: readonly { paymentId: string; studentName: string; amount: number; refundedAt: Date; reason: string }[];
}): ReceiptShortChange[] {
  const lines: ReceiptShortChange[] = [];
  /** The status each void or refund took away. */
  const resetBy = new Map<string, CheckedIn>();
  for (const entry of view.changes) {
    entry.events.forEach((event, index) => {
      if (event.kind !== "change" || event.toStatus !== "ABSENT" || !checkedIn(event.fromStatus)) return;
      const cause = entry.events[index - 1];
      if (cause?.kind === "reversal") {
        resetBy.set(cause.paymentId, event.fromStatus);
        return;
      }
      lines.push({
        key: `${entry.studentProfileId}:${index}`,
        kind: "absent",
        studentName: entry.studentName,
        at: event.at,
        from: event.fromStatus,
        amount: null,
        reason: event.reason,
      });
    });
  }
  for (const line of view.voids) {
    lines.push({
      key: line.paymentId,
      kind: "void",
      studentName: line.studentName,
      at: line.voidedAt,
      from: resetBy.get(line.paymentId) ?? null,
      amount: line.amount,
      reason: line.reason,
    });
  }
  for (const line of view.refunds) {
    lines.push({
      key: line.paymentId,
      kind: "refund",
      studentName: line.studentName,
      at: line.refundedAt,
      from: resetBy.get(line.paymentId) ?? null,
      amount: line.amount,
      reason: line.reason,
    });
  }
  return lines.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0) || a.key.localeCompare(b.key));
}
