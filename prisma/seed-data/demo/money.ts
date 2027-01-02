/**
 * Bright Path's money beside the lessons: expenses in every category of every
 * month, workbooks and codes in each state, and methods that were corrected.
 * All through the app's writers; every write carries a fixed form number, so a
 * second run finds it and writes nothing.
 */
import type { Prisma, ShareType, WorkbookKind } from "@prisma/client";

import { recordExpense } from "../../../lib/db/expenses.ts";
import { correctPaymentMethod } from "../../../lib/db/method-corrections.ts";
import { PAYMENT_METHOD_ORDER, movePaymentMethod } from "../../../lib/db/payment-methods.ts";
import type { MoneyRowKind } from "../../../lib/method-correction.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { attachSessionWorkbook, sellSessionWorkbooksOrThrow } from "../../../lib/db/session-workbooks.ts";
import { createWorkbook, payWorkbookTeacher, recordStockMovement, sellWorkbook, voidWorkbookSale } from "../../../lib/db/workbooks.ts";
import { addDays } from "../../../lib/scheduling.ts";
import { hashString, makeRng, pool } from "../helpers.ts";
import { MINUTE, at, daysAgo, demoId, must, pastAudit, type Demo, type DemoCentre } from "./context.ts";
import { classOf } from "./events.ts";
import type { DemoTeacherKey } from "./plan.ts";

const methodOf = (centre: DemoCentre, name: string) => (centre.methods.find((item) => item.name === name) ?? centre.methods[0]).id;

// ── Expenses ────────────────────────────────────────────────────────────────

const CATEGORIES = [
  { en: "Rent", ar: "الإيجار" },
  { en: "Salaries", ar: "المرتبات" },
  { en: "Utilities", ar: "الكهرباء والمياه" },
  { en: "Supplies", ar: "المستلزمات" },
  { en: "Marketing", ar: "الدعاية" },
  { en: "Maintenance", ar: "الصيانة" },
] as const;
type Category = (typeof CATEGORIES)[number]["en"];

/** What a month costs, in EGP for Maadi; Heliopolis pays about half. `day` is the day of the month. */
const MONTHLY: { category: Category; day: number; amount: number; method: string; note: string }[] = [
  { category: "Rent", day: 1, amount: 24_000, method: "InstaPay", note: "Month's rent" },
  { category: "Salaries", day: 28, amount: 31_500, method: "Cash", note: "Reception and cleaning" },
  { category: "Utilities", day: 9, amount: 3_850, method: "Vodafone Cash", note: "Electricity" },
  { category: "Utilities", day: 11, amount: 640, method: "InstaPay", note: "Internet line" },
  { category: "Supplies", day: 4, amount: 1_270, method: "Cash", note: "Paper and markers" },
  { category: "Supplies", day: 19, amount: 890, method: "Cash", note: "Water and tea" },
  { category: "Marketing", day: 6, amount: 2_500, method: "InstaPay", note: "Page advertising" },
  { category: "Maintenance", day: 15, amount: 1_450, method: "Cash", note: "Air conditioning service" },
];

async function expenses(demo: Demo, centre: DemoCentre): Promise<number> {
  const { prisma } = demo;
  const categories = {} as Record<Category, string>;
  for (const { en, ar } of CATEGORIES) {
    const id = demoId("expense-category", centre.def.key, en);
    const made = await prisma.expenseCategory.createMany({ data: [{ id, centerId: centre.id, name: en, nameEn: en, nameAr: ar, createdAt: demo.historyStart }], skipDuplicates: true });
    if (made.count > 0) await prisma.auditLog.create({ data: pastAudit(demo.historyStart, { centerId: centre.id, actorUserId: centre.managerId, action: "expenseCategory.create", entityType: "ExpenseCategory", entityId: id }) });
    categories[en] = id;
  }
  const rng = makeRng(hashString(`bright-path:${centre.def.key}:expenses`));
  const part = centre.def.key === "maadi" ? 1 : 0.55;
  const rows: { category: Category; date: Date; amount: number; method: string; note: string }[] = [];
  for (let day = demo.historyStart; day <= demo.today; day = addDays(day, 1)) {
    for (const item of MONTHLY) {
      const wave = item.category === "Rent" ? 1 : 0.9 + rng.next() * 0.2;
      if (day.getUTCDate() === item.day) rows.push({ ...item, date: day, amount: Math.round((item.amount * part * wave) / 10) * 1_000 });
    }
  }
  // The branch pays something in its first days, this week and today too, whatever day of the month it is.
  rows.push(
    { category: "Supplies", date: daysAgo(demo, 3), amount: 42_000, method: "Cash", note: "Printing the revision sheets" },
    { category: "Maintenance", date: daysAgo(demo, 1), amount: 35_000, method: centre.def.customMethod.en, note: "New lock for the lab" },
    { category: "Supplies", date: demo.today, amount: 18_500, method: "Cash", note: "Whiteboard markers" },
  );
  // All of them, and the one written twice.
  if ((await prisma.expense.count({ where: { centerId: centre.id } })) > rows.length) return rows.length;
  await pool(rows, 3, (row, index) =>
    prisma.$transaction(async (tx) => {
      must(
        "expense",
        await recordExpense(tx, {
          centerId: centre.id, categoryId: categories[row.category], amount: row.amount, date: row.date, note: row.note, paymentMethodId: methodOf(centre, row.method),
          mutationId: demoId("expense", centre.def.key, index), actorUserId: centre.accountantId ?? centre.managerId,
        }),
      );
    }, WRITE_TRANSACTION_OPTIONS),
  );
  // One was written twice, and voided.
  const twice = await prisma.$transaction(async (tx) => {
    const made = must(
      "expense",
      await recordExpense(tx, {
        centerId: centre.id, categoryId: categories.Supplies, amount: 42_000, date: daysAgo(demo, 3), note: "Printing the revision sheets", paymentMethodId: methodOf(centre, "Cash"),
        mutationId: demoId("expense", centre.def.key, "twice"), actorUserId: centre.managerId,
      }),
    );
    return tx.expense.findUniqueOrThrow({ where: { id: made.expenseId }, select: { id: true, voided: true, amount: true } });
  }, WRITE_TRANSACTION_OPTIONS);
  if (!twice.voided) {
    const voidedAt = at(daysAgo(demo, 3), "20:15");
    await prisma.$transaction(async (tx) => {
      await tx.expense.updateMany({ where: { id: twice.id, centerId: centre.id, voided: false }, data: { voided: true, voidReason: "Written twice", voidedAt, voidedBy: centre.managerId } });
      await tx.auditLog.create({ data: pastAudit(voidedAt, { centerId: centre.id, actorUserId: centre.managerId, action: "expense.void", entityType: "Expense", entityId: twice.id, before: { amount: twice.amount, voided: false }, after: { voided: true } }) });
    });
  }
  return rows.length;
}

// ── Workbooks and codes ─────────────────────────────────────────────────────

type Product = {
  branch: DemoCentre["def"]["key"];
  teacher: DemoTeacherKey;
  classKey: string;
  title: string;
  kind?: WorkbookKind;
  /** EGP. */
  price: number;
  cut: { type: ShareType; value: number };
  studentsOnly?: true;
  received: [daysAgo: number, copies: number][];
  /** Copies sold at the desk, spread over the days. */
  sold: number;
  /** Lost, damaged or handed back. */
  out?: ["ADJUSTMENT" | "RETURNED", number, string];
  /** What the teacher had: in EGP, or everything owed. */
  paid?: ["ADVANCE", number] | ["PAYOUT", number | "all"];
  /** Sold at the door of this many of the class's last sessions. */
  atDoor?: number;
};
const pct = (value: number) => ({ type: "PERCENTAGE" as const, value });
const PRODUCTS: Product[] = [
  { branch: "maadi", teacher: "karim", classKey: "m-phys12", title: "Physics: 400 solved problems", price: 120, cut: pct(25), received: [[70, 80], [25, 40]], sold: 34, atDoor: 2, paid: ["PAYOUT", 1_500] },
  { branch: "maadi", teacher: "karim", classKey: "m-phys11", title: "Online codes: electricity revision", kind: "CODE", price: 80, cut: pct(20), received: [[40, 50]], sold: 14 },
  { branch: "maadi", teacher: "hala", classKey: "m-math12", title: "Algebra in 100 problems", price: 90, cut: pct(25), received: [[60, 30]], sold: 27, paid: ["PAYOUT", "all"] },
  { branch: "maadi", teacher: "hanan", classKey: "m-arab12", title: "Arabic grammar pocket book", price: 60, cut: pct(30), received: [[55, 18]], sold: 18 },
  { branch: "maadi", teacher: "sameh", classKey: "m-chem12", title: "Chemistry formula cards", price: 45, cut: { type: "FIXED", value: 1_000 }, received: [[50, 90]], sold: 16, atDoor: 1, paid: ["ADVANCE", 1_500] },
  { branch: "maadi", teacher: "rania", classKey: "m-eng12", title: "Model essays and answers", price: 70, cut: pct(25), received: [[45, 40]], sold: 15, studentsOnly: true, out: ["ADJUSTMENT", 2, "Two copies were damaged by water"], paid: ["PAYOUT", "all"] },
  { branch: "maadi", teacher: "mina", classKey: "m-math-ig10", title: "IG Mathematics past papers", price: 150, cut: { type: "FIXED", value: 3_000 }, received: [[35, 25]], sold: 9, atDoor: 1 },
  { branch: "maadi", teacher: "omar", classKey: "m-math10", title: "Geometry workbook", price: 75, cut: pct(20), received: [[65, 40]], sold: 12, out: ["RETURNED", 15, "Old edition, handed back"], paid: ["PAYOUT", 300] },
  { branch: "heliopolis", teacher: "karim", classKey: "h-phys12", title: "Physics: 400 solved problems", price: 120, cut: pct(25), received: [[60, 45]], sold: 17, atDoor: 1, paid: ["PAYOUT", "all"] },
  { branch: "heliopolis", teacher: "ehab", classKey: "h-arab12", title: "Arabic reader, part two", price: 65, cut: pct(25), received: [[50, 14]], sold: 14 },
  { branch: "heliopolis", teacher: "hala", classKey: "h-math12", title: "Online codes: geometry videos", kind: "CODE", price: 70, cut: pct(20), received: [[28, 30]], sold: 8 },
  { branch: "heliopolis", teacher: "sherine", classKey: "h-math-ig10", title: "IG Mathematics drills", price: 140, cut: { type: "FIXED", value: 2_500 }, received: [[30, 20]], sold: 6, paid: ["ADVANCE", 1_000] },
];

const WALK_INS = ["Mostafa", "A parent", "Nermin", null, "Sherif"] as const;

async function product(demo: Demo, plan: Product): Promise<void> {
  const { prisma } = demo;
  const centre = demo[plan.branch];
  const centerId = centre.id;
  const teacherId = centre.teacherIds[plan.teacher];
  const run = <T>(write: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(write, WRITE_TRANSACTION_OPTIONS);
  const form = (...parts: (string | number)[]) => demoId("workbook", plan.branch, plan.title, ...parts);
  const known = await prisma.workbook.findFirst({ where: { centerId, title: plan.title }, select: { id: true } });
  const row = classOf(centre, plan.classKey);
  const workbookId =
    known?.id ??
    must(
      plan.title,
      await run((tx) =>
        createWorkbook(tx, {
          centerId, teacherId, classGroupId: plan.kind === "CODE" ? null : row.id, title: plan.title, price: plan.price * 100, centerShareType: plan.cut.type, centerShareValue: plan.cut.value, kind: plan.kind ?? "WORKBOOK",
          buyerRule: plan.studentsOnly ? "TEACHER_STUDENTS" : "ANYONE", actorUserId: centre.managerId, now: at(daysAgo(demo, plan.received[0][0]), "12:00"),
        }),
      ),
    ).workbookId;
  const [sales, paid] = await Promise.all([prisma.workbookSale.count({ where: { centerId, workbookId } }), prisma.workbookTeacherPayment.count({ where: { centerId, workbookId } })]);
  if (sales >= plan.sold && paid >= (plan.paid ? 1 : 0)) return;

  const rng = makeRng(hashString(`bright-path:${plan.branch}:${plan.title}`));
  const buyers = await prisma.enrollment.findMany({ where: { centerId, classGroupId: row.id, status: "ACTIVE" }, select: { studentProfileId: true }, orderBy: { id: "asc" } });
  const from = plan.received[0][0] - 1;
  type Step = { day: number; write: () => Promise<unknown> };
  const steps: Step[] = plan.received.map(([day, quantity], index) => ({
    day: day + 0.5,
    write: async () => must("stock", await run((tx) => recordStockMovement(tx, { centerId, workbookId, kind: "RECEIVED", quantity, note: null, actorUserId: centre.managerId, mutationId: form("in", index), now: at(daysAgo(demo, day), "12:05") }))),
  }));
  let door = 0;
  if (plan.atDoor) {
    const sessions = await prisma.session.findMany({ where: { centerId, classGroupId: row.id, status: "COMPLETED", kind: "REGULAR", date: { lt: daysAgo(demo, 1), gte: daysAgo(demo, from) } }, orderBy: { date: "desc" }, take: plan.atDoor * 2, select: { id: true, date: true, startTime: true } });
    for (const session of sessions.filter((_, index) => index % 2 === 0)) {
      const came = await prisma.sessionAttendee.findMany({ where: { centerId, sessionId: session.id, attendanceStatus: { not: "ABSENT" } }, orderBy: { id: "asc" }, select: { id: true, studentProfileId: true } });
      // student.demo is among them, when it is their class.
      const own = centre.students.find((student) => student.key === "student")?.profileId;
      const buying = [...came.filter((one) => one.studentProfileId === own), ...came.filter((one) => one.studentProfileId !== own)].slice(0, 4);
      door += buying.length;
      steps.push({
        day: Math.round((demo.today.getTime() - session.date.getTime()) / 86_400_000),
        write: async () => {
          await run((tx) => attachSessionWorkbook(tx, { centerId, sessionId: session.id, workbookId, actorUserId: centre.managerId })).catch(() => null);
          for (const [index, one] of buying.entries()) {
            await run((tx) =>
              sellSessionWorkbooksOrThrow(tx, {
                centerId, sessionId: session.id, purchases: [{ workbookId, quantity: 1, expectedUnitPrice: plan.price * 100 }], paymentMethodId: methodOf(centre, index % 2 ? "InstaPay" : "Cash"),
                buyer: { kind: "student", studentProfileId: one.studentProfileId! }, sessionAttendeeId: one.id, actorUserId: centre.receptionistId, mutationId: form("door", session.id, index),
                now: at(session.date, session.startTime, -4 + index), historicalBackfill: true,
              }),
            );
          }
        },
      });
    }
  }
  const atDesk = plan.sold - door;
  for (let index = 0; index < atDesk; index += 1) {
    // The last one is always this week, so the shelf looks alive.
    const day = index === atDesk - 1 ? 1 : 1 + Math.floor(rng.next() * from);
    const walkIn = !plan.studentsOnly && rng.next() < 0.22;
    const student = buyers[rng.int(buyers.length)]?.studentProfileId;
    const method = ["Cash", "InstaPay", "Vodafone Cash", centre.def.customMethod.en][Math.min(3, Math.floor(rng.next() * 4.2))];
    steps.push({
      day,
      write: async () =>
        must(
          "sale",
          await run((tx) =>
            sellWorkbook(tx, {
              centerId, workbookId, quantity: 1, paymentMethodId: methodOf(centre, method), buyer: walkIn || !student ? { kind: "walkIn", name: WALK_INS[index % WALK_INS.length] } : { kind: "student", studentProfileId: student },
              actorUserId: centre.receptionistId, mutationId: form("sale", index), now: at(daysAgo(demo, day), "15:10", index * 7),
            }),
          ),
        ),
    });
  }
  if (plan.out) {
    const [kind, quantity, note] = plan.out;
    steps.push({ day: 6, write: async () => must("stock out", await run((tx) => recordStockMovement(tx, { centerId, workbookId, kind, quantity, note, actorUserId: centre.managerId, mutationId: form("out"), now: at(daysAgo(demo, 6), "20:40") }))) });
  }
  if (plan.paid) {
    const [kind, amount] = plan.paid;
    steps.push({
      day: kind === "ADVANCE" ? from + 0.4 : 0.5,
      write: async () => {
        const [sales, before] = await Promise.all([
          prisma.workbookSale.aggregate({ where: { centerId, workbookId, voided: false }, _sum: { teacherShareSnapshot: true } }),
          prisma.workbookTeacherPayment.aggregate({ where: { centerId, workbookId }, _sum: { amount: true } }),
        ]);
        const owed = (sales._sum.teacherShareSnapshot ?? 0) - (before._sum.amount ?? 0);
        const value = amount === "all" ? owed : kind === "PAYOUT" ? Math.min(owed, amount * 100) : amount * 100;
        must(
          "workbook pay",
          await run((tx) =>
            payWorkbookTeacher(tx, {
              centerId, workbookId, kind, amount: value, note: null, paymentMethodId: methodOf(centre, kind === "ADVANCE" ? "Cash" : "InstaPay"), actorUserId: centre.managerId, mutationId: form("pay"),
              now: at(daysAgo(demo, kind === "ADVANCE" ? Math.floor(from) : 1), "21:45"),
            }),
          ),
        );
      },
    });
  }
  for (const step of steps.sort((a, b) => b.day - a.day)) await step.write();
}

/** One copy came back the same day: that sale is voided. */
async function voidedSale(demo: Demo): Promise<void> {
  const centre = demo.maadi;
  const book = await demo.prisma.workbook.findFirstOrThrow({ where: { centerId: centre.id, title: PRODUCTS[0].title }, select: { id: true } });
  if ((await demo.prisma.workbookSale.count({ where: { centerId: centre.id, workbookId: book.id, voided: true } })) > 0) return;
  const sale = await demo.prisma.workbookSale.findFirstOrThrow({ where: { centerId: centre.id, workbookId: book.id, sessionId: null, soldAt: { lt: daysAgo(demo, 5) } }, orderBy: { soldAt: "desc" }, select: { id: true, soldAt: true } });
  must(
    "voided sale",
    await demo.prisma.$transaction((tx) => voidWorkbookSale(tx, { centerId: centre.id, saleId: sale.id, reason: "The copy came back: two pages were missing", actorUserId: centre.managerId, now: new Date(sale.soldAt.getTime() + 40 * MINUTE) }), WRITE_TRANSACTION_OPTIONS),
  );
}

// ── Corrected methods (BUG1B) ───────────────────────────────────────────────

async function corrections(demo: Demo, centre: DemoCentre): Promise<number> {
  const { prisma } = demo;
  if ((await prisma.methodCorrection.count({ where: { centerId: centre.id } })) > 0) return 0;
  const reasons = ["The student paid by InstaPay, not in cash", "Checked against the wallet statement", "The wrong button was pressed"];
  // One of today, some of this week, the others older: each period of the page has its own.
  const cash = (from: Date, to: Date, take: number) =>
    prisma.payment.findMany({ where: { centerId: centre.id, voided: false, refunded: false, methodLabelSnapshot: "Cash", session: { date: { gte: from, lt: to } }, studentProfileId: { not: null } }, orderBy: { id: "asc" }, take, select: { id: true, amount: true } });
  const [payments, payouts, sale, expense] = await Promise.all([
    Promise.all([cash(demo.today, addDays(demo.today, 1), 1), cash(daysAgo(demo, 5), demo.today, 3), cash(daysAgo(demo, 20), daysAgo(demo, 6), 2), cash(daysAgo(demo, 58), daysAgo(demo, 32), 3)]).then((some) => some.flat()),
    prisma.settlement.findMany({ where: { centerId: centre.id, status: "PAID", createdAt: { gte: daysAgo(demo, 40) }, parts: { every: { methodLabelSnapshot: "Cash" } } }, orderBy: { id: "asc" }, take: 2, select: { id: true, totalAmount: true } }),
    prisma.workbookSale.findFirst({ where: { centerId: centre.id, voided: false, methodLabelSnapshot: "Cash" }, orderBy: { id: "asc" }, select: { id: true, amount: true } }),
    prisma.expense.findFirst({ where: { centerId: centre.id, voided: false, methodLabelSnapshot: "Cash" }, orderBy: { id: "asc" }, select: { id: true, amount: true } }),
  ]);
  const instaPay = methodOf(centre, "InstaPay");
  const wallet = methodOf(centre, "Vodafone Cash");
  const rows: { kind: MoneyRowKind; id: string; paidWith: { paymentMethodId: string; amount: number | null }[] }[] = [
    ...payments.map((row, index) => ({ kind: "payment" as const, id: row.id, paidWith: [{ paymentMethodId: index % 3 === 2 ? wallet : instaPay, amount: row.amount }] })),
    // One payout was really paid in two ways.
    ...payouts.map((row, index) => ({
      kind: "settlement" as const, id: row.id,
      paidWith: index === 0 ? [{ paymentMethodId: instaPay, amount: row.totalAmount }] : [{ paymentMethodId: methodOf(centre, "Cash"), amount: 10_000 }, { paymentMethodId: instaPay, amount: row.totalAmount - 10_000 }],
    })),
    ...(sale ? [{ kind: "workbookSale" as const, id: sale.id, paidWith: [{ paymentMethodId: instaPay, amount: sale.amount }] }] : []),
    ...(expense ? [{ kind: "expense" as const, id: expense.id, paidWith: [{ paymentMethodId: instaPay, amount: expense.amount }] }] : []),
  ];
  for (const [index, row] of rows.entries()) {
    must(
      "corrected method",
      await prisma.$transaction(
        (tx) => correctPaymentMethod(tx, { centerId: centre.id, ...row, seen: 0, reason: reasons[index % reasons.length], formId: demoId("correction", row.kind, row.id), actorUserId: index % 2 ? centre.managerId : centre.ownerId, visibleFrom: null }),
        WRITE_TRANSACTION_OPTIONS,
      ),
    );
  }
  return rows.length;
}

// ── The order of the methods (UP1) ──────────────────────────────────────────

/** Heliopolis is paid by InstaPay most of the time, so its Owner put it first: every money form there starts on it. Maadi kept Cash. */
async function methodOrder(demo: Demo, centre: DemoCentre): Promise<void> {
  const { prisma } = demo;
  const [first] = await prisma.centerPaymentMethod.findMany({ where: { centerId: centre.id, active: true }, orderBy: PAYMENT_METHOD_ORDER, take: 1 });
  if (first?.name !== "Cash") return;
  const moved = must("order of methods", await movePaymentMethod(prisma, centre.id, methodOf(centre, "InstaPay"), "up"));
  await prisma.auditLog.create({
    data: pastAudit(demo.historyStart, {
      centerId: centre.id, actorUserId: centre.ownerId, action: "paymentMethod.move", entityType: "CenterPaymentMethod", entityId: methodOf(centre, "InstaPay"), before: { place: moved.from }, after: { place: moved.to },
    }),
  });
}

export async function seedMoney(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — expenses, workbooks, corrected methods");
  const [here, there] = [await expenses(demo, demo.maadi), await expenses(demo, demo.heliopolis)];
  await pool(PRODUCTS, 3, (plan) => product(demo, plan));
  await voidedSale(demo);
  await methodOrder(demo, demo.heliopolis);
  const corrected = (await corrections(demo, demo.maadi)) + (await corrections(demo, demo.heliopolis));
  demo.line(`  ${here + there} expenses, ${PRODUCTS.length} workbooks and codes, ${corrected} corrected methods`);
}
