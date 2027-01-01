/**
 * Fast attendance and Quick session — ADD8 (D-ADD8).
 *
 * Run with:  npm run check:fast-attendance
 *
 * People who came to one session and gave a name only. The promise this gate
 * guards first is money: a session with 10 students and 10 fast names is the
 * same, to the piastre, as one with 20 students, on the receipt, in Pay teacher,
 * Pay all, Analytics and the owner's file, whatever happened to a payment. Then:
 * the same list sent twice is added once, two desks agree, a closed session takes
 * no name, and a name is found nowhere a student is.
 *
 * It runs the app's own Server Actions and pages. Writes only its own branches
 * and people (`go3b-fast-attendance-check-*`) and removes them. The sessions are
 * the whole of today, because a page and an action have no clock to be given.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { Prisma, type PrismaClient } from "@prisma/client";

import { FAST_NAMES_PER_FORM, fastNameKey, fastNameProblem, fastNamesFrom, repeatedFastNames, tidyFastName } from "../lib/fast-name.ts";
import { PRESET_PERMISSIONS } from "../lib/assistant-catalog.ts";
import { discountTotals, methodCorrectionCount, moneyByMethod, refundTotals, revenueByTeacher, revenueTotals, studentCounts } from "../lib/db/analytics.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { centerExport } from "../lib/db/center-export.ts";
import { sessionDiscountStamp, setSessionDiscount } from "../lib/db/discounts.ts";
import { addFastNames, fastAttendanceTotals, listFastNames, removeFastName } from "../lib/db/fast-attendance.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { recordPayment, sessionReceiptFastNames, sessionReceiptStudents, sessionReceiptTotals, writePaymentRecordAudit } from "../lib/db/payments.ts";
import { changeSessionHours } from "../lib/db/session-hours.ts";
import { payTeacherForSession, payTeacherForSessions } from "../lib/db/settlements.ts";
import { isSupportReadOnlyMoneyError } from "../lib/db/support-sessions.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { addDays, dateKey, dayMarker, zonedClock } from "../lib/scheduling.ts";
import type { FastNameActionState } from "../lib/validation/fast-attendance.ts";
import { schoolAt } from "./lib/bug5-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { withFamilyWorld, type FamilyWorld } from "./lib/go3b-world.ts";
import { pageOutputs, type PageRequest } from "./lib/page-output.ts";
import { closeRealActions, form, realActions, signIn } from "./lib/real-actions.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();
/** The other desk: its own connections. */
const otherDesk = await gatePrisma({ sweepUsers: false });

const STEM = "fast-attendance-check";
const TZ = "Africa/Cairo";
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readSource(join(ROOT, path));
const json = (value: unknown) => JSON.stringify(value, (_, item: unknown) => (typeof item === "bigint" ? String(item) : item));
const same = (a: unknown, b: unknown) => json(a) === json(b);

const TODAY = zonedClock(new Date(), TZ).dayKey;
const day = (offset: number) => addDays(dayMarker(TODAY), offset);
const EVER = { from: null, to: null };

const FAST = "app/[locale]/(center)/reception/fast/actions.ts";
const DESK = "app/[locale]/(center)/reception/actions.ts";
const SESSION = "app/[locale]/(center)/sessions/actions.ts";
const METHOD = "app/[locale]/(center)/method-correction-actions.ts";

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) return void console.log(`  PASS  ${name}`);
  failures += 1;
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

type Said = Omit<FastNameActionState, "status"> & { status?: string; fieldErrors?: Record<string, string>; newSessionId?: string };
type Action = (state: object, data: FormData) => Promise<Said>;
const act = async (file: string, name: string, fields: Record<string, string | null | undefined>): Promise<Said> =>
  (await realActions<Record<string, Action>>(file))[name]!({}, form({ locale: "en", ...fields }));
const word = (said: Said) => said.error ?? said.status ?? json(said.fieldErrors ?? said);

// ── 1. The name ─────────────────────────────────────────────────────────────

function theName() {
  console.log("The name");
  const problems = ["A", "علي حسن", "Jean-Paul 2", "x".repeat(81), "12345", "01001234567 Ali", "ali@x.com", "Ali"].map((name) => fastNameProblem(name));
  check("one line of 2 to 80 characters with a letter in it, Arabic or English, and no phone or email", same(problems, ["nameTooShort", null, null, "nameTooLong", "nameNotAName", "nameHasContact", "nameHasContact", null]), json(problems));
  check("a pasted list: one name on each line, without its numbers, marks and empty lines", same(fastNamesFrom("1. Ali  Hassan\r\n\r\n٢) منى\n- Omar\n  Sara "), ["Ali Hassan", "منى", "Omar", "Sara"]) && tidyFastName("  Ali \n Hassan ") === "Ali Hassan");
  check("the same name twice in one session is what is asked about, however it is written", fastNameKey("Ahmed ALI") === fastNameKey("ahmed ali") && same(repeatedFastNames(["Ali", "Omar", "ali", "Sara"], ["SARA"]), ["ali", "Sara"]));
}

// ── A branch with a desk ────────────────────────────────────────────────────

async function desk(w: FamilyWorld, tag: string) {
  const s = await schoolAt(prisma, w, tag);
  const branch = s.at.id;
  await ensureDefaultPaymentMethods(prisma, branch);
  const [cash, instapay] = await listActivePaymentMethods(prisma, branch);
  const today = (minute: number, more: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
    s.session(s.mine.id, s.teacher.id, 0, { date: day(0), startTime: `00:0${minute}`, endTime: "23:59", ...more });
  const add = async (sessionId: string, names: string[], more: Record<string, string | null> = {}) => {
    const row = await prisma.session.findFirst({ where: { id: sessionId }, select: { discountSetAt: true } });
    const data = form({ locale: "en", sessionId, mutationId: randomUUID(), paymentMethodId: cash!.id, discountStamp: sessionDiscountStamp(row ?? { discountSetAt: null }), ...more });
    for (const name of names) data.append("name", name);
    return (await realActions<Record<string, Action>>(FAST)).addFastNamesAction!({}, data);
  };
  /** A student, checked in as the desk does and paid the same way. */
  const student = async (sessionId: string, name: string, methodId: string | null) => {
    const record = await s.student(name);
    await prisma.$transaction(async (tx) => {
      const row = await createAttendance(tx, { centerId: branch, sessionId, studentProfileId: record.id, enrollmentId: null, isDropIn: true, recordedBy: s.owner.id });
      if (!methodId) return;
      const { discountSetAt } = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
      const paid = await recordPayment(tx, branch, row.id, methodId, s.owner.id, { discount: { mode: "session", stamp: sessionDiscountStamp({ discountSetAt }) } });
      if (!paid.ok) throw new Error(`fixture: payment ${paid.error}`);
      await writePaymentRecordAudit(tx, branch, s.owner.id, paid.payment);
    });
  };
  /** Whoever it is, by the name typed: the attendance row and its payments, the newest first. */
  const who = async (sessionId: string, name: string) => {
    const row = await prisma.sessionAttendee.findFirstOrThrow({
      where: { sessionId, OR: [{ fastName: { name } }, { studentProfile: { firstName: name } }] },
      include: { payments: { orderBy: [{ recordedAt: "desc" }, { id: "desc" }] }, fastName: true },
    });
    return { ...row, payment: row.payments[0] };
  };
  return { ...s, record: s.student, branch, cash: cash!, instapay: instapay!, today, add, student, who };
}
type Desk = Awaited<ReturnType<typeof desk>>;

// ── 2. The money ────────────────────────────────────────────────────────────

/** Ten students, and ten more people: students too, or names only. Everything after that is the same, by the app's own actions. */
async function evening(d: Desk, fast: boolean) {
  signIn(d.owner.id, d.branch);
  const first = await d.today(0);
  const [second, third] = [await d.today(1), await d.today(2)];
  const more = async (sessionId: string, names: string[], methodId: string | null) => {
    if (fast) {
      const said = await d.add(sessionId, names, { paymentMethodId: methodId });
      if (said.status !== "added" || said.added !== names.length || said.paid !== (methodId ? names.length : 0)) throw new Error(`fixture: ${json(said)}`);
    } else for (const name of names) await d.student(sessionId, name, methodId);
  };
  for (let index = 1; index <= 10; index += 1) await d.student(first.id, `Student${index}`, d.cash.id);
  await more(first.id, ["Amira", "Bassem", "Camelia", "Dina"], d.cash.id);
  await more(first.id, ["Emad", "Farah"], d.instapay.id);
  await more(first.id, ["Gamal", "Hoda"], null);
  const discount = await setSessionDiscount(prisma, d.branch, first.id, { input: { kind: "FIXED", value: 2_000, bearer: "SPLIT", branchPart: 500 }, reason: "Gate" }, d.owner.id);
  if (!discount.ok) throw new Error(`fixture: discount ${discount.error}`);
  await more(first.id, ["Iman", "Karim"], d.cash.id);

  const answers = [
    // Paid later, with the session's discount, from the row's own menu.
    await act(SESSION, "recordPaymentAction", { sessionAttendeeId: (await d.who(first.id, "Gamal")).id, paymentMethodId: d.cash.id, discountStamp: sessionDiscountStamp(discount.session) }),
    await act(SESSION, "voidPaymentAction", { paymentId: (await d.who(first.id, "Amira")).payment!.id, reason: "By mistake" }),
    await act(SESSION, "refundPaymentAction", { paymentId: (await d.who(first.id, "Bassem")).payment!.id, paymentMethodId: d.cash.id, reason: "Went home" }),
    await act(METHOD, "correctPaymentMethodAction", { kind: "payment", id: (await d.who(first.id, "Camelia")).payment!.id, seen: "0", mutationId: randomUUID(), paidWith: json([{ method: d.instapay.id, amount: null }]), reason: "Wrong button" }),
  ].map(word);
  if (!same(answers, ["saved", "voided", "refunded", "corrected"])) check(`${fast ? "names" : "students"}: pay later, void, refund and another method all answer`, false, answers.join());

  // AA6: the branch's part changes while the session is open.
  const cut = await changeSessionHours(prisma, { centerId: d.branch, actorUserId: d.owner.id, mayVoidPayments: true }, first.id, { startTime: "00:00", endTime: "23:59", cut: { type: "FIXED", value: 4_000 } }, { locale: "en", confirmConflicts: true });
  if (!cut.ok) throw new Error(`fixture: cut ${cut.error}`);

  await d.student(second.id, "Lamia", d.cash.id);
  await more(second.id, ["Mazen", "Nour"], d.cash.id);
  await d.student(third.id, "Osama", d.cash.id);
  await more(third.id, ["Rana"], d.instapay.id);

  const fate = async (name: string) => (await d.who(first.id, name)).payments.map((row) => ({
    price: row.priceSnapshot, amount: row.amount, branch: row.centerShareSnapshot, teacher: row.teacherShareSnapshot, discount: row.discountSnapshot, method: row.methodLabelSnapshot, voided: row.voided, refunded: row.refunded,
  }));
  const people = Object.fromEntries(await Promise.all(["Amira", "Bassem", "Camelia", "Dina", "Emad", "Farah", "Gamal", "Hoda", "Iman", "Karim"].map(async (name) => [name, await fate(name)] as const)));
  const receipt = await sessionReceiptTotals(prisma, d.branch, first.id);
  const lines = [...(await sessionReceiptStudents(prisma, d.branch, first.id, false)).map((row) => ({ paid: row.paid, method: row.method })), ...(await sessionReceiptFastNames(prisma, d.branch, first.id)).map((row) => ({ paid: row.paid, method: row.method }))];

  const open = { ...receipt };
  const closed = [word(await act(SESSION, "endSessionAction", { sessionId: first.id })), word(await act(SESSION, "endSessionAction", { sessionId: second.id })), word(await act(SESSION, "endSessionAction", { sessionId: third.id }))];
  const one = await prisma.$transaction((tx) => payTeacherForSession(tx, d.branch, first.id, d.owner.id, { paidWith: [{ paymentMethodId: d.cash.id, amount: null }] }));
  const all = await prisma.$transaction((tx) => payTeacherForSessions(tx, d.branch, d.teacher.id, [second.id, third.id], d.owner.id, { paidWith: [{ paymentMethodId: d.instapay.id, amount: null }] }));
  // A wrong method can still be corrected on a closed session, and moves no total.
  const late = word(await act(METHOD, "correctPaymentMethodAction", { kind: "payment", id: (await d.who(first.id, "Dina")).payment!.id, seen: "0", mutationId: randomUUID(), paidWith: json([{ method: d.instapay.id, amount: null }]), reason: "Seen late" }));

  const [revenue, refunds, discounts, methods, corrected, byTeacher, names] = await Promise.all([
    revenueTotals(prisma, d.branch, EVER), refundTotals(prisma, d.branch, EVER), discountTotals(prisma, d.branch, EVER), moneyByMethod(prisma, d.branch, EVER, TZ), methodCorrectionCount(prisma, d.branch, EVER, TZ),
    revenueByTeacher(prisma, d.branch, EVER), fastAttendanceTotals(prisma, d.branch, EVER),
  ]);
  const book = await centerExport(prisma, { centerId: d.branch, locale: "en", timeZone: TZ, range: EVER, text: (key) => key });
  const sheets: Record<string, string> = {};
  for await (const sheet of book.sheets) for await (const page of sheet.pages) sheets[sheet.name] = `${sheets[sheet.name] ?? ""}${json(page)}\n`;
  return {
    first, names, sheets, closed, late,
    paidTeacher: { one: one.ok ? { total: one.settlement.totalAmount, claims: one.claimedPayments } : one, all: all.ok ? { total: all.total, sessions: all.settlements.map((row) => row.settlement.totalAmount), claims: all.settlements.map((row) => row.claimedPayments) } : all },
    people,
    receipt: open,
    lines: lines.map((line) => `${line.paid}/${line.method}`).sort(),
    analytics: { revenue, refunds, discounts, methods, corrected, byTeacher: byTeacher.map((row) => ({ ...row, teacherId: "" })) },
    file: book.totals,
  };
}

async function money(w: FamilyWorld) {
  console.log("\nTen students and ten names earn what twenty students earn");
  const [mixed, plain] = [await desk(w, "mixed"), await desk(w, "plain")];
  const [got, want] = [await evening(mixed, true), await evening(plain, false)];

  // By hand: 14 at 100.00 and 3 at 80.00; the branch takes 40.00, less its 5.00 of each discount.
  const { receipt } = got;
  check("the receipt, by hand: EGP 1,640.00 collected, 665.00 the branch, 975.00 the teacher", receipt.collected === 164_000 && receipt.centerShare === 66_500 && receipt.teacherShare === 97_500 && receipt.gross === 170_000 && receipt.discountCount === 3, json(receipt));
  // A student whose payment was voided or refunded reads "Not arrived"; a name stays, Not paid, until it is removed.
  const amounts = ({ presentCount, lateCount, notArrivedCount, unpaidCount, fastCount, ...rest }: typeof receipt) => ({ rest, students: presentCount + lateCount + notArrivedCount, notPaid: unpaidCount + notArrivedCount, fastCount });
  check("…and equal to the one with students only, figure by figure: only who is a student differs", same(amounts(receipt), { ...amounts(want.receipt), students: 10, fastCount: 10 }) && amounts(want.receipt).students === 20 && receipt.unpaidCount === 3, json([receipt, want.receipt]));
  check("each person's payments, one by one: paid, not paid, paid later, voided, refunded, another method, a discount, and the new cut on an open session", same(got.people, want.people) && got.people.Hoda!.length === 0 && got.people.Amira!.every((row) => row.voided) && got.people.Bassem!.some((row) => row.refunded) && got.people.Camelia![0]!.method === mixed.instapay.name && got.people.Iman![0]!.branch === 3_500, json([got.people, want.people]));
  check("the receipt's lines: the same amounts and methods, twenty of them", same(got.lines, want.lines) && got.lines.length === 20, json([got.lines, want.lines]));
  check("Pay teacher: the same total and the same number of payments", same(got.paidTeacher, want.paidTeacher) && "total" in got.paidTeacher.one && got.paidTeacher.one.total === 97_500 && "total" in got.paidTeacher.all && got.paidTeacher.all.total === 37_500, json([got.paidTeacher, want.paidTeacher]));
  check("Analytics: collected, shares, refunds, discounts, money by payment method and corrected methods", same(got.analytics, want.analytics) && got.analytics.revenue.collected === 214_000, json([got.analytics, want.analytics]));
  check("…and its one line is part of them: 13 people, and what they paid", got.names.people === 13 && got.names.collected === 94_000 && want.names.people === 0 && want.names.collected === 0, json([got.names, want.names]));
  check("the owner's file: every total", same(got.file, want.file), json([got.file, want.file]));
  const marked = (key: string) => (Object.entries(got.sheets).find(([name]) => name.includes(key))?.[1] ?? "").split("values.fastAttendance").length - 1;
  check("…and it marks the names in the attendance and payment sheets", marked("attendance") === 13 && marked("payments") > 13 && !Object.values(want.sheets).join().includes("values.fastAttendance"), json([marked("attendance"), marked("payments")]));
  check("the sessions closed, and a method is still corrected after that", same([got.closed, got.late], [["closed", "closed", "closed"], "corrected"]) && same([got.closed, got.late], [want.closed, want.late]), json([got.closed, got.late, want.closed, want.late]));

  signIn(mixed.owner.id, mixed.branch);
  const dina = await mixed.who(got.first.id, "Dina");
  const refused = [
    await mixed.add(got.first.id, ["Too late"]),
    await mixed.add(got.first.id, ["Too late"], { paymentMethodId: null }),
    await act(FAST, "renameFastNameAction", { fastNameId: dina.fastNameId, name: "Dina two" }),
    await act(FAST, "removeFastNameAction", { fastNameId: (await mixed.who(got.first.id, "Hoda")).fastNameId }),
  ].map(word);
  check("a closed session takes no new name, paid or not, and none is corrected or removed", refused.every((answer) => answer === "sessionClosed") && (await listFastNames(prisma, mixed.branch, got.first.id)).length === 10, refused.join());
}

// ── 3. The desk ─────────────────────────────────────────────────────────────

async function theDesk(w: FamilyWorld) {
  console.log("\nAt the desk");
  const [d, far] = [await desk(w, "desk"), await desk(w, "far")];
  signIn(d.owner.id, d.branch);
  const session = await d.today(0);
  const here = async (id = session.id) => (await listFastNames(prisma, d.branch, id)).map((row) => row.name);
  const rows = async () => json(await Promise.all([prisma.sessionFastName.count(), prisma.sessionAttendee.count({ where: { centerId: { in: [d.branch, far.branch] } } }), prisma.payment.count({ where: { centerId: { in: [d.branch, far.branch] } } })]));

  // The same list twice.
  const number = randomUUID();
  const twice = [await d.add(session.id, ["Ali", "منى"], { mutationId: number }), await d.add(session.id, ["Ali", "منى"], { mutationId: number })];
  const at = randomUUID();
  const direct = (db: PrismaClient, names: string[], formId: string, more: Partial<Parameters<typeof addFastNames>[1]> = {}) =>
    addFastNames(db, { centerId: d.branch, sessionId: session.id, formId, names, paymentMethodId: d.cash.id, sameNameOk: false, actorUserId: d.owner.id, ...more });
  const together = await Promise.all([direct(prisma, ["Omar", "Sara"], at), direct(otherDesk, ["Omar", "Sara"], at)]);
  check(
    "the same list sent twice, one after the other or at the same moment, is added and paid once",
    twice.every((said) => said.status === "added" && said.added === 2 && said.paid === 2) && together.every((said) => said.ok && said.added === 2 && said.paid === 2) && same(await here(), ["Ali", "منى", "Omar", "Sara"]) && (await prisma.payment.count({ where: { centerId: d.branch } })) === 4,
    json([twice, together, await here()]),
  );
  const other = await d.add(session.id, ["Somebody else"], { mutationId: number });
  check("a number that was used for other names adds nothing, and a form with no number is refused", word(other) === "formAlreadyUsed" && word(await d.add(session.id, ["Nobody"], { mutationId: null })) === "formOutdated" && (await here()).length === 4, word(other));

  // The same name.
  const asked = await d.add(session.id, ["Yara", "ALI", "Yara"]);
  const yes = await d.add(session.id, ["Yara", "ALI", "Yara"], { sameNameOk: "true" });
  check("the same name is asked about, not refused: nothing is saved until the desk answers", word(asked) === "sameName" && same(asked.sameNames, ["ALI", "Yara"]) && yes.status === "added" && (await here()).length === 7, json([asked, yes]));

  // Two people at the desk.
  const both = await Promise.all([direct(prisma, ["Hassan"], randomUUID()), direct(otherDesk, ["Hussein"], randomUUID())]);
  const one = await Promise.all([direct(prisma, ["Ziad"], randomUUID()), direct(otherDesk, ["ziad"], randomUUID())]);
  check("two people at the desk at once: both names are added, and of one name typed by both the second is asked", both.every((said) => said.ok) && one.filter((said) => said.ok).length === 1 && one.some((said) => !said.ok && said.error === "sameName"), json([both, one]));
  await d.add(session.id, ["Paid or gone"], { paymentMethodId: null });
  const race = await d.who(session.id, "Paid or gone");
  const [paid, gone] = await Promise.all([
    prisma.$transaction((tx) => recordPayment(tx, d.branch, race.id, d.cash.id, d.owner.id, { discount: { mode: "session" } })),
    removeFastName(otherDesk, { centerId: d.branch, fastNameId: race.fastNameId!, reason: null, actorUserId: d.owner.id }),
  ]);
  check("one takes the money while the other removes the name: only one of them wins", paid.ok !== gone.ok, json([paid, gone]));

  // A hundred names.
  const list = await d.today(1);
  const hundred = Array.from({ length: FAST_NAMES_PER_FORM }, (_, index) => `Person ${String(index + 1).padStart(3, "0")}`);
  const started = Date.now();
  const big = await d.add(list.id, hundred);
  const totals = await sessionReceiptTotals(prisma, d.branch, list.id);
  check(`100 names in one list (${Date.now() - started} ms): all there, in their order, each paid`, big.status === "added" && same(await here(list.id), hundred) && totals.collected === 1_000_000 && totals.centerShare === 250_000 && totals.fastCount === 100, json([big, totals]));
  const before = await rows();
  const refused = [await d.add(list.id, [...hundred, "One more"]), await d.add(list.id, ["Good name", "?"]), await d.add(list.id, ["Good name", "Second"], { paymentMethodId: far.cash.id })].map(word);
  check("101 names, a list with a bad line, or a method of another branch: nothing of the list is saved", same(refused, ["tooManyNames", "nameTooShort", "invalidMethod"]) && (await rows()) === before, refused.join());

  // By mistake: void the payment, then remove the name.
  const ali = await d.who(session.id, "Ali");
  const steps = [
    await act(FAST, "removeFastNameAction", { fastNameId: ali.fastNameId, reason: "Wrong session" }),
    await act(SESSION, "voidPaymentAction", { paymentId: ali.payment!.id, reason: "Wrong session" }),
    await act(FAST, "removeFastNameAction", { fastNameId: ali.fastNameId, reason: "Wrong session" }),
    await act(FAST, "removeFastNameAction", { fastNameId: ali.fastNameId, reason: "Wrong session" }),
  ].map(word);
  const after = await sessionReceiptTotals(prisma, d.branch, session.id);
  check("added by mistake: a paid name is not removed, a voided one is, once, and it no longer counts", same(steps, ["fastNamePaid", "voided", "removed", "notFound"]) && !(await here()).includes("Ali") && after.fastCount === (await here()).length && (await prisma.payment.count({ where: { id: ali.payment!.id, voided: true } })) === 1, json([steps, after.fastCount]));
  const omar = await d.who(session.id, "Omar");
  const renamed = [await act(FAST, "renameFastNameAction", { fastNameId: omar.fastNameId, name: "Sara" }), await act(FAST, "renameFastNameAction", { fastNameId: omar.fastNameId, name: "Omar Adel" })].map(word);
  check("a name is corrected, and asked about when it is there already", same(renamed, ["sameName", "renamed"]) && (await here()).includes("Omar Adel") && (await d.who(session.id, "Omar Adel")).payment!.id === omar.payment!.id, renamed.join());
  const audit = json(await prisma.auditLog.findMany({ where: { centerId: d.branch } }));
  check("the audit rows are there, and hold no name and no reason", ["fastName.rename", "fastName.remove", "payment.record", "payment.void"].every((action) => audit.includes(`"${action}"`)) && !/Omar|Wrong session|Person 0|Hassan/.test(audit));

  // Seats: over the room, it warns and never stops.
  const room = await prisma.room.create({ data: scopedData(d.branch, { name: `${w.run} room`, capacity: 3 }) });
  const small = await d.today(2, { roomId: room.id });
  const four = await d.add(small.id, ["Seat one", "Seat two", "Seat three", "Seat four"]);
  const [screen] = pageOutputs([{ file: "app/[locale]/(center)/reception/fast/page.tsx", userId: d.owner.id, search: { session: small.id } }]);
  check("they take a seat: a full room is said, and stops nobody", four.status === "added" && /over the room.{1,8}s capacity/.test(screen!.output), json([four, screen!.stopped]));

  // Who may.
  const reception = await w.person("desk-reception");
  await prisma.membership.create({ data: scopedData(d.branch, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "One" }) });
  const grant = (action: string, allowed: boolean) => prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: d.branch, role: "RECEPTIONIST", action } }, update: { allowed }, create: scopedData(d.branch, { role: "RECEPTIONIST" as const, action, allowed }) });
  for (const action of ["reception.use", "attendance.record", "payment.record", "session.view"]) await grant(action, true);
  await grant("attendance.correct", false);
  signIn(reception.id, d.branch);
  const may = word(await d.add(session.id, ["By the desk"]));
  const byDesk = await d.who(session.id, "By the desk");
  const mayNot = word(await act(FAST, "removeFastNameAction", { fastNameId: byDesk.fastNameId }));
  await grant("payment.record", false);
  const noMoney = [word(await d.add(session.id, ["No right"], { paymentMethodId: null })), word(await act(FAST, "renameFastNameAction", { fastNameId: byDesk.fastNameId, name: "No right" }))];
  await grant("payment.record", true);
  check("whoever checks in and takes payments may add; removing needs the right to correct attendance; without the right to take a payment, nothing", may === "added" && mayNot === "forbidden" && same(noMoney, ["forbidden", "forbidden"]), json([may, mayNot, noMoney]));

  // Another branch's session, by a direct call.
  const theirs = await far.today(0);
  signIn(far.owner.id, far.branch);
  await far.add(theirs.id, ["Theirs"]);
  const theirName = await far.who(theirs.id, "Theirs");
  signIn(d.owner.id, d.branch);
  const still = await rows();
  const outside = [
    await d.add(theirs.id, ["Outside"]), await d.add(theirs.id, ["Outside"], { paymentMethodId: null }),
    await act(FAST, "renameFastNameAction", { fastNameId: theirName.fastNameId, name: "Outside" }), await act(FAST, "removeFastNameAction", { fastNameId: theirName.fastNameId }),
    await act(SESSION, "voidPaymentAction", { paymentId: theirName.payment!.id, reason: "Outside" }),
  ].map(word);
  const lib = await direct(prisma, ["Outside"], randomUUID(), { sessionId: theirs.id });
  check("another branch's session and its names, by a direct call: not found, and nothing is written", outside.every((answer) => answer === "notFound") && !lib.ok && lib.error === "notFound" && (await rows()) === still && (await far.who(theirs.id, "Theirs")).payment!.voided === false, json([outside, lib]));
  const tomorrow = await d.today(3, { date: day(1) });
  check("a session of another day takes no name", word(await d.add(tomorrow.id, ["Early"])) === "sessionNotToday");

  // KayEdu in support mode.
  const admin = await w.person("admin");
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
  const support = await prisma.supportSession.create({ data: { centerId: d.branch, adminUserId: admin.id, reason: "Gate", endsAt: new Date(Date.now() + 3_600_000) } });
  signIn(admin.id, d.branch);
  const held = await prisma.payment.count({ where: { centerId: d.branch } });
  const asSupport = [word(await d.add(session.id, ["With money"])), word(await d.add(session.id, ["Without money"], { paymentMethodId: null }))];
  const database = await direct(prisma, ["Past the action"], randomUUID(), { actorUserId: admin.id }).then(() => null, (error: unknown) => error);
  check("KayEdu in support mode takes no money: refused by the action, and by the database if the action is passed by", same(asSupport, ["supportReadOnlyMoney", "added"]) && isSupportReadOnlyMoneyError(database) && (await prisma.payment.count({ where: { centerId: d.branch } })) === held && !(await here()).includes("Past the action"), json([asSupport, String(database)]));
  await prisma.supportSession.delete({ where: { id: support.id } });
  await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: false } });

  // Who a row is about, in the database.
  const [oneStudent, sara] = [await d.student(session.id, "Both", null).then(() => d.who(session.id, "Both")), await d.who(session.id, "Sara")];
  const broken = await Promise.all([
    prisma.$executeRaw`UPDATE "SessionAttendee" SET "fastNameId" = NULL WHERE "id" = ${sara.id}`,
    prisma.$executeRaw`UPDATE "SessionAttendee" SET "studentProfileId" = ${oneStudent.studentProfileId} WHERE "id" = ${sara.id}`,
    prisma.$executeRaw`UPDATE "SessionAttendee" SET "attendanceStatus" = 'LATE' WHERE "id" = ${sara.id}`,
    prisma.$executeRaw`UPDATE "Payment" SET "fastNameId" = NULL WHERE "id" = ${sara.payment!.id}`,
    prisma.$executeRaw`UPDATE "Payment" SET "studentProfileId" = ${oneStudent.studentProfileId} WHERE "id" = ${sara.payment!.id}`,
  ].map((write) => write.then(() => "written", (error: unknown) => (/_check/.test(String(error)) ? "check" : "refused"))));
  check("the database holds it: a row is a student's or a name's, exactly one, and a name is never Late", broken.every((answer) => answer !== "written") && broken.filter((answer) => answer === "check").length >= 4, broken.join());
}

// ── 4. Nowhere else ─────────────────────────────────────────────────────────

const C = "app/[locale]/(center)";
const T = "app/[locale]/(teacher)/teacher";

async function nowhere(w: FamilyWorld) {
  console.log("\nA name is on its session, and nowhere a student is");
  const d = await desk(w, "where");
  signIn(d.owner.id, d.branch);
  const lina = await d.record("Lina");
  await d.enrol(lina, d.mine.id);
  const past = await d.today(0);
  const session = await d.today(1);
  const oneOff = await d.today(2, { classGroupId: null, title: "Once", centerShareType: "FIXED", centerShareValue: 2_500, teacherId: d.colleague.id });

  // What a branch has, table by table, before and after three names.
  const tables = (await prisma.$queryRaw<{ name: string }[]>`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`).map((row) => row.name);
  const sizes = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM ${Prisma.raw(`"${table}"`)}`)[0]!.n)] as const)));
  const [before, students] = [await sizes(), await studentCounts(prisma, d.branch, EVER)];
  // Words nobody else here is called by.
  const NAMES = ["Zuhdiya Qandeel", "زهدية قنديل", "Wadood Barakat"];
  await d.add(past.id, NAMES);
  const after = await sizes();
  const grew = tables.filter((table) => after[table] !== before[table]);
  check("adding names writes a name, its attendance, its payment and the payment's audit row, and in no other table", same(grew.filter((table) => table !== "RateLimitBucket"), ["AuditLog", "Payment", "SessionAttendee", "SessionFastName"]) && same(await studentCounts(prisma, d.branch, EVER), students), grew.join());
  const holding: string[] = [];
  for (const table of tables) {
    const [row] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM ${Prisma.raw(`"${table}"`)} t WHERE to_jsonb(t)::text LIKE ANY (${["%Zuhdiya%", "%زهدية%", "%Wadood%"]})`;
    if (Number(row!.n) > 0) holding.push(table);
  }
  check("…and the name itself is in one table", same(holding, ["SessionFastName"]), holding.join());

  // The searches.
  const actions = await realActions<Record<string, (...args: string[]) => Promise<unknown[]>>>(DESK);
  const onSession = await realActions<Record<string, (...args: string[]) => Promise<unknown[]>>>(SESSION);
  const found = [await actions.searchStudentsForReceptionAction!("Zuhdiya"), await onSession.searchAddAttendeeCandidatesAction!(session.id, "Zuhdiya"), await actions.searchStudentsForReceptionAction!("Lina")];
  check("the desk's search and the session's find a student, and no fast name", same(found.map((list) => list.length), [0, 0, 1]), json(found));

  // The pages. The teacher has an assistant who sees the roster.
  await prisma.permissionGrant.create({ data: scopedData(d.branch, { role: "TEACHER" as const, action: "assessment.manage.own", allowed: true }) });
  const helper = await w.person("where-helper");
  await prisma.user.update({ where: { id: d.teacher.id }, data: { premiumUntil: new Date(Date.now() + 90 * 86_400_000) } });
  await prisma.teacherAssistant.create({ data: { teacherUserId: d.teacher.id, assistantUserId: helper.id, preset: "CO_TEACHER", grants: { create: PRESET_PERMISSIONS.CO_TEACHER.map((permission) => ({ permission })) } } });
  await d.add(oneOff.id, ["Zuhdiya of another teacher"]);
  const refundable = await d.who(past.id, "Wadood Barakat");
  await act(SESSION, "refundPaymentAction", { paymentId: refundable.payment!.id, paymentMethodId: d.cash.id, reason: "Gate" });

  const never: PageRequest[] = [
    { file: `${C}/students/page.tsx`, userId: d.owner.id }, { file: `${C}/students/page.tsx`, userId: d.owner.id, search: { q: "Zuhdiya" } }, { file: `${C}/students/page.tsx`, userId: d.owner.id, search: { class: d.mine.id } },
    { file: `${C}/reception/page.tsx`, userId: d.owner.id, search: { q: "Zuhdiya" } },
    { file: `${C}/follow-up/page.tsx`, userId: d.owner.id }, { file: `${C}/students/promote/page.tsx`, userId: d.owner.id, search: { class: d.mine.id } },
    { file: `${C}/classes/[id]/page.tsx`, userId: d.owner.id, params: { id: d.mine.id } }, { file: "app/[locale]/(print)/classes/[id]/report/page.tsx", userId: d.owner.id, params: { id: d.mine.id }, search: { range: "range", from: dateKey(day(-30)), to: TODAY } },
    { file: `${C}/approvals/page.tsx`, userId: d.owner.id }, { file: `${C}/dashboard/page.tsx`, userId: d.owner.id }, { file: `${C}/teachers/[id]/page.tsx`, userId: d.owner.id, params: { id: (await prisma.membership.findFirstOrThrow({ where: { centerId: d.branch, userId: d.teacher.id } })).id } },
    { file: `${T}/students/page.tsx`, userId: d.teacher.id }, { file: `${T}/students/page.tsx`, userId: d.teacher.id, search: { q: "Zuhdiya" } }, { file: `${T}/classes/[id]/page.tsx`, userId: d.teacher.id, params: { id: d.mine.id } }, { file: `${T}/assessments/page.tsx`, userId: d.teacher.id },
    { file: "app/[locale]/notifications/page.tsx", userId: d.teacher.id },
    { file: `${C}/analytics/page.tsx`, userId: d.owner.id },
  ];
  const seen: PageRequest[] = [
    { file: `${C}/sessions/[id]/page.tsx`, userId: d.owner.id, params: { id: past.id } }, { file: `${C}/reception/fast/page.tsx`, userId: d.owner.id, search: { session: past.id } }, { file: "app/[locale]/(print)/sessions/[id]/print/page.tsx", userId: d.owner.id, params: { id: past.id } },
    { file: `${T}/sessions/[id]/page.tsx`, userId: d.teacher.id, params: { id: past.id } }, { file: "app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx", userId: helper.id, params: { teacherId: d.teacher.id, id: d.mine.id } },
  ];
  const others: PageRequest[] = [
    { file: `${T}/sessions/[id]/page.tsx`, userId: d.colleague.id, params: { id: past.id } }, { file: `${T}/sessions/[id]/page.tsx`, userId: d.teacher.id, params: { id: oneOff.id } }, { file: `${C}/sessions/[id]/page.tsx`, userId: d.teacher.id, params: { id: past.id } }, { file: `${C}/reception/fast/page.tsx`, userId: d.teacher.id, search: { session: past.id } },
  ];
  const sent = pageOutputs([...never, ...seen, ...others]);
  const label = (page: PageRequest) => `${page.file.replace("app/[locale]/", "")} ${json(page.search ?? {})}`;
  // A page that was asked for the name repeats it in its own search box: the family name is not in the question.
  const has = (output: string) => /Qandeel|زهدية|Wadood/.test(output);
  const leaks = never.filter((_, index) => has(sent[index]!.output));
  const shut = [...never, ...seen].filter((_, index) => sent[index]!.stopped.length > 0);
  check(`the ${never.length} pages of students, classes, follow-up, promotion, reports, approvals and counts say no name`, leaks.length === 0 && shut.length === 0, `${leaks.map(label).join(" | ")} shut: ${shut.map((page) => `${label(page)} ${sent[[...never, ...seen].indexOf(page)]!.stopped.join()}`).join(" | ")}`);
  check("…while Analytics has the one line", sent[never.length - 1]!.output.includes("Fast attendance: 4 people"), sent[never.length - 1]!.output.match(/Fast attendance.{0,60}/)?.[0]);
  const blind = seen.filter((_, index) => !has(sent[never.length + index]!.output));
  check("the session's page, its print, Fast attendance, its teacher and his assistant see them", blind.length === 0, blind.map(label).join(" | "));
  const wrong = others.filter((_, index) => has(sent[never.length + seen.length + index]!.output) || sent[never.length + seen.length + index]!.output.includes("Zuhdiya of another"));
  check("no other teacher does, and no teacher opens the desk's pages", wrong.length === 0, wrong.map(label).join(" | "));

  // From last time: the class's session before this one, and only that one.
  const [next] = pageOutputs([{ file: `${C}/reception/fast/page.tsx`, userId: d.owner.id, search: { session: session.id } }]);
  const linked = await prisma.sessionFastName.count({ where: { sessionId: session.id } });
  await d.add(session.id, [NAMES[0]!]);
  const again = await prisma.sessionFastName.findMany({ where: { centerId: d.branch, name: NAMES[0]! } });
  check("the next session is offered last time's names, saves none by itself, and a name added again is a new row", has(next!.output) && !next!.output.includes("of another teacher") && linked === 0 && again.length === 2 && again[0]!.id !== again[1]!.id, json([next!.stopped, linked, again.length]));
}

// ── 5. Quick session ────────────────────────────────────────────────────────

async function quick(w: FamilyWorld) {
  console.log("\nQuick session");
  const d = await desk(w, "quick");
  signIn(d.owner.id, d.branch);
  const room = await prisma.room.create({ data: scopedData(d.branch, { name: `${w.run} hall`, capacity: 40 }) });
  const make = (more: Record<string, string | null> = {}) =>
    act(SESSION, "createQuickSessionAction", { teacherMode: "existing", teacherId: d.teacher.id, roomId: room.id, startTime: "10:00", lengthMinutes: "120", title: "One-time session", price: "100", centerShareType: "FIXED", shareValue: "25", ...more });
  const teachers = () => prisma.membership.count({ where: { centerId: d.branch, role: "TEACHER" } });
  const newTeacher = { teacherMode: "new", teacherId: null, firstName: "Walid", lastName: "Fathy", firstNameAr: "وليد", lastNameAr: "فتحي" };

  const first = await make();
  const made = await prisma.session.findUniqueOrThrow({ where: { id: first.newSessionId ?? "" } });
  check("a teacher here, a room, a start, a length, a price and the branch's part: a one-time session of today", first.status === "created" && made.classGroupId === null && dateKey(made.date) === TODAY && made.startTime === "10:00" && made.endTime === "12:00" && made.priceSnapshot === 10_000 && made.centerShareValue === 2_500, json(first));
  const busy = await make({ startTime: "11:00" });
  const count = await teachers();
  const roomBusy = await make({ ...newTeacher, startTime: "11:00" });
  check("the usual warnings stay: a busy teacher or room asks first, and a session that is not saved adds no teacher", busy.error !== undefined && roomBusy.error !== undefined && busy.status !== "created" && roomBusy.status !== "created" && (await teachers()) === count, json([busy, roomBusy]).slice(0, 300));
  check("…and saves when the desk says yes", (await make({ startTime: "11:00", confirmConflicts: "true" })).status === "created");
  const midnight = word(await make({ startTime: "23:00" }));
  check("it never runs past midnight", midnight.includes("quickPastMidnight"), midnight);

  // From 00:00, so that it has begun whatever the hour of this run: a session ends only after its start.
  const walid = await make({ ...newTeacher, startTime: "00:00" });
  const theirs = await prisma.session.findUniqueOrThrow({ where: { id: walid.newSessionId ?? "" }, include: { teacher: true } });
  const member = await prisma.membership.findFirstOrThrow({ where: { centerId: d.branch, userId: theirs.teacherId } });
  check("a new teacher by name only: an ordinary teacher with no phone, no email and no login", walid.status === "created" && member.role === "TEACHER" && member.firstNameAr === "وليد" && !member.phone && !member.email && !theirs.teacher.phone && !theirs.teacher.email && !theirs.teacher.authId, json([walid, member]));
  const names = await d.add(theirs.id, ["Guest one", "Guest two"]);
  await act(SESSION, "endSessionAction", { sessionId: theirs.id });
  const paid = await prisma.$transaction((tx) => payTeacherForSession(tx, d.branch, theirs.id, d.owner.id, { paidWith: [{ paymentMethodId: d.cash.id, amount: null }] }));
  check("…whose names are taken and who is paid like any teacher", names.status === "added" && paid.ok && paid.settlement.totalAmount === 15_000 && paid.settlement.status === "PAID", json(paid));

  const reception = await w.person("quick-reception");
  await prisma.membership.create({ data: scopedData(d.branch, { userId: reception.id, role: "RECEPTIONIST", joinedAt: new Date(), firstName: "Desk", lastName: "Two" }) });
  await prisma.permissionGrant.createMany({ data: ["reception.use", "attendance.record", "payment.record", "session.view", "session.manage"].map((action) => scopedData(d.branch, { role: "RECEPTIONIST" as const, action, allowed: true })), skipDuplicates: true });
  await prisma.permissionGrant.updateMany({ where: { centerId: d.branch, role: "RECEPTIONIST", action: "session.manage" }, data: { allowed: true } });
  await prisma.permissionGrant.upsert({ where: { centerId_role_action: { centerId: d.branch, role: "RECEPTIONIST", action: "teacher.manage" } }, update: { allowed: false }, create: scopedData(d.branch, { role: "RECEPTIONIST" as const, action: "teacher.manage", allowed: false }) });
  signIn(reception.id, d.branch);
  const noTeacher = word(await make({ ...newTeacher, startTime: "17:00" }));
  await prisma.permissionGrant.updateMany({ where: { centerId: d.branch, role: "RECEPTIONIST", action: "session.manage" }, data: { allowed: false } });
  check("a new teacher needs the right to add teachers, and a quick session the right to create sessions", noTeacher === "forbidden" && word(await make({ startTime: "17:00" })) === "forbidden", noTeacher);
}

// ── 6. How it is built ──────────────────────────────────────────────────────

function built() {
  console.log("\nHow it is built");
  const writer = read("lib/db/fast-attendance.ts");
  check("no second way to record money: every payment goes through recordPayment", /recordPayment\(tx, centerId/.test(writer) && !/payment\.(create|update)|priceSnapshot|centerShare/.test(writer.replace(/\/\*[\s\S]*?\*\//g, "")));
  const migration = read("prisma/migrations/20270115090000_add8_fast_attendance/migration.sql").replace(/^--.*$/gm, "");
  check(
    "the migration only adds: no row changed, nothing dropped but a foreign key it puts back, a CHECK for each column that may be empty, the new table closed to the public roles",
    migration.includes('ALTER TABLE "SessionFastName" ENABLE ROW LEVEL SECURITY') && !/DROP (TABLE|COLUMN|INDEX|TYPE)|\bUPDATE "|DELETE FROM|TRUNCATE/.test(migration.replaceAll("ON UPDATE", "")) && ["SessionAttendee_who_check", "Payment_who_check"].every((name) => migration.includes(name)) && (migration.match(/DROP CONSTRAINT/g) ?? []).length === 1 && migration.includes('ADD CONSTRAINT "SessionAttendee_studentProfileId_fkey"'),
  );
  check("CI runs this gate", read(".github/workflows/ci.yml").includes("npm run check:fast-attendance"));
}

try {
  theName();
  built();
  await withFamilyWorld(prisma, STEM, async (w) => {
    // One part that breaks does not hide the answers of the others.
    for (const part of [money, theDesk, nowhere, quick]) {
      await part(w).catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? "") : String(error)));
    }
    // Before the world is removed: a student's page opened by nobody's login left no session of KayEdu behind.
    await prisma.supportSession.deleteMany({ where: { reason: "Gate", center: { slug: { startsWith: w.run } } } });
  });
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await closeRealActions();
  await otherDesk.$disconnect();
  await prisma.$disconnect();
}

console.log(failures === 0 ? "\nAll fast attendance checks passed." : `\n${failures} fast attendance check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
