import { getLocale } from "next-intl/server";
import type { AttendanceStatus, SessionCloseMode, WorkbookKind } from "@prisma/client";

import { prisma } from "@/lib/db/client";
import {
  sessionReceiptFastNames,
  sessionReceiptLines,
  sessionReceiptStudents,
  sessionReceiptTotals,
  type SessionReceiptTotals,
} from "@/lib/db/payments";
import { sessionChangeLog, sessionClosure, type ChangeLogEvent } from "@/lib/db/session-lifecycle";
import { expectedCountsForSessions } from "@/lib/db/sessions";
import {
  sessionWorkbookSales,
  sessionWorkbookTotals,
  type SessionWorkbookTotals,
} from "@/lib/db/session-workbooks";
import { payerSignatureUrl, sessionPayer } from "@/lib/db/signatures";
import type { AttendanceDisplay } from "@/lib/attendance-rules";
import { displayName, localDisplayName } from "@/lib/person-name";
import type { SessionCut } from "@/lib/session-hours";

/** One line of a student's "Changes during session" timeline (T5), names resolved for display. */
export type ReceiptChangeEvent =
  | { kind: "checkIn"; at: Date; status: AttendanceStatus }
  | { kind: "payment"; at: Date; amount: number; byName: string | null }
  | { kind: "reversal"; at: Date; reversal: "void" | "refund"; paymentId: string; amount: number; reason: string | null; byName: string | null }
  | { kind: "change"; at: Date; fromStatus: AttendanceStatus; toStatus: AttendanceStatus; reason: string | null; byName: string | null };

/** One changed student and their timeline, in order. */
export type ReceiptChange = {
  studentProfileId: string;
  studentName: string;
  events: ReceiptChangeEvent[];
};

function receiptEvent(event: ChangeLogEvent, locale: string): ReceiptChangeEvent {
  const name = (person: { firstName: string; lastName: string } | null) => (person ? displayName(person, locale) : null);
  switch (event.kind) {
    case "checkIn":
      return event;
    case "payment":
      return { kind: "payment", at: event.at, amount: event.amount, byName: name(event.byName) };
    case "reversal":
      return {
        kind: "reversal",
        at: event.at,
        reversal: event.reversal,
        paymentId: event.paymentId,
        amount: event.amount,
        reason: event.reason,
        byName: name(event.byName),
      };
    case "change":
      return {
        kind: "change",
        at: event.at,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
        byName: name(event.byName),
      };
  }
}

export type ReceiptClosure = {
  closedAt: Date;
  closeMode: SessionCloseMode;
  closedByName: string | null;
} | null;

/** AA6 (D-AA6-4) — the session's branch cut changed: one line, however many payments it re-recorded. */
export type ReceiptCutChange = {
  id: string;
  from: SessionCut;
  to: SessionCut;
  paymentsResplit: number;
  changedAt: Date;
  changedByName: string | null;
};

/** A voided payment, as the receipt lists it (SEC-07, D-06 (a)). */
export type ReceiptVoid = {
  paymentId: string;
  studentName: string;
  amount: number;
  voidedAt: Date | null;
  voidedByName: string | null;
  reason: string | null;
};

/** A refunded payment, as the receipt lists it (SEC-19). */
export type ReceiptRefund = {
  paymentId: string;
  studentName: string;
  amount: number;
  refundedAt: Date;
  refundedByName: string | null;
  reason: string;
};

/** Y11 — a discounted payment, as the receipt lists it (D-Y11 item 8). */
export type ReceiptDiscount = {
  paymentId: string;
  studentName: string;
  price: number;
  discount: number;
  centerPart: number;
  teacherPart: number;
  /** Z5 — a SPLIT as entered (null for Branch / Teacher, and a split before Z5). */
  splitKind: "PERCENT" | "AMOUNT" | null;
  splitValue: number | null;
  amount: number;
  refunded: boolean;
};

/** A PRESENT/LATE attendee with no payment (SEC-07). */
export type ReceiptUnpaid = {
  attendeeId: string;
  studentName: string;
  status: "PRESENT" | "LATE";
};

/**
 * Y14 (D-Y14 item 4) — a workbook sale made at the session, as the receipt's
 * Workbooks section lists it: who bought what, the copies, the amount and the
 * two frozen shares. A voided one is listed, marked, and outside every total.
 */
export type ReceiptWorkbookSale = {
  saleId: string;
  workbookId: string;
  title: string;
  /** Z7 — a printed workbook, or a codes product. */
  kind: WorkbookKind;
  /** The buying student's profile (the roster row's badge); null for a walk-in. */
  studentProfileId: string | null;
  /** The student's name at this branch; null for a walk-in (then `buyerName`, if one was typed). */
  studentName: string | null;
  buyerName: string | null;
  quantity: number;
  unitPrice: number;
  amount: number;
  centerShare: number;
  teacherShare: number;
  /** How it is paid now (BUG1B: the roster's "Change payment method"). */
  paymentMethodId: string;
  methodLabel: string;
  voided: boolean;
};

export type ReceiptWorkbooks = {
  lines: ReceiptWorkbookSale[];
  totals: SessionWorkbookTotals;
};

/** AA7 (T18) — one student on the one-page receipt: name · status · paid · how (BUG1). */
export type ReceiptStudent = {
  attendeeId: string;
  studentProfileId: string;
  name: string;
  status: AttendanceDisplay;
  /** Piastres; null reads "—" (nothing paid, or it was given back). */
  paid: number | null;
  /** The method frozen on that payment; null with `paid`. */
  method: string | null;
  /** BUG1B — the method was corrected since. */
  methodCorrected: boolean;
};

/** ADD8 (D-ADD8-5) — someone who came by a name alone: name · paid · how. They came, so no status. */
export type ReceiptFastName = Pick<ReceiptStudent, "attendeeId" | "name" | "paid" | "method" | "methodCorrected">;

export type SessionReceiptView = {
  totals: SessionReceiptTotals;
  /** AA7 — everyone on the roster, by name. */
  students: ReceiptStudent[];
  /** ADD8 — the group "Fast attendance", in the order typed. Their money is in the totals. */
  fastNames: ReceiptFastName[];
  /**
   * Z5 (D-Z05 item 3) — the summary's "attended / expected": attended is
   * Present + Late; expected is who the class expects at this session (Z4's
   * one rule, `expectedCountsForSessions`), null for a session with no class.
   */
  attendance: { attended: number; expected: number | null };
  closure: ReceiptClosure;
  changes: ReceiptChange[];
  /** AA6 — shown only with the shares (`showProfit`): a cut says what they are. */
  cutChanges: ReceiptCutChange[];
  voids: ReceiptVoid[];
  refunds: ReceiptRefund[];
  unpaid: ReceiptUnpaid[];
  discounts: ReceiptDiscount[];
  /** Y14 — the workbooks sold at this session; apart from the attendance money. */
  workbooks: ReceiptWorkbooks;
};

/**
 * Everything a session receipt shows (R2, SEC-2b) — the frozen-snapshot
 * totals (`sessionReceiptTotals`: collected net of refunds, voided payments
 * outside every total), how and when the session closed, the live-session
 * change log (T5: one timeline per changed student — `sessionChangeLog`), and — so nothing that took money off the books is invisible
 * (SEC-07) — every voided payment, every refund and every present-but-unpaid
 * attendee, by name. The on-screen receipt, the staff print route and the
 * teacher print route all load through here, so there is one receipt,
 * rendered three ways — never a second implementation of what it adds up.
 */
export async function loadSessionReceiptView(
  centerId: string,
  session: {
    id: string;
    closedAt: Date | null;
    closeMode: SessionCloseMode | null;
    closedBy: string | null;
    classGroupId: string | null;
    date: Date;
    startTime: string;
    timezone: string | null;
  },
  /** The branch's timezone — a session without its own frozen zone reads in it. */
  centreZone: string,
): Promise<SessionReceiptView> {
  // Z12 (D-Z12): names in the page's language — the receipt and both prints.
  const locale = await getLocale();
  const [totals, closure, changes, lines, workbookLines, workbookTotals, students, expected, fastNames] = await Promise.all([
    sessionReceiptTotals(prisma, centerId, session.id),
    sessionClosure(prisma, centerId, session),
    sessionChangeLog(prisma, centerId, session.id),
    sessionReceiptLines(prisma, centerId, session.id),
    sessionWorkbookSales(prisma, centerId, session.id),
    sessionWorkbookTotals(prisma, centerId, session.id),
    sessionReceiptStudents(prisma, centerId, session.id, session.closedAt !== null),
    expectedCountsForSessions(prisma, centerId, [session], centreZone),
    sessionReceiptFastNames(prisma, centerId, session.id),
  ]);

  return {
    totals,
    students: students
      .map((row) => ({
        attendeeId: row.attendeeId,
        studentProfileId: row.studentProfileId,
        name: displayName(row.studentName, locale),
        status: row.status,
        paid: row.paid,
        method: row.method,
        methodCorrected: row.methodCorrected,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
    fastNames: fastNames.map((row) => ({ ...row, name: displayName(row.name, locale) })),
    attendance: {
      attended: totals.presentCount + totals.lateCount,
      expected: session.classGroupId ? (expected.get(session.id) ?? 0) : null,
    },
    closure: closure
      ? {
          closedAt: closure.closedAt,
          closeMode: closure.closeMode,
          closedByName: closure.closedByName ? displayName(closure.closedByName, locale) : null,
        }
      : null,
    changes: changes.map((entry) => ({
      studentProfileId: entry.studentProfileId,
      studentName: displayName(entry.studentName, locale),
      events: entry.events.map((event) => receiptEvent(event, locale)),
    })),
    cutChanges: lines.cutChanges.map((line) => ({
      ...line,
      changedByName: line.changedByName ? displayName(line.changedByName, locale) : null,
    })),
    voids: lines.voids.map((line) => ({
      paymentId: line.paymentId,
      studentName: displayName(line.studentName, locale),
      amount: line.amount,
      voidedAt: line.voidedAt,
      voidedByName: line.voidedByName ? displayName(line.voidedByName, locale) : null,
      reason: line.reason,
    })),
    refunds: lines.refunds.map((line) => ({
      paymentId: line.paymentId,
      studentName: displayName(line.studentName, locale),
      amount: line.amount,
      refundedAt: line.refundedAt,
      refundedByName: line.refundedByName ? displayName(line.refundedByName, locale) : null,
      reason: line.reason,
    })),
    unpaid: lines.unpaid.map((line) => ({
      attendeeId: line.attendeeId,
      studentName: displayName(line.studentName, locale),
      status: line.status,
    })),
    discounts: lines.discounts.map((line) => ({ ...line, studentName: displayName(line.studentName, locale) })),
    workbooks: {
      lines: workbookLines.map((line) => ({
        saleId: line.saleId,
        workbookId: line.workbookId,
        title: line.title,
        kind: line.kind,
        studentProfileId: line.studentProfileId,
        studentName: line.student ? localDisplayName(line.student, line.student.user, locale) : null,
        buyerName: line.buyerName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount: line.amount,
        centerShare: line.centerShare,
        teacherShare: line.teacherShare,
        paymentMethodId: line.paymentMethodId,
        methodLabel: line.methodLabel,
        voided: line.voided,
      })),
      totals: workbookTotals,
    },
  };
}

/** Who paid the teacher for this session, for the receipt's "Paid by" line. */
export type ReceiptPayer = { name: string; signatureUrl: string | null };

/**
 * AA7 (T29) — read only by the two print pages, when they render: the person
 * who paid this session's settlement and a 10-minute link to their signature.
 * Null until the teacher has been paid — both are then left blank for a pen.
 */
export async function loadReceiptPayer(centerId: string, sessionId: string): Promise<ReceiptPayer | null> {
  const [locale, payer] = await Promise.all([getLocale(), sessionPayer(prisma, centerId, sessionId)]);
  if (!payer) return null;
  return { name: displayName(payer.name, locale), signatureUrl: await payerSignatureUrl(payer) };
}
