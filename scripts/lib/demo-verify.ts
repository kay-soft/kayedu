/**
 * `seed:verify`, section 13 — Bright Path Center, the center for showing (SEED).
 * Read-only. Three questions, each answered with numbers written here by hand and
 * never read from the seed's own code:
 *  1. does every total equal its rows (decision 6)?
 *  2. is there an example of everything the tour promises (decisions 2 and 4)?
 *  3. does any page of any demo account show an empty list or a 0 (decision 8)?
 */
import type { PrismaClient } from "@prisma/client";

import { expenseTotals, revenueTotals } from "../../lib/db/analytics.ts";
import { triedContacts } from "../../lib/db/follow-up.ts";
import { listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { discountedSplit, type DiscountInput } from "../../lib/money.ts";
import { DEFAULT_TIMEZONE, addDays, dateKey, todayInTimezone } from "../../lib/scheduling.ts";
import { SPANS, demoPages, emptyOn, spanDays, type DemoPage } from "./demo-pages.ts";
import { pageOutputsAtOnce } from "./page-output.ts";

export const DEMO_SLUGS = ["bright-path-maadi", "bright-path-heliopolis"] as const;
const WORKSPACE = "Karim's Physics";
/** The seed writes the organization as founded this long before the day it first ran. */
const FOUNDED_DAYS = 150;

type Check = (name: string, passed: boolean, detail?: string) => void;
type Input = { prisma: PrismaClient; check: Check; mail: (name: string) => string };

/**
 * What may be empty, and why. One line each; anything else fails. `who` and
 * `href` are the start of the account's name and the whole address.
 */
const MAY_BE_EMPTY: { who?: string; href: string; span?: string; text: string; why: string }[] = [
  { href: "/analytics", text: "0 · New teachers", why: "one teacher joined this month; most periods have nobody new" },
  { who: "teacher.demo", href: "/teacher/settlements", span: "today", text: "No closed sessions with a share in this period.", why: "in the morning their first session is still to come" },
  { href: "/analytics", span: "today", text: "0 · New students", why: "nobody registers every day" },
  { href: "/analytics", span: "last month", text: "No payments recorded in this period.", why: "the By teacher table reads the short window of one teacher's money, never a whole month ago" },
  { href: "/analytics/discounts", span: "last month", text: "No discounted payment on a teacher's session in this period.", why: "the same window" },
  { who: "owner.demo", href: "/analytics/discounts", span: "today", text: "No discounts in this period", why: "one day, or the morning of one" },
  { who: "owner.demo @ Heliopolis", href: "/analytics/method-corrections", span: "today", text: "No corrected payment methods", why: "a small branch, one day" },
  { who: "owner.demo @ Heliopolis", href: "/approvals", text: "No pending class requests.", why: "Maadi has it" },
  { who: "owner.demo @ Heliopolis", href: "/settings/staff", text: "No pending invitations.", why: "Maadi has it" },
  { who: "owner.demo @ Heliopolis", href: "/settings/catalog", text: 'nothing in the list "open"', why: "Maadi asked KayEdu for its missing entries" },
  { who: "owner.demo @ Heliopolis", href: "/settings/catalog", text: 'nothing in the list "closed"', why: "Maadi asked KayEdu for its missing entries" },
  { who: "teacher.free", href: "/teacher/assessments", text: "No exams or homework yet", why: "making one needs premium" },
  { who: "teacher.free", href: "/teacher/workspaces", text: "No workspaces yet", why: "having one needs premium" },
  { who: "teacher.free", href: "/teacher/codes", text: "No code cards", why: "teacher.demo has them" },
  { who: "teacher.private", href: "/teacher/codes", text: "No code cards", why: "teacher.demo has them" },
  { who: "teacher.private", href: "/teacher/workspaces", text: "No workspaces yet", why: "teacher.demo has one" },
  { who: "teacher.private", href: "/teacher/assistants", text: "No unused invites.", why: "teacher.demo has one" },
  { who: "teacher.private", href: "/teacher/settlements", span: "today", text: "No closed sessions with a share in this period.", why: "their session of today may still be to come" },
  { who: "teacher.free", href: "/teacher/settlements", span: "today", text: "No closed sessions with a share in this period.", why: "their session of today may still be to come" },
  { href: "/parent/calendar", span: "month", text: "No sessions on this day.", why: "the month has them; this child has none on this very day" },
  { who: "student.private", href: "/student/calendar", span: "month", text: "No sessions on this day.", why: "the month has them; this student has none on this very day" },
  { who: "student.private", href: "/student/reservations", text: "You haven't requested to join any classes yet.", why: "their teacher put them in the class; their bookings are on the second tab" },
  { href: "/students/[id]", text: "No teacher or class has blocked this student.", why: "right for these two; two others are blocked" },
  { href: "/students/[id]", text: "Nobody has marked a contact yet.", why: "student.demo is never on Follow up" },
  { href: "/students/[id]", text: "No parent account is linked.", why: "right for the student of the second example" },
  { href: "/teacher/workspaces/[id]/sessions/[sessionId]", text: "0 · ", why: "nobody late, or nobody absent, in one small lesson" },
  { href: "/teacher/workspaces/[id]/sessions/[sessionId]", text: "No exams or homework for this session yet.", why: "right for that one lesson; its class has three" },
  { href: "/student/classes/[centerId]/[classId]", text: "0 · Absent", why: "this student never missed" },
];
/** Said when a month other than this one is open: an invitation to press a day, not an empty list. */
const NOT_EMPTY = new Set(["Tap a day to see its sessions."]);

/** On the first two days of a month "this month" is as short as "today": what may be empty then may be empty here. */
const sameSpan = (item: string, page: DemoPage["span"], dayOfMonth: number) => item === page || (item === "today" && page === "month" && dayOfMonth <= 2);
const allowed = (page: DemoPage, text: string, dayOfMonth: number) =>
  MAY_BE_EMPTY.some((item) => item.href === page.href && (!item.who || page.who.startsWith(item.who)) && (!item.span || sameSpan(item.span, page.span, dayOfMonth)) && (item.text.endsWith("· ") ? text.startsWith(item.text) : item.text === text));

export async function verifyDemoCenter({ prisma, check, mail }: Input): Promise<void> {
  console.log("\n13. SEED — Bright Path Center, the center for showing");
  const [maadi, heliopolis] = await Promise.all(DEMO_SLUGS.map((slug) => prisma.center.findUnique({ where: { slug } })));
  const workspace = await prisma.center.findFirst({ where: { name: WORKSPACE, kind: "PERSONAL" } });
  check("Its two branches and the teacher's workspace exist", Boolean(maadi && heliopolis && workspace), "run npm run db:seed");
  if (!maadi || !heliopolis || !workspace) return;
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: maadi.organizationId } });
  /** The moment it was seeded, and that day. */
  const moment = new Date(organization.createdAt.getTime() + FOUNDED_DAYS * 86_400_000);
  const day = todayInTimezone(DEFAULT_TIMEZONE, moment);
  const today = todayInTimezone(DEFAULT_TIMEZONE);
  const seededToday = dateKey(day) === dateKey(today);

  console.log("  Totals equal their rows");
  for (const center of [maadi, heliopolis, workspace]) await totals(prisma, check, center.id, center.nameEn ?? center.name, today, day, center.kind === "PERSONAL");

  console.log("  An example of everything");
  await examples(prisma, check, { maadi: maadi.id, heliopolis: heliopolis.id, both: { in: [maadi.id, heliopolis.id] }, organizationId: organization.id, moment, day, seededToday });

  console.log("  No page is empty");
  if (!seededToday) console.log(`    INFO  the center was seeded on ${dateKey(day)}: its "today" is that day. Every page must still open; what has run dry since is only listed. Wipe and seed again for a full day`);
  const names = ["owner.demo", "manager.demo", "receptionist.demo", "accountant.demo", "teacher.demo", "teacher.free", "teacher.private", "assistant.demo", "student.demo", "parent.demo", "student.private", "student.joining"];
  const users = new Map((await prisma.user.findMany({ where: { email: { in: names.map(mail) } }, select: { id: true, email: true } })).map((user) => [user.email, user.id]));
  const firstMethods = await Promise.all([maadi, heliopolis].map(async (center) => (await listActivePaymentMethods(prisma, center.id))[0]?.name));
  check("UP1: Maadi's money forms start on Cash, and Heliopolis's on InstaPay, which its Owner put first", firstMethods.join() === "Cash,InstaPay", firstMethods.join());
  const adam = await prisma.studentProfile.findFirst({ where: { centerId: maadi.id, firstName: "Adam", lastName: "Rizk" }, select: { id: true } });
  const tried = adam ? (await triedContacts(prisma, maadi.id, [adam.id])).get(adam.id) : undefined;
  check("UP2: Follow up says what was tried with Adam Rizk before: no answer, at least twice, one with a note", (tried?.contacts.length ?? 0) >= 2 && (tried!.contacts[0]!.result !== "NO_ANSWER" || tried!.inARow >= 2) && tried!.contacts.some((contact) => contact.note !== null), JSON.stringify(tried));
  const stuck = await prisma.enrollment.count({ where: { centerId: { in: [maadi.id, heliopolis.id] }, status: "ACTIVE", studentProfile: { active: false } } });
  const off = await prisma.studentProfile.count({ where: { centerId: { in: [maadi.id, heliopolis.id] }, active: false } });
  check("UP2: six students are not active, and none of them is in a class", off >= 6 && stuck === 0, `${off} off, ${stuck} places`);
  check("Its twelve accounts exist", users.size === names.length, `${users.size}`);
  const admin = await prisma.user.findFirst({ where: { isPlatformAdmin: true }, select: { id: true } });
  if (users.size !== names.length || !admin) return;
  const world = { organizationId: organization.id, maadi: maadi.id, heliopolis: heliopolis.id, workspace: workspace.id, adminId: admin.id, users: Object.fromEntries(names.map((name) => [name, users.get(mail(name))!])) };
  const pages = (await demoPages(prisma, world)).filter((page) => seededToday || page.span !== "today");
  const answers = await pageOutputsAtOnce(pages, 4);
  for (const who of new Set(pages.map((page) => page.who))) {
    const wrong: string[] = [];
    const dry: string[] = [];
    let count = 0;
    pages.forEach((page, index) => {
      if (page.who !== who) return;
      count += 1;
      const where = `${page.href}${page.span ? ` (${page.span})` : ""}`;
      if (answers[index].stopped.length > 0) wrong.push(`${where} did not open: ${answers[index].stopped[0].slice(0, 160)}`);
      for (const text of emptyOn(page.href, answers[index])) if (!NOT_EMPTY.has(text) && !allowed(page, text, today.getUTCDate())) (seededToday ? wrong : dry).push(`${where}: ${text}`);
    });
    check(`${who}: ${count} pages, ${seededToday ? "none empty" : "all open"}`, wrong.length === 0, wrong.join(" | "));
    if (dry.length > 0) console.log(`    INFO  empty since: ${dry.join(" | ")}`);
  }
  console.log(`    INFO  ${MAY_BE_EMPTY.length} explained exceptions; ${answers.reduce((sum, answer) => sum + answer.queries, 0)} questions to the database`);
}

/** Every figure a page adds up, against the rows it is made of. */
async function totals(prisma: PrismaClient, check: Check, centerId: string, name: string, today: Date, seeded: Date, personal: boolean): Promise<void> {
  const number = async (sql: string, ...values: unknown[]) => Number((await prisma.$queryRawUnsafe<{ n: bigint | number | null }[]>(sql, centerId, ...values))[0]?.n ?? 0);
  const wrong: string[] = [];
  const spans = [["all time", null] as const, ...SPANS.map((span) => [span, spanDays(span, today)] as const)];
  for (const [span, days] of spans) {
    const range = { from: days?.from ?? null, to: days?.to ?? null };
    const [money, spent] = await Promise.all([revenueTotals(prisma, centerId, range), expenseTotals(prisma, centerId, range)]);
    const rows = await prisma.payment.findMany({
      where: { centerId, voided: false, ...(days ? { session: { date: { gte: days.from, lte: days.to } } } : {}) },
      select: { amount: true, centerShareSnapshot: true, teacherShareSnapshot: true, refunded: true },
    });
    const kept = rows.filter((row) => !row.refunded);
    const sum = (pick: (row: (typeof rows)[number]) => number) => kept.reduce((total, row) => total + pick(row), 0);
    const expenses = await prisma.expense.aggregate({ where: { centerId, voided: false, ...(days ? { date: { gte: days.from, lte: days.to } } : {}) }, _sum: { amount: true } });
    // "Payments" counts every payment taken, one given back too; its money is out of the sums.
    if (money.collected !== sum((row) => row.amount) || money.centerShare !== sum((row) => row.centerShareSnapshot) || money.teacherShare !== sum((row) => row.teacherShareSnapshot) || money.paymentCount !== rows.length) wrong.push(`payments ${span}`);
    if (spent.total !== (expenses._sum.amount ?? 0)) wrong.push(`expenses ${span}`);
  }
  check(`${name}: collected, both shares, payments and expenses of each period = their rows`, wrong.length === 0, wrong.join(", "));

  const payments = await prisma.payment.findMany({
    where: { centerId },
    include: { session: { select: { centerShareType: true, centerShareValue: true, classGroup: { select: { centerShareType: true, centerShareValue: true } } } } },
  });
  const differ = payments.filter((payment) => {
    // Voided because the cut changed (AA6): it holds the split of the old cut, as it must.
    if (payment.voidReason === "cutChanged") return false;
    const type = payment.session.centerShareType ?? payment.session.classGroup!.centerShareType;
    const value = payment.session.centerShareValue ?? payment.session.classGroup!.centerShareValue;
    const bearer = payment.discountTeacherPartSnapshot === 0 ? "BRANCH" : payment.discountCenterPartSnapshot === 0 ? "TEACHER" : "SPLIT";
    const input: DiscountInput | null =
      payment.discountSnapshot === 0 ? null
      : payment.discountSplitKind === "PERCENT" ? { kind: payment.discountKind!, value: payment.discountValue!, bearer: "SPLIT", branchPercent: payment.discountSplitValue! }
      : { kind: payment.discountKind!, value: payment.discountValue!, bearer, branchPart: payment.discountCenterPartSnapshot };
    const priced = discountedSplit(payment.priceSnapshot, type, value, input);
    return !priced.ok || priced.split.amount !== payment.amount || priced.split.centerShare !== payment.centerShareSnapshot || priced.split.teacherShare !== payment.teacherShareSnapshot;
  });
  check(`${name}: all ${payments.length} payments are lib/money.ts's split of their price`, payments.length > 0 && differ.length === 0, `${differ.length} differ`);

  const zero = async (what: string, sql: string, ...values: unknown[]) => {
    const n = await number(sql, ...values);
    if (n !== 0) bad.push(`${what}: ${n}`);
  };
  const bad: string[] = [];
  const audited = (table: string, action: string, more = "") => `SELECT COUNT(*) AS n FROM "${table}" x WHERE x."centerId" = $1 ${more} AND NOT EXISTS (SELECT 1 FROM "AuditLog" a WHERE a."entityId" = x."id" AND a."action" = '${action}')`;
  await Promise.all([
    zero("payments with no audit row", audited("Payment", "payment.record")),
    zero("voids with no audit row", audited("Payment", "payment.void", `AND x."voided" AND x."voidReason" <> 'cutChanged'`)),
    zero("refunds with no audit row", audited("Payment", "payment.refund", `AND x."refunded"`)),
    zero("discounts with no audit row", audited("Payment", "payment.discount", `AND x."discountSnapshot" > 0`)),
    zero("payouts with no audit row", audited("Settlement", "settlement.pay")),
    zero("payments with no method", `SELECT COUNT(*) AS n FROM "Payment" WHERE "centerId" = $1 AND ("paymentMethodId" IS NULL OR "methodLabelSnapshot" IS NULL)`),
    zero("refunded payments whose refund is another amount", `SELECT COUNT(*) AS n FROM "Payment" p LEFT JOIN "Refund" r ON r."paymentId" = p."id" WHERE p."centerId" = $1 AND p."refunded" AND (r."id" IS NULL OR r."amount" <> p."amount" OR r."centerShareReversed" <> p."centerShareSnapshot" OR r."teacherShareReversed" <> p."teacherShareSnapshot")`),
    zero("payouts that are not the sum of their payments", `SELECT COUNT(*) AS n FROM "Settlement" s WHERE s."centerId" = $1 AND s."totalAmount" <> (SELECT COALESCE(SUM(p."teacherShareSnapshot"), 0) FROM "SettlementClaim" c JOIN "Payment" p ON p."id" = c."paymentId" WHERE c."settlementId" = s."id" AND c."releasedAt" IS NULL AND NOT p."voided" AND NOT p."refunded")`),
    zero("payouts that are not the sum of how they were paid", `SELECT COUNT(*) AS n FROM "Settlement" s WHERE s."centerId" = $1 AND s."totalAmount" <> (SELECT COALESCE(SUM(m."amount"), 0) FROM "SettlementPart" m WHERE m."settlementId" = s."id")`),
    zero("payouts that leave a payment of their session out", `SELECT COUNT(*) AS n FROM "Payment" p JOIN "Settlement" s ON s."sessionId" = p."sessionId" AND s."teacherId" = p."teacherId" WHERE p."centerId" = $1 AND NOT p."voided" AND NOT p."refunded" AND NOT EXISTS (SELECT 1 FROM "SettlementClaim" c WHERE c."paymentId" = p."id" AND c."releasedAt" IS NULL)`),
    zero("workbook sales whose shares are not their amount", `SELECT COUNT(*) AS n FROM "WorkbookSale" WHERE "centerId" = $1 AND "centerShareSnapshot" + "teacherShareSnapshot" <> "amount"`),
    zero("sessions of the past still open", `SELECT COUNT(*) AS n FROM "Session" WHERE "centerId" = $1 AND "date" < $2::date AND "closedAt" IS NULL AND "rescheduledToId" IS NULL`, dateKey(seeded)),
    zero("rows written in the future", `SELECT (SELECT COUNT(*) FROM "Payment" WHERE "centerId" = $1 AND "recordedAt" > $2) + (SELECT COUNT(*) FROM "SessionRating" r JOIN "Session" s ON s."id" = r."sessionId" WHERE s."centerId" = $1 AND r."createdAt" > $2) + (SELECT COUNT(*) FROM "AuditLog" WHERE "centerId" = $1 AND "createdAt" > $2) AS n`, new Date(Date.now() + 60_000)),
    ...(personal ? [zero("a cut or a payout in a private workspace", `SELECT (SELECT COUNT(*) FROM "Payment" WHERE "centerId" = $1 AND "centerShareSnapshot" <> 0) + (SELECT COUNT(*) FROM "Settlement" WHERE "centerId" = $1) AS n`)] : []),
  ]);
  check(`${name}: every payment, void, refund, discount and payout agrees with its rows and has its audit row`, bad.length === 0, bad.join(", "));
}

type Where = { maadi: string; heliopolis: string; both: { in: string[] }; organizationId: string; moment: Date; day: Date; seededToday: boolean };

/** At least so many of each. The tour (`docs/dev-accounts.md`) names them. */
async function examples(prisma: PrismaClient, check: Check, { maadi, heliopolis, both, organizationId, moment, day, seededToday }: Where): Promise<void> {
  const here = { centerId: maadi };
  const past = { gte: addDays(day, -90), lt: day };
  const groups: [string, [string, Promise<number>, number][]][] = [
    ["The size of it", [
      ["Maadi rooms", prisma.room.count({ where: here }), 6], ["Heliopolis rooms", prisma.room.count({ where: { centerId: heliopolis } }), 4],
      ["Maadi teachers", prisma.membership.count({ where: { ...here, role: "TEACHER", active: true } }), 12], ["Heliopolis teachers", prisma.membership.count({ where: { centerId: heliopolis, role: "TEACHER", active: true } }), 8],
      ["Maadi students", prisma.studentProfile.count({ where: { ...here, active: true } }), 210], ["Heliopolis students", prisma.studentProfile.count({ where: { centerId: heliopolis, active: true } }), 85],
      ["Maadi classes", prisma.classGroup.count({ where: { ...here, active: true } }), 24], ["Heliopolis classes", prisma.classGroup.count({ where: { centerId: heliopolis, active: true } }), 12],
      ["Maadi past sessions", prisma.session.count({ where: { ...here, date: past } }), 600], ["Heliopolis past sessions", prisma.session.count({ where: { centerId: heliopolis, date: past } }), 290],
      ["sessions of the next three weeks", prisma.session.count({ where: { centerId: both, date: { gt: day, lte: addDays(day, 21) }, status: "SCHEDULED" } }), 180],
    ]],
    ["Money", [
      ...["Cash", "InstaPay", "Vodafone Cash"].map((label): [string, Promise<number>, number] => [`paid by ${label}`, prisma.payment.count({ where: { ...here, methodLabelSnapshot: label } }), 50]),
      ["paid by the branch's own method", prisma.payment.count({ where: { ...here, methodLabelSnapshot: { notIn: ["Cash", "InstaPay", "Vodafone Cash"] } } }), 50],
      ["voids", prisma.payment.count({ where: { ...here, voided: true } }), 20], ["refunds", prisma.refund.count({ where: here }), 10],
      ["percent discounts", prisma.payment.count({ where: { ...here, discountKind: "PERCENT" } }), 20], ["fixed discounts", prisma.payment.count({ where: { ...here, discountKind: "FIXED" } }), 20],
      ["discounts of a whole session", prisma.payment.count({ where: { ...here, discountSource: "SESSION" } }), 20], ["split discounts", prisma.payment.count({ where: { ...here, discountCenterPartSnapshot: { gt: 0 }, discountTeacherPartSnapshot: { gt: 0 } } }), 10],
      ["discounts of the teacher alone", prisma.payment.count({ where: { ...here, discountSnapshot: { gt: 0 }, discountCenterPartSnapshot: 0 } }), 10], ["discounts of the branch alone", prisma.payment.count({ where: { ...here, discountSnapshot: { gt: 0 }, discountTeacherPartSnapshot: 0 } }), 10],
      ["corrected methods", prisma.methodCorrection.count({ where: here }), 10], ["payments recorded again under a new cut", prisma.payment.count({ where: { ...here, voidReason: "cutChanged" } }), 1],
      ["kinds of expenses", prisma.expense.groupBy({ by: ["categoryId"], where: here }).then((rows) => rows.length), 6], ["payouts", prisma.settlement.count({ where: here }), 400],
      ["payouts in two methods", prisma.settlementPart.count({ where: { ...here, position: 1 } }), 50], ["closed sessions not paid out", prisma.session.count({ where: { ...here, status: "COMPLETED", payments: { some: { voided: false } }, settlements: { none: {} } } }), 10],
    ]],
    ["Sessions", [
      ["revisions", prisma.session.count({ where: { ...here, kind: "REVISION" } }), 5], ["exam sessions", prisma.session.count({ where: { ...here, kind: "EXAM" } }), 2], ["one-time sessions", prisma.session.count({ where: { ...here, classGroupId: null } }), 4],
      ["cancelled", prisma.session.count({ where: { ...here, status: "CANCELLED" } }), 5], ["moved", prisma.session.count({ where: { ...here, rescheduledToId: { not: null } } }), 2], ["closed by the end of the day", prisma.session.count({ where: { ...here, closeMode: "AUTO", status: "COMPLETED" } }), 10],
      ["in two rooms", prisma.session.count({ where: { ...here, extraRooms: { some: {} } } }), 20], ["with no room", prisma.session.count({ where: { ...here, roomId: null } }), 1], ["holidays ahead", prisma.holiday.count({ where: { ...here, date: { gt: day } } }), 1],
      ["days with special hours", prisma.branchHoursException.count({ where: here }), 1], ["the fullest day of the next three weeks", fullest(prisma, maadi, day), 14],
      ["bookings waiting", prisma.sessionBooking.count({ where: { ...here, status: "PENDING" } }), 1], ["bookings confirmed", prisma.sessionBooking.count({ where: { ...here, status: "CONFIRMED" } }), 5],
    ]],
    ["Requests", [
      ...(["NEW_CLASS", "NEW_SESSION", "RESCHEDULE_SESSION", "CANCEL_SESSION", "END_CLASS", "BRING_STUDENTS"] as const).map((type): [string, Promise<number>, number] => [`waiting: ${type}`, prisma.changeRequest.count({ where: { ...here, type, status: "PENDING" } }), 1]),
      ["answered", prisma.changeRequest.count({ where: { ...here, status: { in: ["APPROVED", "DECLINED"] } } }), 3], ["a change waiting for the teacher", prisma.changeRequest.count({ where: { ...here, status: "AWAITING_TEACHER" } }), 1],
      ["students waiting for a place", prisma.reservation.count({ where: { ...here, status: "PENDING" } }), 5], ["requests to KayEdu's catalog", prisma.catalogRequest.count({ where: here }), 3],
    ]],
    ["Learning", [
      ["exams and homework", prisma.assessment.count({ where: { centerId: both } }), 20], ["open now", prisma.assessment.count({ where: { ...here, status: "PUBLISHED", OR: [{ windowStart: { lte: new Date() }, windowEnd: { gt: new Date() } }, { deadline: { gt: new Date() } }] } }), seededToday ? 3 : 0],
      ["results hidden", prisma.assessment.count({ where: { ...here, type: "EXAM", showScore: false, status: "PUBLISHED" } }), 1], ["a draft", prisma.assessment.count({ where: { ...here, status: "DRAFT" } }), 1],
      ["taken", prisma.assessmentAttempt.count({ where: { centerId: both } }), 120], ["essays waiting for a mark", prisma.assessmentAttempt.count({ where: { ...here, gradingStatus: "PENDING" } }), 5], ["essays marked", prisma.assessmentAttempt.count({ where: { ...here, gradingStatus: "GRADED" } }), 5],
      ["an exam on an exam session", prisma.assessment.count({ where: { ...here, examSessionId: { not: null } } }), 1],
      ...(["DONE", "PARTLY", "NOT_DONE"] as const).map((status): [string, Promise<number>, number] => [`notebook homework ${status}`, prisma.notebookHomeworkMark.count({ where: { ...here, status } }), 50]),
      ["required to enter", prisma.assessment.count({ where: { ...here, requiredToEnter: true } }), 2], ["let in anyway", prisma.sessionEntryDecision.count({ where: { ...here, outcome: "ALLOWED" } }), 1], ["not let in", prisma.sessionEntryDecision.count({ where: { ...here, outcome: "REFUSED" } }), 1],
    ]],
    ["People", [
      ["teachers with a rating", prisma.sessionRating.groupBy({ by: ["teacherId"], where: { session: { centerId: both } } }).then((rows) => rows.length), 18], ["parents linked", prisma.familyLink.count({ where: { status: "ACTIVE", parentUserId: { in: await linkedParents(prisma, both) } } }), 4],
      ["a student with a new number", prisma.studentNewNumber.count({ where: { centerId: heliopolis } }), 1], ["inactive students", prisma.studentProfile.count({ where: { ...here, active: false } }), 3], ["blocked students", prisma.studentBlock.count({ where: here }), 2],
      ["whoever was contacted", prisma.studentContact.count({ where: here }), 10], ["students with two parents or more numbers", prisma.studentProfile.count({ where: { ...here, parentAltPhone: { not: null } } }), 10],
    ]],
    ["Private students", [
      ["students still private", prisma.studentProfile.count({ where: { ...here, privateAt: { not: null } } }), 45], ["with an account of their own", prisma.studentProfile.count({ where: { ...here, privateAt: { not: null }, user: { authId: { not: null } } } }), 1],
      ["one who became the center's", prisma.teacherStudentContact.count({ where: { ...here, studentProfile: { privateAt: null } } }), 1], ["teachers who bring", prisma.membership.count({ where: { ...here, bringsPrivateStudents: true } }), 2],
    ]],
    ["Fast attendance", [
      ["names", prisma.sessionFastName.count({ where: here }), 10], ["sessions with names", prisma.sessionFastName.groupBy({ by: ["sessionId"], where: here }).then((rows) => rows.length), 3],
      ["paid, by more than one method", prisma.payment.groupBy({ by: ["methodLabelSnapshot"], where: { ...here, fastNameId: { not: null }, voided: false } }).then((rows) => rows.length), 2], ["voided", prisma.payment.count({ where: { ...here, fastNameId: { not: null }, voided: true } }), 1],
      ["not paid", prisma.sessionAttendee.count({ where: { ...here, fastNameId: { not: null }, payments: { none: {} } } }), 1],
    ]],
    ["Workbooks and codes", [
      ["workbooks", prisma.workbook.count({ where: { ...here, kind: "WORKBOOK" } }), 6], ["codes", prisma.workbook.count({ where: { ...here, kind: "CODE" } }), 1], ["sold at check-in", prisma.workbookSale.count({ where: { ...here, sessionId: { not: null } } }), 5],
      ["sold to a walk-in", prisma.workbookSale.count({ where: { ...here, studentProfileId: null } }), 3], ["paid ahead", prisma.workbookTeacherPayment.count({ where: { ...here, kind: "ADVANCE" } }), 1], ["paid out", prisma.workbookTeacherPayment.count({ where: { ...here, kind: "PAYOUT" } }), 2],
    ]],
    ["KayEdu's own", [
      ["months paid", prisma.platformPayment.count({ where: { organizationId, voidedAt: null } }), 4], ["a proof", prisma.platformPaymentProof.count({ where: { payment: { organizationId } } }), 1], ["yearly premium", prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "PlatformPayment" WHERE "teacherUserId" IS NOT NULL AND "voidedAt" IS NULL AND "periodTo" - "periodFrom" > 300`.then((rows) => Number(rows[0].n)), 1],
      ["days of code counts", prisma.phoneCodeDay.count(), 30], ["a center on its trial", prisma.center.count({ where: { slug: "step-ahead-giza" } }), 1], ["a change of Owner waiting", prisma.ownerChange.count({ where: { status: "PENDING" } }), 1],
    ]],
  ];
  for (const [group, items] of groups) {
    const found = await Promise.all(items.map(async ([what, count, least]) => ({ what, n: await count, least })));
    const short = found.filter((item) => item.n < item.least);
    check(`${group}: ${found.map((item) => `${item.what} ${item.n}`).join(", ")}`, short.length === 0, short.map((item) => `${item.what}: ${item.n}, wanted ${item.least}`).join(", "));
  }

  // Whatever the hour it was seeded: something over, something on, something to come. In a day's first two hours nothing can be over yet.
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: DEFAULT_TIMEZONE, hour: "2-digit", minute: "2-digit" }).format(moment);
  for (const [centerId, name] of [[maadi, "Maadi"], [heliopolis, "Heliopolis"]] as const) {
    const sessions = await prisma.session.findMany({ where: { centerId, date: day, status: { not: "CANCELLED" }, rescheduledToId: null }, select: { startTime: true, endTime: true } });
    const over = sessions.filter((session) => session.endTime <= clock).length;
    const coming = sessions.filter((session) => session.startTime > clock).length;
    const running = sessions.length - over - coming;
    check(`${name} on the day it was seeded, at ${clock}: ${over} finished, ${running} running, ${coming} to come`, (over > 0 || clock < "02:00") && coming > 0 && running > 0);
  }
}

async function linkedParents(prisma: PrismaClient, centerId: { in: string[] }): Promise<string[]> {
  const students = await prisma.studentProfile.findMany({ where: { centerId }, select: { userId: true } });
  return (await prisma.familyLink.findMany({ where: { studentUserId: { in: students.map((student) => student.userId) } }, select: { parentUserId: true } })).map((row) => row.parentUserId);
}

async function fullest(prisma: PrismaClient, centerId: string, day: Date): Promise<number> {
  const days = await prisma.session.groupBy({ by: ["date"], where: { centerId, date: { gt: day, lte: addDays(day, 21) }, status: "SCHEDULED" }, _count: { _all: true } });
  return Math.max(0, ...days.map((row) => row._count._all));
}
