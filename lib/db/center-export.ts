import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:export` runs this module outside
// the Next.js runtime (the lib/db/analytics.ts reasoning).
import { CATALOG_OVERRIDE_SELECT, catalogLabelWithSelection } from "../catalog.ts";
import { expenseCategoryLabel } from "../expense-category.ts";
import { MethodMoneyBook } from "../method-money.ts";
import { piastresToInputValue } from "../money.ts";
import { PERSON_NAME_SELECT, displayName, localDisplayName, localPersonName, type PersonNameFields } from "../person-name.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { dateKey, dayMarker, zonedClock } from "../scheduling.ts";
import { sessionDisplayName, sessionKind, sessionLabelSelect } from "../session-label.ts";
import type { XlsxCell, XlsxSheet } from "../xlsx-stream.ts";
import { rangeInstants, type DateRange } from "./analytics.ts";
import { writeAuditRow } from "./audit-row.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { workbookFigures } from "./workbooks.ts";

/**
 * **An owner's copy of one branch's data (GO4, OD-4, D-GO4-1…6)** — one Excel
 * file: students with their parents' contacts, teachers, classes, sessions,
 * attendance, notebook homework, contacts with students and parents, payments,
 * expenses, workbooks, their sales and what their teachers were paid, settlements, the corrected payment methods, the money by payment
 * method, and a page of totals. The rules, here and nowhere else:
 *
 * 1. **This branch's own records only (rule 1).** Every read names `centerId`.
 *    A person is the branch's record of them (`StudentProfile`, `Membership`):
 *    its names, its phones, its email — never the account's. Nothing in the file
 *    says whether a person has an account, or is known anywhere else. A person
 *    who recorded something and is not on this branch's staff is not named.
 * 2. **Never in the file:** exam questions, answers and marks, ratings, photos,
 *    signatures, parent, invitation or workspace codes, access-card codes, the
 *    audit trail, and who a parent's account is.
 * 3. **Money is what was frozen (rule 2).** Every amount is a stored snapshot.
 *    The totals add up the very rows of the file, by Analytics' own rules —
 *    a payment and its refund on the session's day, an expense on its day, a
 *    workbook sale on the day it was sold — so they equal Analytics for the same
 *    period, all of it included (`check:export`). The same holds for the money by
 *    payment method (BUG1): `MethodMoneyBook`, on `moneyByMethod`'s own days.
 *    A method is the one the row has now; what it was before, who corrected it
 *    and why is a sheet of its own (BUG1B).
 * 4. **The data window does not apply (OD-4)**: the owner's copy is the whole
 *    history, or the period they choose. That is why this module reads the
 *    tables itself and not through `scoped(ctx)`.
 * 5. **In pieces.** Rows are read `EXPORT_PAGE` at a time, by key and not by
 *    offset, and only when the last page has left (`lib/xlsx-stream.ts`).
 *
 * Who may ask, the password, the limits and the audit row are the route's
 * (`app/api/center-export/route.ts`).
 */

type Db = PrismaClient;

export const EXPORT_PAGE = 500;

/** `DataExportFile.<key>` in the page's language. */
export type ExportText = (key: string) => string;

export type ExportInput = {
  centerId: string;
  locale: "ar" | "en";
  timeZone: string;
  /** Inclusive days, as Analytics takes them; null = no edge. */
  range: DateRange;
  text: ExportText;
  pageSize?: number;
};

// ── Cells ───────────────────────────────────────────────────────────────────

const text = (value: string | null | undefined): XlsxCell => (value ? { kind: "text", value } : null);
const number = (value: number): XlsxCell => ({ kind: "number", value });
const money = (piastres: number): XlsxCell => ({ kind: "money", piastres });
const day = (value: Date | null | undefined): XlsxCell => (value ? { kind: "day", value } : null);

/** An instant, as the branch's clock showed it. */
function moment(value: Date | null | undefined, timeZone: string): XlsxCell {
  if (!value) return null;
  const { dayKey, minutes } = zonedClock(value, timeZone);
  return { kind: "moment", value: new Date(dayMarker(dayKey).getTime() + minutes * 60_000) };
}

// ── Paging ──────────────────────────────────────────────────────────────────

/** The rows after `last` in (`field`, `id`) order. By key, so a row deleted meanwhile cannot end the list early. */
function after<T extends { id: string }>(field: keyof T & string, last: T | null): object {
  if (!last) return {};
  return { OR: [{ [field]: { gt: last[field] } }, { [field]: last[field], id: { gt: last.id } }] };
}

async function* paged<T extends { id: string }>(
  size: number,
  load: (last: T | null) => Promise<T[]>,
  toCells: (row: T) => XlsxCell[] | Promise<XlsxCell[]>,
): AsyncGenerator<XlsxCell[][]> {
  let last: T | null = null;
  for (;;) {
    const rows: T[] = await load(last);
    if (rows.length === 0) return;
    yield await Promise.all(rows.map(toCells));
    if (rows.length < size) return;
    last = rows[rows.length - 1];
  }
}

/** A day marker inside an inclusive period (either edge may be open). */
function inPeriod(range: DateRange, value: Date | null): boolean {
  return value !== null && (!range.from || value >= range.from) && (!range.to || value <= range.to);
}

function dayFilter(range: DateRange): Prisma.DateTimeFilter | undefined {
  if (!range.from && !range.to) return undefined;
  return { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) };
}

// ── Totals ──────────────────────────────────────────────────────────────────

/** Integer piastres (and counts), added up as the rows are written. */
export type ExportTotals = {
  payments: number;
  collected: number;
  branchShare: number;
  teacherShare: number;
  refunded: number;
  voided: number;
  discounts: number;
  expenses: number;
  workbookSales: number;
  workbookBranchShare: number;
  workbookTeacherShare: number;
  settlementsPaid: number;
  workbookTeacherPaid: number;
};

const TOTAL_KEYS = [
  "collected",
  "branchShare",
  "teacherShare",
  "refunded",
  "voided",
  "discounts",
  "expenses",
  "workbookSales",
  "workbookBranchShare",
  "workbookTeacherShare",
  "settlementsPaid",
  "workbookTeacherPaid",
] as const satisfies readonly (keyof ExportTotals)[];

function emptyTotals(): ExportTotals {
  return { payments: 0, ...Object.fromEntries(TOTAL_KEYS.map((key) => [key, 0])) } as ExportTotals;
}

function add(totals: ExportTotals, key: keyof ExportTotals, amount: number): void {
  const next = totals[key] + amount;
  if (!Number.isSafeInteger(next)) throw new RangeError(`Export total ${key} is beyond exact integers.`);
  totals[key] = next;
}

// ── The sheets ──────────────────────────────────────────────────────────────

const personSelect = PERSON_NAME_SELECT;

/** The file's sheets, in order. `totals` is complete once the last one is written. */
export async function centerExport(db: Db, input: ExportInput): Promise<{ sheets: AsyncIterable<XlsxSheet>; totals: ExportTotals }> {
  const { centerId, locale, timeZone, range } = input;
  const t = input.text;
  const take = input.pageSize ?? EXPORT_PAGE;
  const branch = await db.center.findFirst({ where: { id: centerId, ...BRANCH_ONLY }, select: { id: true } });
  if (!branch) throw new Error("Only a branch can be exported.");

  // Small lists, held whole: who works here, and what the branch calls its classes.
  const [members, classes] = await Promise.all([
    db.membership.findMany({
      where: { centerId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        userId: true,
        role: true,
        ...personSelect,
        phone: true,
        altPhone: true,
        email: true,
        active: true,
        removedAt: true,
        isTrustedTeacher: true,
        defaultSubject: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
        createdAt: true,
        user: { select: personSelect },
      },
    }),
    db.classGroup.findMany({
      where: { centerId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        teacherId: true,
        subject: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
        grade: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
        educationSystem: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
        price: true,
        centerShareType: true,
        centerShareValue: true,
        startDate: true,
        endDate: true,
        active: true,
        schedules: { where: { centerId }, orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }], select: { dayOfWeek: true, startTime: true, endTime: true } },
      },
    }),
  ]);
  const staffNames = new Map(members.map((member) => [member.userId, displayName(localPersonName(member, member.user), locale)]));
  /** Someone on this branch's staff, by the branch's name for them; anyone else is not named (rule 1 above). */
  const staff = (userId: string | null | undefined): XlsxCell => (userId ? text(staffNames.get(userId) ?? t("values.notStaff")) : null);
  const yesNo = (value: boolean): XlsxCell => text(t(value ? "values.yes" : "values.no"));
  const label = (key: string): XlsxCell => text(t(`values.${key}`));
  const when = (value: Date | null | undefined) => moment(value, timeZone);
  const cut = (type: "FIXED" | "PERCENTAGE", value: number): XlsxCell[] =>
    type === "FIXED" ? [label("cutFixed"), money(value)] : [label("cutPercent"), number(value)];

  const studentSelect = { studentCode: true, ...personSelect, user: { select: personSelect } } as const;
  const student = (profile: (PersonNameFields & { studentCode: string; user: PersonNameFields }) | null): XlsxCell[] =>
    profile ? [text(profile.studentCode), text(displayName(localPersonName(profile, profile.user), locale))] : [null, null];
  /** ADD8 (D-ADD8-9): a fast name has no code; that column says what the row is. */
  const who = (row: { studentProfile: Parameters<typeof student>[0]; fastName: { name: string } | null }): XlsxCell[] =>
    row.fastName ? [text(t("values.fastAttendance")), text(row.fastName.name)] : student(row.studentProfile);
  const sessionSelect = { id: true, date: true, startTime: true, teacherId: true, ...sessionLabelSelect(centerId) } as const;

  const totals = emptyTotals();
  const byMethod = new MethodMoneyBook();
  /** The method frozen on a row where money went out; a row older than BUG1 says so. */
  const paidWith = (name: string | null): XlsxCell => text(name ?? t("values.notRecorded"));
  /** One method by name; a split with each part's amount. */
  const paidWithAll = (parts: readonly { methodLabelSnapshot: string; amount: number }[]): XlsxCell =>
    parts.length > 1
      ? text(parts.map((part) => `${part.methodLabelSnapshot} ${piastresToInputValue(part.amount)}`).join(" + "))
      : paidWith(parts[0]?.methodLabelSnapshot ?? null);
  const sessionDays = dayFilter(range);
  const instants = rangeInstants(range, timeZone);
  const soldAt = instants.gte || instants.lt ? instants : undefined;
  /** A session's settlement on its session's day; an old one for a period, when the two periods meet. */
  const settledIn: Prisma.SettlementWhereInput = sessionDays
    ? {
        OR: [
          { session: { date: sessionDays } },
          {
            sessionId: null,
            ...(range.to ? { periodFrom: { lte: range.to } } : {}),
            ...(range.from ? { periodTo: { gte: range.from } } : {}),
          },
        ],
      }
    : {};

  /** ADD5: which of these rows were let in anyway. One question for each page of rows. */
  type AttendeeRow = Prisma.SessionAttendeeGetPayload<{ select: typeof attendeeRow }> & { letIn: boolean };
  const withLetIn = async (rows: Omit<AttendeeRow, "letIn">[]): Promise<AttendeeRow[]> => {
    const answers = rows.length === 0 ? [] : await db.sessionEntryDecision.findMany({
      where: { centerId, outcome: "ALLOWED", sessionId: { in: [...new Set(rows.map((row) => row.session.id))] } },
      select: { sessionId: true, studentProfileId: true },
    });
    const letIn = new Set(answers.map((answer) => `${answer.sessionId}:${answer.studentProfileId}`));
    return rows.map((row) => ({ ...row, letIn: row.attendanceStatus !== "ABSENT" && letIn.has(`${row.session.id}:${row.studentProfileId}`) }));
  };

  const sheet = (key: string, columns: readonly string[], pages: AsyncIterable<XlsxCell[][]>): XlsxSheet => ({
    name: t(`sheets.${key}`),
    headers: columns.map((column) => t(`columns.${column}`)),
    pages,
  });
  const teacherNames = new Map(members.filter((member) => member.role === "TEACHER").map((member) => [member.userId, localDisplayName(member, member.user, locale)]));
  const names = (person: PersonNameFields, account: PersonNameFields): XlsxCell[] => {
    const own = localPersonName(person, account);
    return [text(own.firstName), text(own.lastName), text(own.firstNameAr), text(own.lastNameAr)];
  };

  async function* sheets(): AsyncGenerator<XlsxSheet> {
    // Students, with their parents' contacts as this branch holds them.
    yield sheet(
      "students",
      [
        "studentCode", "firstName", "lastName", "firstNameAr", "lastNameAr", "phone", "altPhone", "email", "grade", "educationSystem",
        "parentFirstName", "parentLastName", "parentFirstNameAr", "parentLastNameAr", "parentPhone", "parentAltPhone", "active", "addedOn",
        // ADD6 (D-ADD6-4): why a row has no contact — whose private student it is.
        "privateStudentOf",
      ],
      paged(
        take,
        (last: Prisma.StudentProfileGetPayload<{ select: typeof studentRow }> | null) =>
          db.studentProfile.findMany({ where: { centerId, ...after("studentCode", last) }, orderBy: [{ studentCode: "asc" }, { id: "asc" }], take, select: studentRow }),
        (row) => [
          text(row.studentCode),
          ...names(row, row.user),
          text(row.phone),
          text(row.altPhone),
          text(row.email),
          text(catalogLabelWithSelection(locale, row.grade)),
          text(catalogLabelWithSelection(locale, row.educationSystem)),
          text(row.parentFirstName),
          text(row.parentLastName),
          text(row.parentFirstNameAr),
          text(row.parentLastNameAr),
          text(row.parentPhone),
          text(row.parentAltPhone),
          yesNo(row.active),
          when(row.createdAt),
          row.privateAt ? text(row.privateTeachers.map((teacher) => teacherNames.get(teacher.teacherUserId)).filter(Boolean).join(" · ") || t("values.privateStudent")) : text(null),
        ],
      ),
    );

    yield sheet(
      "teachers",
      ["firstName", "lastName", "firstNameAr", "lastNameAr", "phone", "altPhone", "email", "defaultSubject", "trusted", "active", "addedOn"],
      (async function* () {
        yield members
          .filter((member) => member.role === "TEACHER")
          .map((member) => [
            ...names(member, member.user),
            text(member.phone),
            text(member.altPhone),
            text(member.email),
            text(catalogLabelWithSelection(locale, member.defaultSubject)),
            yesNo(member.isTrustedTeacher),
            yesNo(member.active && !member.removedAt),
            when(member.createdAt),
          ]);
      })(),
    );

    yield sheet(
      "classes",
      ["subject", "grade", "educationSystem", "teacher", "weekly", "startDate", "endDate", "price", "cutType", "cutValue", "active", "classRef"],
      (async function* () {
        yield classes.map((row) => [
          text(catalogLabelWithSelection(locale, row.subject)),
          text(catalogLabelWithSelection(locale, row.grade)),
          text(catalogLabelWithSelection(locale, row.educationSystem)),
          staff(row.teacherId),
          text(row.schedules.map((slot) => `${t(`days.${slot.dayOfWeek}`)} ${slot.startTime}–${slot.endTime}`).join(locale === "ar" ? "، " : ", ")),
          day(row.startDate),
          day(row.endDate),
          money(row.price),
          ...cut(row.centerShareType, row.centerShareValue),
          yesNo(row.active),
          text(row.id),
        ]);
      })(),
    );

    yield sheet(
      "sessions",
      ["date", "startTime", "endTime", "session", "kind", "teacher", "status", "closedAt", "price", "cutType", "cutValue", "sessionRef", "classRef"],
      paged(
        take,
        (last: Prisma.SessionGetPayload<{ select: typeof sessionRow }> | null) =>
          db.session.findMany({
            where: { centerId, ...(sessionDays ? { date: sessionDays } : {}), ...after("date", last) },
            orderBy: [{ date: "asc" }, { id: "asc" }],
            take,
            select: sessionRow,
          }),
        (row) => [
          day(row.date),
          text(row.startTime),
          text(row.endTime),
          text(sessionDisplayName(locale, row)),
          label(`kind.${sessionKind(row)}`),
          staff(row.teacherId),
          label(row.rescheduledToId ? "sessionStatus.MOVED" : `sessionStatus.${row.status}`),
          when(row.closedAt),
          money(row.priceSnapshot),
          // The session's own cut (a one-time session, a revision or an exam with one, BUG7); blank = its class's.
          ...(row.centerShareType !== null && row.centerShareValue !== null ? cut(row.centerShareType, row.centerShareValue) : [null, null]),
          text(row.id),
          text(row.classGroupId),
        ],
      ),
    );

    yield sheet(
      "attendance",
      ["date", "startTime", "session", "studentCode", "student", "attendance", "atTheDoor", "dropIn", "recordedAt", "recordedBy", "removedReason", "sessionRef"],
      paged(
        take,
        async (last: AttendeeRow | null) =>
          withLetIn(await db.sessionAttendee.findMany({
            where: { centerId, ...(sessionDays ? { session: { date: sessionDays } } : {}), ...after("recordedAt", last) },
            orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
            take,
            select: attendeeRow,
          })),
        (row) => [
          day(row.session.date),
          text(row.session.startTime),
          text(sessionDisplayName(locale, row.session)),
          ...who(row),
          // ADD8: a name taken off its session never came; it is not an absence.
          label(row.fastName?.removedAt ? "removed" : `attendance.${row.attendanceStatus}`),
          // ADD5: what the branch answered at the door about something required and not done; blank for everybody else.
          row.notLetIn ? label(`door.notLetIn.${row.notLetIn}`) : row.letIn ? label("door.letIn") : null,
          yesNo(row.isDropIn),
          when(row.recordedAt),
          staff(row.recordedBy),
          text(row.fastName?.removeReason),
          text(row.session.id),
        ],
      ),
    );

    // ADD1: the homework given in a class session, one row for each student ticked — and one for
    // homework nobody was ticked on, which says "Not checked".
    yield sheet(
      "homework",
      ["date", "startTime", "session", "homework", "studentCode", "student", "tick", "checkedAt", "checkedBy", "sessionRef"],
      (async function* () {
        // A class of ticks hangs on each, so fewer at a time.
        const size = Math.min(take, 25);
        let last: Prisma.NotebookHomeworkGetPayload<{ select: typeof notebookRow }> | null = null;
        for (;;) {
          const rows: Prisma.NotebookHomeworkGetPayload<{ select: typeof notebookRow }>[] = await db.notebookHomework.findMany({
            where: { centerId, ...(sessionDays ? { session: { date: sessionDays } } : {}), ...after("createdAt", last) },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: size,
            select: notebookRow,
          });
          if (rows.length === 0) return;
          yield rows.flatMap((row) => {
            const given = [day(row.session.date), text(row.session.startTime), text(sessionDisplayName(locale, row.session)), text(row.text)];
            const line = (mark: (typeof row.marks)[number] | null): XlsxCell[] => [
              ...given,
              ...student(mark?.studentProfile ?? null),
              label(`homework.${mark?.status ?? "none"}`),
              when(mark?.markedAt),
              mark ? staff(mark.markedBy) : null,
              text(row.session.id),
            ];
            return row.marks.length > 0 ? row.marks.map(line) : [line(null)];
          });
          if (rows.length < size) return;
          last = rows[rows.length - 1];
        }
      })(),
    );

    // ADD3: when the branch called or wrote to a student or a parent, what came of it, and its own note.
    yield sheet(
      "contacts",
      ["contactedAt", "studentCode", "student", "contactResult", "note", "contactedBy"],
      paged(
        take,
        (last: Prisma.StudentContactGetPayload<{ select: typeof contactRow }> | null) =>
          db.studentContact.findMany({
            where: { centerId, ...(soldAt ? { AND: [{ contactedAt: soldAt }] } : {}), ...after("contactedAt", last) },
            orderBy: [{ contactedAt: "asc" }, { id: "asc" }],
            take,
            select: contactRow,
          }),
        (row) => [when(row.contactedAt), ...student(row.studentProfile), label(`contactResult.${row.result}`), text(row.note), staff(row.contactedBy)],
      ),
    );

    yield sheet(
      "payments",
      [
        "date", "session", "teacher", "studentCode", "student", "state", "price", "discount", "collected", "branchShare", "teacherShare", "method",
        "refunded", "refundBranchShare", "refundTeacherShare", "refundedAt", "refundMethod", "refundReason", "voidedAt", "voidReason", "discountReason",
        "receipt", "recordedAt", "recordedBy", "paymentRef", "sessionRef",
      ],
      paged(
        take,
        (last: Prisma.PaymentGetPayload<{ select: typeof paymentRow }> | null) =>
          db.payment.findMany({
            where: { centerId, ...(sessionDays ? { session: { date: sessionDays } } : {}), ...after("recordedAt", last) },
            orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
            take,
            select: paymentRow,
          }),
        (row) => {
          // The rules of `revenueTotals` and `discountTotals` (lib/db/analytics.ts), row by row.
          if (row.voided) add(totals, "voided", row.amount);
          else {
            add(totals, "payments", 1);
            add(totals, "collected", row.amount - (row.refund?.amount ?? 0));
            add(totals, "branchShare", row.centerShareSnapshot - (row.refund?.centerShareReversed ?? 0));
            add(totals, "teacherShare", row.teacherShareSnapshot - (row.refund?.teacherShareReversed ?? 0));
            add(totals, "refunded", row.refund?.amount ?? 0);
            if (!row.refunded) add(totals, "discounts", row.discountSnapshot);
            byMethod.add({ flow: "sessions", label: row.methodLabelSnapshot, amount: row.amount });
            if (row.refund) byMethod.add({ flow: "refunds", label: row.refund.methodLabelSnapshot, amount: row.refund.amount });
          }
          return [
            day(row.session.date),
            text(sessionDisplayName(locale, row.session)),
            staff(row.teacherId),
            ...who(row),
            label(row.voided ? "money.voided" : row.refunded ? "money.refunded" : "money.counted"),
            money(row.priceSnapshot),
            money(row.discountSnapshot),
            money(row.amount),
            money(row.centerShareSnapshot),
            money(row.teacherShareSnapshot),
            text(row.methodLabelSnapshot),
            row.refund ? money(row.refund.amount) : null,
            row.refund ? money(row.refund.centerShareReversed) : null,
            row.refund ? money(row.refund.teacherShareReversed) : null,
            when(row.refund?.refundedAt),
            row.refund ? paidWith(row.refund.methodLabelSnapshot) : null,
            text(row.refund?.reason),
            when(row.voidedAt),
            text(row.voidReason === "cutChanged" ? t("values.cutChanged") : row.voidReason),
            text(row.discountReason),
            text(row.receiptRef),
            when(row.recordedAt),
            staff(row.recordedBy),
            text(row.id),
            text(row.session.id),
          ];
        },
      ),
    );

    yield sheet(
      "expenses",
      ["date", "category", "amount", "paidWith", "state", "note", "voidedAt", "voidReason", "recordedAt", "recordedBy"],
      paged(
        take,
        (last: Prisma.ExpenseGetPayload<{ select: typeof expenseRow }> | null) =>
          db.expense.findMany({
            where: { centerId, ...(sessionDays ? { AND: [{ date: sessionDays }] } : {}), ...after("date", last) },
            orderBy: [{ date: "asc" }, { id: "asc" }],
            take,
            select: expenseRow,
          }),
        (row) => {
          if (!row.voided) {
            add(totals, "expenses", row.amount);
            byMethod.add({ flow: "expenses", label: row.methodLabelSnapshot, amount: row.amount });
          }
          return [
            day(row.date),
            text(row.category ? expenseCategoryLabel(row.category, locale) : null),
            money(row.amount),
            paidWith(row.methodLabelSnapshot),
            label(row.voided ? "money.voided" : "money.counted"),
            text(row.note),
            when(row.voidedAt),
            text(row.voidReason),
            when(row.createdAt),
            staff(row.recordedBy),
          ];
        },
      ),
    );

    // Workbooks and access cards: what is on the shelf now, over the whole history.
    yield sheet(
      "workbooks",
      [
        "title", "product", "teacher", "price", "cutType", "cutValue", "received", "returned", "adjusted", "sold", "onHand",
        "salesTotal", "branchShare", "teacherShare", "paidToTeacher", "owedToTeacher", "active", "workbookRef",
      ],
      (async function* () {
        let last: Prisma.WorkbookGetPayload<{ select: typeof workbookRow }> | null = null;
        for (;;) {
          const rows: Prisma.WorkbookGetPayload<{ select: typeof workbookRow }>[] = await db.workbook.findMany({
            where: { centerId, ...after("createdAt", last) },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take,
            select: workbookRow,
          });
          if (rows.length === 0) return;
          const figures = await workbookFigures(db, centerId, rows.map((row) => row.id));
          yield rows.map((row) => {
            const own = figures.get(row.id)!;
            return [
              text(row.title),
              label(`product.${row.kind}`),
              staff(row.teacherId),
              money(row.price),
              ...cut(row.centerShareType, row.centerShareValue),
              number(own.received),
              number(own.returned),
              number(own.adjusted),
              number(own.sold),
              number(own.onHand),
              money(own.salesTotal),
              money(own.branchShare),
              money(own.teacherShare),
              money(own.paid),
              money(own.position),
              yesNo(row.active && !row.deletedAt),
              text(row.id),
            ];
          });
          if (rows.length < take) return;
          last = rows[rows.length - 1];
        }
      })(),
    );

    yield sheet(
      "workbookSales",
      [
        "soldAt", "title", "product", "teacher", "studentCode", "buyer", "quantity", "unitPrice", "collected", "branchShare", "teacherShare",
        "method", "state", "voidedAt", "voidReason", "recordedBy", "workbookRef",
      ],
      paged(
        take,
        (last: Prisma.WorkbookSaleGetPayload<{ select: typeof saleRow }> | null) =>
          db.workbookSale.findMany({
            where: { centerId, ...(soldAt ? { AND: [{ soldAt }] } : {}), ...after("soldAt", last) },
            orderBy: [{ soldAt: "asc" }, { id: "asc" }],
            take,
            select: saleRow,
          }),
        (row) => {
          if (!row.voided) {
            add(totals, "workbookSales", row.amount);
            add(totals, "workbookBranchShare", row.centerShareSnapshot);
            add(totals, "workbookTeacherShare", row.teacherShareSnapshot);
            byMethod.add({ flow: "workbooks", label: row.methodLabelSnapshot, amount: row.amount });
          }
          const [code, name] = student(row.studentProfile);
          return [
            when(row.soldAt),
            text(row.workbook.title),
            label(`product.${row.workbook.kind}`),
            staff(row.teacherId),
            code,
            name ?? text(row.buyerName),
            number(row.quantity),
            money(row.unitPriceSnapshot),
            money(row.amount),
            money(row.centerShareSnapshot),
            money(row.teacherShareSnapshot),
            text(row.methodLabelSnapshot),
            label(row.voided ? "money.voided" : "money.counted"),
            when(row.voidedAt),
            text(row.voidReason),
            staff(row.recordedBy),
            text(row.workbook.id),
          ];
        },
      ),
    );

    // What the teachers were paid for their workbooks: advances, and payouts for what sold.
    yield sheet(
      "workbookPayments",
      ["paidAt", "title", "product", "teacher", "paymentKind", "amount", "paidWith", "note", "paidBy", "workbookRef"],
      paged(
        take,
        (last: Prisma.WorkbookTeacherPaymentGetPayload<{ select: typeof workbookPaymentRow }> | null) =>
          db.workbookTeacherPayment.findMany({
            where: { centerId, ...(soldAt ? { AND: [{ paidAt: soldAt }] } : {}), ...after("paidAt", last) },
            orderBy: [{ paidAt: "asc" }, { id: "asc" }],
            take,
            select: workbookPaymentRow,
          }),
        (row) => {
          add(totals, "workbookTeacherPaid", row.amount);
          byMethod.add({ flow: "teachers", label: row.methodLabelSnapshot, amount: row.amount });
          return [
            when(row.paidAt),
            text(row.workbook.title),
            label(`product.${row.workbook.kind}`),
            staff(row.teacherId),
            label(`workbookPay.${row.kind}`),
            money(row.amount),
            paidWith(row.methodLabelSnapshot),
            text(row.note),
            staff(row.paidBy),
            text(row.workbook.id),
          ];
        },
      ),
    );

    yield sheet(
      "settlements",
      ["createdAt", "teacher", "date", "session", "periodFrom", "periodTo", "amount", "paidWith", "status", "paidAt", "paidBy", "settlementRef", "sessionRef"],
      paged(
        take,
        (last: Prisma.SettlementGetPayload<{ select: typeof settlementRow }> | null) =>
          db.settlement.findMany({
            where: {
              centerId,
              AND: [settledIn],
              ...after("createdAt", last),
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take,
            select: settlementRow,
          }),
        (row) => {
          const paid = row.status === "PAID" && row.totalAmount > 0;
          if (row.status === "PAID") add(totals, "settlementsPaid", row.totalAmount);
          // Money by method counts an old period's settlement once, on its last day, as Analytics does.
          if (paid && (row.session || inPeriod(range, row.periodTo))) {
            const parts = row.parts.length > 0 ? row.parts : [{ methodLabelSnapshot: null, amount: row.totalAmount }];
            for (const part of parts) byMethod.add({ flow: "teachers", label: part.methodLabelSnapshot, amount: part.amount });
          }
          return [
            when(row.createdAt),
            staff(row.teacherId),
            day(row.session?.date),
            text(row.session ? sessionDisplayName(locale, row.session) : null),
            day(row.periodFrom),
            day(row.periodTo),
            money(row.totalAmount),
            paid ? paidWithAll(row.parts) : null,
            label(`settlement.${row.status}`),
            when(row.paidAt),
            staff(row.paidBy),
            text(row.id),
            text(row.session?.id),
          ];
        },
      ),
    );

    // BUG1B — every corrected method of a row above: what it said, what it says, who, when and why.
    yield sheet(
      "methodCorrections",
      ["correctedAt", "correctedBy", "moneyKind", "about", "date", "session", "amount", "methodBefore", "methodAfter", "correctionReason", "rowRef"],
      paged(
        take,
        (last: Prisma.MethodCorrectionGetPayload<{ select: typeof correctionRow }> | null) =>
          db.methodCorrection.findMany({
            where: {
              centerId,
              ...(sessionDays
                ? {
                    AND: [
                      {
                        OR: [
                          { payment: { session: { date: sessionDays } } },
                          { refund: { payment: { session: { date: sessionDays } } } },
                          { expense: { date: sessionDays } },
                          { workbookSale: { soldAt } },
                          { workbookTeacherPayment: { paidAt: soldAt } },
                          { settlement: settledIn },
                        ],
                      },
                    ],
                  }
                : {}),
              ...after("correctedAt", last),
            },
            orderBy: [{ correctedAt: "asc" }, { id: "asc" }],
            take,
            select: correctionRow,
          }),
        ({ payment, workbookSale, settlement, refund, expense, workbookTeacherPayment, ...row }) => {
          const paid = payment ?? refund?.payment;
          const session = paid?.session ?? settlement?.session;
          const [kind, id] = payment
            ? ["payment", payment.id]
            : workbookSale
              ? ["workbookSale", workbookSale.id]
              : settlement
                ? ["settlement", settlement.id]
                : refund
                  ? ["refund", refund.payment.id]
                  : expense
                    ? ["expense", expense.id]
                    : ["workbookTeacherPayment", workbookTeacherPayment!.id];
          const before = row.parts.filter((part) => part.side === "OLD");
          const now = row.parts.filter((part) => part.side === "NEW");
          return [
            when(row.correctedAt),
            staff(row.correctedBy),
            label(`moneyKind.${kind}`),
            paid
              ? who(paid)[1]
              : settlement
                ? staff(settlement.teacherId)
                : expense
                  ? text(expense.category ? expenseCategoryLabel(expense.category, locale) : null)
                  : text((workbookSale ?? workbookTeacherPayment)!.workbook.title),
            day(session?.date ?? settlement?.periodTo ?? expense?.date) ?? when(workbookSale?.soldAt ?? workbookTeacherPayment?.paidAt),
            text(session ? sessionDisplayName(locale, session) : null),
            money(now.reduce((sum, part) => sum + part.amount, 0)),
            paidWithAll(before),
            paidWithAll(now),
            text(row.reason),
            text(id),
          ];
        },
      ),
    );

    // These two last on purpose: the rows above have been added up by now.
    yield sheet(
      "moneyByMethod",
      ["method", "sessionsIn", "workbooksIn", "teachersOut", "refundsOut", "expensesOut", "left"],
      (async function* () {
        const { rows, total } = byMethod.result();
        const cells = (name: string, row: typeof total): XlsxCell[] => [
          text(name),
          ...[row.sessions, row.workbooks, row.teachers, row.refunds, row.expenses, row.left].map(money),
        ];
        yield [...rows.map((row) => cells(row.label ?? t("values.notRecorded"), row)), cells(t("values.allMethods"), total)];
      })(),
    );

    yield sheet(
      "totals",
      ["total", "amount"],
      (async function* () {
        yield [
          [label("periodFrom"), range.from ? day(range.from) : label("wholeHistory")],
          [label("periodTo"), range.to ? day(range.to) : label("wholeHistory")],
          [text(t("totals.payments")), number(totals.payments)],
          ...TOTAL_KEYS.map((key) => [text(t(`totals.${key}`)), money(totals[key])]),
        ];
      })(),
    );
  }

  const studentRow = {
    id: true,
    studentCode: true,
    ...personSelect,
    phone: true,
    altPhone: true,
    email: true,
    parentFirstName: true,
    parentLastName: true,
    parentFirstNameAr: true,
    parentLastNameAr: true,
    parentPhone: true,
    parentAltPhone: true,
    active: true,
    createdAt: true,
    privateAt: true,
    privateTeachers: { select: { teacherUserId: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    grade: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
    educationSystem: { select: { nameAr: true, nameEn: true, selections: { where: { centerId }, select: CATALOG_OVERRIDE_SELECT, take: 1 } } },
    user: { select: personSelect },
  } as const satisfies Prisma.StudentProfileSelect;
  const sessionRow = {
    ...sessionSelect,
    endTime: true,
    kind: true,
    status: true,
    rescheduledToId: true,
    closedAt: true,
    priceSnapshot: true,
    centerShareType: true,
    centerShareValue: true,
  } as const satisfies Prisma.SessionSelect;
  const attendeeRow = {
    id: true,
    studentProfileId: true,
    attendanceStatus: true,
    isDropIn: true,
    notLetIn: true,
    recordedAt: true,
    recordedBy: true,
    studentProfile: { select: studentSelect },
    fastName: { select: { name: true, removedAt: true, removeReason: true } },
    session: { select: sessionSelect },
  } as const satisfies Prisma.SessionAttendeeSelect;
  const notebookRow = {
    id: true,
    text: true,
    createdAt: true,
    session: { select: sessionSelect },
    marks: {
      select: { status: true, markedAt: true, markedBy: true, studentProfile: { select: studentSelect } },
      orderBy: { studentProfile: { studentCode: "asc" } },
    },
  } as const satisfies Prisma.NotebookHomeworkSelect;
  const contactRow = {
    id: true,
    result: true,
    note: true,
    contactedAt: true,
    contactedBy: true,
    studentProfile: { select: studentSelect },
  } as const satisfies Prisma.StudentContactSelect;
  const paymentRow = {
    id: true,
    teacherId: true,
    amount: true,
    priceSnapshot: true,
    discountSnapshot: true,
    centerShareSnapshot: true,
    teacherShareSnapshot: true,
    methodLabelSnapshot: true,
    discountReason: true,
    receiptRef: true,
    voided: true,
    voidReason: true,
    voidedAt: true,
    refunded: true,
    recordedAt: true,
    recordedBy: true,
    refund: { select: { amount: true, centerShareReversed: true, teacherShareReversed: true, reason: true, refundedAt: true, methodLabelSnapshot: true } },
    studentProfile: { select: studentSelect },
    fastName: { select: { name: true } },
    session: { select: sessionSelect },
  } as const satisfies Prisma.PaymentSelect;
  const expenseRow = {
    id: true,
    date: true,
    amount: true,
    note: true,
    voided: true,
    voidReason: true,
    voidedAt: true,
    createdAt: true,
    recordedBy: true,
    methodLabelSnapshot: true,
    category: { select: { name: true, nameEn: true, nameAr: true } },
  } as const satisfies Prisma.ExpenseSelect;
  const workbookRow = {
    id: true,
    title: true,
    kind: true,
    teacherId: true,
    price: true,
    centerShareType: true,
    centerShareValue: true,
    active: true,
    deletedAt: true,
    createdAt: true,
  } as const satisfies Prisma.WorkbookSelect;
  const saleRow = {
    id: true,
    soldAt: true,
    teacherId: true,
    quantity: true,
    unitPriceSnapshot: true,
    amount: true,
    centerShareSnapshot: true,
    teacherShareSnapshot: true,
    methodLabelSnapshot: true,
    buyerName: true,
    voided: true,
    voidReason: true,
    voidedAt: true,
    recordedBy: true,
    studentProfile: { select: studentSelect },
    workbook: { select: { id: true, title: true, kind: true } },
  } as const satisfies Prisma.WorkbookSaleSelect;
  const workbookPaymentRow = {
    id: true,
    teacherId: true,
    kind: true,
    amount: true,
    note: true,
    methodLabelSnapshot: true,
    paidBy: true,
    paidAt: true,
    workbook: { select: { id: true, title: true, kind: true } },
  } as const satisfies Prisma.WorkbookTeacherPaymentSelect;
  const settlementRow = {
    id: true,
    teacherId: true,
    totalAmount: true,
    status: true,
    periodFrom: true,
    periodTo: true,
    createdAt: true,
    paidAt: true,
    paidBy: true,
    session: { select: sessionSelect },
    parts: { select: { methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } },
  } as const satisfies Prisma.SettlementSelect;
  const paidRow = { select: { id: true, studentProfile: { select: studentSelect }, fastName: { select: { name: true } }, session: { select: sessionSelect } } } as const;
  const correctionRow = {
    id: true,
    correctedAt: true,
    correctedBy: true,
    reason: true,
    parts: { select: { side: true, methodLabelSnapshot: true, amount: true }, orderBy: { position: "asc" } },
    payment: paidRow,
    refund: { select: { payment: paidRow } },
    settlement: { select: { id: true, teacherId: true, periodTo: true, session: { select: sessionSelect } } },
    expense: { select: { id: true, date: true, category: { select: { name: true, nameEn: true, nameAr: true } } } },
    workbookSale: { select: { id: true, soldAt: true, workbook: { select: { title: true } } } },
    workbookTeacherPayment: { select: { id: true, paidAt: true, workbook: { select: { title: true } } } },
  } as const satisfies Prisma.MethodCorrectionSelect;

  return { sheets: sheets(), totals };
}

/** One export, counted for the owner and for the branch. False: refused. */
export function spendExportBudget(centerId: string, userId: string): Promise<boolean> {
  return checkRateLimits([
    { name: "dataExportPerUser", key: userId },
    { name: "dataExportPerCenter", key: centerId },
  ]);
}

/** Written before the first byte leaves, so that no copy is ever taken without a trace. Days and ids only. */
export function recordExport(db: Db, input: { centerId: string; actorUserId: string; range: DateRange }): Promise<unknown> {
  return writeAuditRow(db, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "center.data.export",
    entityType: "Center",
    entityId: input.centerId,
    after: {
      from: input.range.from ? dateKey(input.range.from) : null,
      to: input.range.to ? dateKey(input.range.to) : null,
    },
  });
}
