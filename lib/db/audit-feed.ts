import type { AttendanceStatus, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports on purpose — `npm run check:security` reads the feed
// directly, outside the Next.js runtime.
import { auditCategoryWhere, BRANCH_TRAIL_WHERE, type AuditCategory } from "../audit-categories.ts";
import { isKayEduAction } from "../audit-sentence.ts";
import { methodCorrectionViews } from "./method-corrections.ts";
import { actorNames } from "./payments.ts";
import { byUnnamedParent } from "./private-label.ts";
import { FAST_NAME_SELECT, whoName } from "../fast-name.ts";
import { englishName, localPersonName, type PersonNameValues } from "../person-name.ts";

/**
 * The centre audit screen's reads (SEC-2b, D-06 (a), SEC-07). Centre-scoped
 * (`centerId` on every query) and gated on `audit.view` by its page.
 *
 * - **The trail itself is carved out of the data-visibility window** (docs/00
 *   §5.1 "Data visibility window": an audit trail a centre cannot read past
 *   last month is not an audit trail). Each row is shown with its own context
 *   — the student, the amount, the reason — read from the record the row
 *   names, because since D-20 the audit row itself carries ids and amounts
 *   only: the reason lives on the payment, the refund, the change-log row or
 *   the expense.
 * - **Unpaid check-ins are attendance, not audit**, so that list is clamped to
 *   the window like every other attendance read.
 */

type Db = PrismaClient | Prisma.TransactionClient;

// Z10: the categories live in lib/audit-categories.ts (KayEdu's audit pages
// read them too); re-exported here, where the trail's callers import them.
export { AUDIT_CATEGORIES, AUDIT_FILTERS, auditCategoryWhere, type AuditCategory, type AuditFilter } from "../audit-categories.ts";

/** Rows that belong to a teacher's own assessments, never to the centre's trail. */
const TEACHER_ONLY_ENTITIES = ["Assessment", "AssessmentAttempt"];

/**
 * Z10 (D-Z10 item 1): the trail's range and person filters. `from` inclusive,
 * `to` exclusive (lib/validation/audit.ts works them out in the branch's
 * timezone). `personId` is who the trail *shows* as having acted: the
 * teacher on an assistant's row (W7b — the assistant is never named here),
 * otherwise the actor.
 */
export type AuditFeedOptions = {
  from?: Date | null;
  to?: Date | null;
  personId?: string | null;
};

function feedOptionsWhere(options: AuditFeedOptions): Prisma.AuditLogWhereInput[] {
  const parts: Prisma.AuditLogWhereInput[] = [];
  if (options.from) parts.push({ createdAt: { gte: options.from } });
  if (options.to) parts.push({ createdAt: { lt: options.to } });
  if (options.personId) {
    parts.push({
      OR: [{ onBehalfOfUserId: options.personId }, { onBehalfOfUserId: null, actorUserId: options.personId }],
    });
  }
  return parts;
}

// Z12 (D-Z12): a name pair — English + Arabic — shown through `displayName`.
type Name = PersonNameValues;

export type AuditEntry = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: Date;
  /**
   * Who did it. For an assistant's write (W7b, D-W18, D-W37) this is **the
   * teacher** (`onBehalfOfUserId`), never the assistant — the assistant's id
   * is not even looked up — and `viaAssistant` is true.
   */
  actorName: Name | null;
  /** BUG4 (D-BUG4-13): KayEdu's own decision about the branch — never which person there. */
  byKayEdu: boolean;
  /** ADD6 (D-ADD6-3): a parent of a teacher's private student, whom the branch is not told the name of. */
  byParent: boolean;
  viaAssistant: boolean;
  /** The person the row is about (the paying student; the paid teacher). */
  subjectName: Name | null;
  amount: number | null;
  /** The reason, from the record itself (D-20). */
  reason: string | null;
  sessionId: string | null;
  /** True when an OWNER approved/paid a settlement they created (D-12). */
  selfApproved: boolean;
  /** Numbers and statuses the row itself carries, for "before → after". */
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

function asObject(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** One page of this centre's audit trail, newest first, with each row's context. */
export async function loadAuditFeed(
  db: Db,
  centerId: string,
  filter: AuditCategory,
  page: { take: number; skip: number },
  options: AuditFeedOptions = {},
): Promise<{ entries: AuditEntry[]; total: number }> {
  // D-W11: centre staff read nothing about assessments, the trail included.
  // Y20 (D-Y20, the founder's choice), BUG4 (D-BUG4-13): nor anything that says
  // KayEdu came in. KayEdu reads those on its own pages.
  const where: Prisma.AuditLogWhereInput = {
    ...BRANCH_TRAIL_WHERE,
    centerId,
    entityType: { notIn: TEACHER_ONLY_ENTITIES },
    AND: [auditCategoryWhere(filter), ...feedOptionsWhere(options)],
  };
  const [rows, total] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: page.take, skip: page.skip }),
    db.auditLog.count({ where }),
  ]);
  if (rows.length === 0) return { entries: [], total };

  const parsed = rows.map((row) => ({ row, before: asObject(row.before), after: asObject(row.after) }));
  const paymentIds = new Set<string>();
  const settlementIds = new Set<string>();
  const changeIds = new Set<string>();
  const expenseIds = new Set<string>();
  // Y13 (D-Y13 item 8): workbook rows carry ids and amounts; the buyer, the
  // void reason and an adjustment's reason are read from the record.
  const workbookSaleIds = new Set<string>();
  const stockMovementIds = new Set<string>();
  const workbookTeacherIds = new Set<string>();
  // BUG1B: a corrected method's old and new name, and why, live on the correction.
  const correctionIds = new Set<string>();
  for (const { row, after } of parsed) {
    if (row.action === "payment.method.correct") {
      const correctionId = str(after?.correctionId);
      if (correctionId) correctionIds.add(correctionId);
    }
    if (row.entityType === "WorkbookSale") workbookSaleIds.add(row.entityId);
    if (row.entityType === "WorkbookStockMovement") stockMovementIds.add(row.entityId);
    if (row.action === "workbook.teacher.pay") {
      const teacherId = str(after?.teacherId);
      if (teacherId) workbookTeacherIds.add(teacherId);
    }
    if (row.entityType === "Payment") paymentIds.add(row.entityId);
    if (row.entityType === "Settlement") settlementIds.add(row.entityId);
    if (row.entityType === "Expense") expenseIds.add(row.entityId);
    const changeId = str(after?.changeId);
    if (changeId) changeIds.add(changeId);
  }

  const studentSelect = {
    firstName: true,
    lastName: true,
    firstNameAr: true,
    lastNameAr: true,
    user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
  } as const;
  const [payments, refunds, settlements, changes, expenses, workbookSales, stockMovements] = await Promise.all([
    paymentIds.size
      ? db.payment.findMany({
          where: { centerId, id: { in: [...paymentIds] } },
          select: {
            id: true,
            amount: true,
            sessionId: true,
            voidReason: true,
            discountReason: true,
            studentProfile: { select: studentSelect },
            fastName: FAST_NAME_SELECT,
          },
        })
      : [],
    paymentIds.size
      ? db.refund.findMany({ where: { centerId, paymentId: { in: [...paymentIds] } }, select: { paymentId: true, reason: true } })
      : [],
    settlementIds.size
      ? db.settlement.findMany({
          where: { centerId, id: { in: [...settlementIds] } },
          select: { id: true, teacherId: true, totalAmount: true, sessionId: true },
        })
      : [],
    changeIds.size
      ? db.sessionAttendanceChange.findMany({
          where: { centerId, id: { in: [...changeIds] } },
          select: { id: true, reason: true, sessionId: true, studentProfile: { select: studentSelect } },
        })
      : [],
    expenseIds.size
      ? db.expense.findMany({ where: { centerId, id: { in: [...expenseIds] } }, select: { id: true, amount: true, voidReason: true } })
      : [],
    workbookSaleIds.size
      ? db.workbookSale.findMany({
          where: { centerId, id: { in: [...workbookSaleIds] } },
          select: { id: true, amount: true, voidReason: true, studentProfile: { select: studentSelect } },
        })
      : [],
    stockMovementIds.size
      ? db.workbookStockMovement.findMany({
          where: { centerId, id: { in: [...stockMovementIds] } },
          select: { id: true, kind: true, note: true },
        })
      : [],
  ]);
  const corrections = await methodCorrectionViews(db, centerId, [...correctionIds]);
  const workbookSaleById = new Map(workbookSales.map((sale) => [sale.id, sale]));
  const stockMovementById = new Map(stockMovements.map((movement) => [movement.id, movement]));
  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const refundByPayment = new Map(refunds.map((r) => [r.paymentId, r]));
  const settlementById = new Map(settlements.map((s) => [s.id, s]));
  const changeById = new Map(changes.map((c) => [c.id, c]));
  const expenseById = new Map(expenses.map((e) => [e.id, e]));

  const people = await actorNames(db, centerId, [
    ...new Set([
      // On an assistant's row the teacher is named; the assistant is never resolved.
      ...rows.map((row) => row.onBehalfOfUserId ?? row.actorUserId).filter((id): id is string => Boolean(id)),
      ...settlements.map((s) => s.teacherId),
      ...workbookTeacherIds,
    ]),
  ]);
  const recordOf = (row: { entityType: string; entityId: string }, after: Record<string, unknown> | null) =>
    row.entityType === "StudentProfile" ? row.entityId : str(after?.studentProfileId);
  const parentDeeds = await byUnnamedParent(
    db,
    centerId,
    parsed.flatMap(({ row, after }) => {
      const studentProfileId = recordOf(row, after);
      return row.actorUserId && studentProfileId ? [{ id: row.id, actorUserId: row.actorUserId, studentProfileId, at: row.createdAt }] : [];
    }),
  );
  const student = (
    profile: (Parameters<typeof localPersonName>[0] & { user: Parameters<typeof localPersonName>[1] }) | null | undefined,
  ): Name | null => (profile ? localPersonName(profile, profile.user) : null);

  const entries = parsed.map(({ row, before, after }): AuditEntry => {
    const payment = row.entityType === "Payment" ? paymentById.get(row.entityId) : undefined;
    const settlement = row.entityType === "Settlement" ? settlementById.get(row.entityId) : undefined;
    const expense = row.entityType === "Expense" ? expenseById.get(row.entityId) : undefined;
    const change = changeById.get(str(after?.changeId) ?? "");
    const workbookSale = row.entityType === "WorkbookSale" ? workbookSaleById.get(row.entityId) : undefined;
    const stockMovement = row.entityType === "WorkbookStockMovement" ? stockMovementById.get(row.entityId) : undefined;
    const workbookTeacherId = row.action === "workbook.teacher.pay" ? str(after?.teacherId) : null;
    const correction = row.action === "payment.method.correct" ? corrections.get(str(after?.correctionId) ?? "") : undefined;
    let reason: string | null = null;
    if (row.action === "payment.void") reason = payment?.voidReason ?? change?.reason ?? null;
    else if (row.action === "payment.refund") reason = refundByPayment.get(row.entityId)?.reason ?? null;
    else if (row.action === "attendance.correct") reason = change?.reason ?? null;
    else if (row.action === "expense.void") reason = expense?.voidReason ?? null;
    // Y11 — a discount's reason lives on the payment (D-20).
    else if (row.action === "payment.discount") reason = payment?.discountReason ?? null;
    // Y13 — a sale's void reason, and a stock adjustment's reason, live on their records.
    else if (row.action === "workbook.sale.void") reason = workbookSale?.voidReason ?? null;
    else if (stockMovement?.kind === "ADJUSTMENT") reason = stockMovement.note;
    else if (correction) reason = correction.reason;
    const amountFrom = (value: unknown) => (typeof value === "number" ? value : null);
    const shown = row.onBehalfOfUserId ?? row.actorUserId;
    // An actor the branch may not be told the name of is KayEdu's (`actorNames`).
    const byKayEdu = isKayEduAction(row.action) || (shown !== null && !people.has(shown));
    const byParent = !byKayEdu && parentDeeds.has(row.id);
    return {
      id: row.id,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      createdAt: row.createdAt,
      actorName: shown && !byKayEdu && !byParent ? (people.get(shown) ?? null) : null,
      byKayEdu,
      byParent,
      viaAssistant: row.onBehalfOfUserId !== null,
      subjectName: settlement
        ? people.get(settlement.teacherId) ?? null
        : workbookTeacherId
          ? people.get(workbookTeacherId) ?? null
          : payment
            ? whoName(payment)
            : student(change?.studentProfile ?? workbookSale?.studentProfile),
      amount:
        payment?.amount ??
        expense?.amount ??
        amountFrom(after?.totalAmount) ??
        settlement?.totalAmount ??
        workbookSale?.amount ??
        (row.action === "workbook.teacher.pay" || row.action === "payment.method.correct" ? amountFrom(after?.amount) : null) ??
        amountFrom(before?.amount),
      reason,
      sessionId: payment?.sessionId ?? change?.sessionId ?? settlement?.sessionId ?? str(after?.sessionId),
      selfApproved: after?.selfApproved === true,
      before,
      after,
    };
  });
  return { entries, total };
}

const AUDIT_PICKER_ROLES: readonly Role[] = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"];

/**
 * The person filter's choices (Z10): this branch's **staff** — its live OWNER,
 * MANAGER, RECEPTIONIST and ACCOUNTANT memberships — by their local name,
 * centre-scoped. AA1 (D-AA1): no teachers, and nobody who has left; only the
 * picker is narrower — the unfiltered trail still lists what they did.
 */
export async function auditPeopleOptions(db: Db, centerId: string): Promise<{ id: string; name: Name }[]> {
  const rows = await db.membership.findMany({
    where: { centerId, role: { in: [...AUDIT_PICKER_ROLES] }, active: true, removedAt: null },
    select: { userId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } },
  });
  const byUser = new Map<string, Name>();
  for (const row of rows) {
    if (byUser.has(row.userId)) continue;
    byUser.set(row.userId, localPersonName(row, row.user));
  }
  return [...byUser.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => englishName(a.name).localeCompare(englishName(b.name)));
}

export type UnpaidCheckIn = {
  attendeeId: string;
  sessionId: string;
  sessionDate: Date;
  studentName: Name;
  status: Extract<AttendanceStatus, "PRESENT" | "LATE">;
  recordedByName: Name | null;
  recordedAt: Date;
};

/**
 * PRESENT/LATE attendees with no payment standing (SEC-07: "a present-but-
 * unpaid student is flagged nowhere"; ADD8: a fast name too), newest session first, never older
 * than `floor` (the visibility window — `null` only for a platform admin).
 */
export async function loadUnpaidCheckIns(
  db: Db,
  centerId: string,
  floor: Date | null,
  page: { take: number; skip: number },
): Promise<{ rows: UnpaidCheckIn[]; total: number }> {
  const where: Prisma.SessionAttendeeWhereInput = {
    centerId,
    attendanceStatus: { in: ["PRESENT", "LATE"] },
    // T5 — "standing" = neither voided nor refunded: a refund resets the
    // student on a live session, so one re-checked-in and not yet re-paid is unpaid.
    payments: { none: { voided: false, refunded: false } },
    ...(floor ? { session: { date: { gte: floor } } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.sessionAttendee.findMany({
      where,
      orderBy: [{ session: { date: "desc" } }, { recordedAt: "desc" }],
      take: page.take,
      skip: page.skip,
      select: {
        id: true,
        sessionId: true,
        attendanceStatus: true,
        recordedBy: true,
        recordedAt: true,
        session: { select: { date: true } },
        studentProfile: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } } } },
        fastName: FAST_NAME_SELECT,
      },
    }),
    db.sessionAttendee.count({ where }),
  ]);
  const recorders = await actorNames(db, centerId, [...new Set(rows.map((row) => row.recordedBy))]);
  return {
    total,
    rows: rows.map((row) => ({
      attendeeId: row.id,
      sessionId: row.sessionId,
      sessionDate: row.session.date,
      studentName: whoName(row),
      status: row.attendanceStatus === "LATE" ? "LATE" : "PRESENT",
      recordedByName: recorders.get(row.recordedBy) ?? null,
      recordedAt: row.recordedAt,
    })),
  };
}
