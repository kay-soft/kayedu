/**
 * Data export check (GO4, OD-4, D-GO4) — an Owner's copy of one branch.
 *
 *   npm run check:export
 *
 * Runs the production functions — `lib/db/center-export.ts` over
 * `lib/xlsx-stream.ts` — and reads the file back with ExcelJS, a reader that
 * shares no code with the writer:
 *
 * 1. **The file**: opens, holds every sheet, both languages, right-to-left.
 * 2. **Isolation**: nothing of another branch, not even its view of a person
 *    both know; nothing that says who has an account.
 * 3. **Left out**: codes, pictures, exams, the audit trail.
 * 4. **Formulas**: no cell can run, whatever was typed.
 * 5. **Money**: every total equals Analytics' own functions for the same
 *    period and for all of it, whatever the page size.
 * 6. **Who**: the Owner only, never a matrix cell, never support mode; the
 *    password, then the limits, then the audit row, then the first byte.
 * 7. **Memory**: rows are read only as fast as the file is taken.
 * 8. **How it was paid (BUG1)**: each payout's method and parts, and the money
 *    by method, equal to Analytics' own table.
 *
 * Needs a reachable database and cleans up after itself.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import ExcelJS from "exceljs";

import { canInContext, can, editableActionsFor, MATRIX_ROLES, PERMISSIONS, type PermissionGrants } from "../lib/auth/permissions.ts";
import { FIVE_YEAR_AUDIT_ACTIONS } from "../lib/audit-retention.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { discountTotals, expenseTotals, refundTotals, revenueTotals, workbookSalesTotals, type DateRange } from "../lib/db/analytics.ts";
import { centerExport, recordExport, spendExportBudget } from "../lib/db/center-export.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { recordPayment, voidPayment, type PaymentDiscountChoice } from "../lib/db/payments.ts";
import { refundPayment } from "../lib/db/refunds.ts";
import { payTeacherForSession } from "../lib/db/settlements.ts";
import { scopedData } from "../lib/db/tenant-scope.ts";
import { createWorkbook, recordStockMovement, sellWorkbook, voidWorkbookSale } from "../lib/db/workbooks.ts";
import { LIMITS } from "../lib/limits.ts";
import { centerExportSchema, EXPORT_ERRORS } from "../lib/validation/center-export.ts";
import { safeCellText, xlsxStream, type XlsxCell, type XlsxSheet } from "../lib/xlsx-stream.ts";
import { isWholeZip } from "../lib/zip-end.ts";
import ar from "../messages/ar.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import { exportMethodCases } from "./lib/bug1-cases.ts";
import { correctedExportCases } from "./lib/bug1b-cases.ts";
import { exportHidesKayEduCase } from "./lib/bug4-cases.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { readSource } from "./lib/source.ts";

const prisma = await gatePrisma();

const SLUGS = ["export-check-a", "export-check-b"];
const TZ = "Africa/Cairo";
const ALL: DateRange = { from: null, to: null };
const FEB: DateRange = { from: new Date("2026-02-01T00:00:00Z"), to: new Date("2026-02-28T00:00:00Z") };
const JAN_15 = new Date("2026-01-15T00:00:00Z");
const FEB_1 = new Date("2026-02-01T00:00:00Z");
const FEB_28 = new Date("2026-02-28T00:00:00Z");
const FORMULA = "=HYPERLINK(\"http://evil.example\",\"x\")";

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  await prisma.workbookSale.deleteMany({ where: { center: { slug: { in: SLUGS } } } });
  const owners = await prisma.user.findMany({ where: { email: { startsWith: "export-check-" } }, select: { id: true } });
  await prisma.rateLimitBucket.deleteMany({
    where: { OR: [{ key: { startsWith: "dataExportPerCenter:export-check" } }, { key: { in: owners.map((row) => `dataExportPerUser:${row.id}`) } }] },
  });
  await prisma.center.deleteMany({ where: { slug: { in: SLUGS } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: "export-check-" } } });
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: "Export-Check" } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: "Export-Check" } } });
}

// ── The file, as a person's spreadsheet sees it ─────────────────────────────

type Tree = { [key: string]: string | Tree };
const texts = { en: en.DataExportFile as Tree, ar: ar.DataExportFile as Tree };
const missing = new Set<string>();
function text(locale: "ar" | "en") {
  return (key: string): string => {
    const found = key.split(".").reduce<string | Tree | undefined>((node, part) => (typeof node === "object" ? node[part] : undefined), texts[locale]);
    if (typeof found === "string") return found;
    missing.add(`${locale}:${key}`);
    return key;
  };
}

async function bytesOf(file: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of file) chunks.push(chunk);
  return Buffer.concat(chunks);
}

type Table = { headers: string[]; rows: ExcelJS.CellValue[][] };
type Book = { bytes: Buffer; sheets: Map<string, Table>; rightToLeft: boolean; totals: Awaited<ReturnType<typeof centerExport>>["totals"]; types: Set<ExcelJS.ValueType> };

async function readBook(bytes: Buffer): Promise<Omit<Book, "totals">> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const types = new Set<ExcelJS.ValueType>();
  const sheets = new Map<string, Table>();
  for (const sheet of book.worksheets) {
    const rows: ExcelJS.CellValue[][] = [];
    const width = sheet.getRow(1).cellCount;
    sheet.eachRow((row) => {
      rows.push(Array.from({ length: width }, (_, index) => {
        const cell = row.getCell(index + 1);
        types.add(cell.type);
        return cell.value;
      }));
    });
    sheets.set(sheet.name, { headers: (rows.shift() ?? []).map(String), rows });
  }
  return { bytes, sheets, types, rightToLeft: book.worksheets.every((sheet) => sheet.views[0]?.rightToLeft === true) };
}

async function exportBook(centerId: string, locale: "ar" | "en", range: DateRange, pageSize?: number): Promise<Book> {
  const { sheets, totals } = await centerExport(prisma, { centerId, locale, timeZone: TZ, range, text: text(locale), pageSize });
  return { ...(await readBook(await bytesOf(xlsxStream(sheets, { rightToLeft: locale === "ar" })))), totals };
}

const everything = (book: Pick<Book, "sheets">): string => JSON.stringify([...book.sheets.values()]);
const table = (book: Book, key: string, locale: "ar" | "en" = "en"): Table => book.sheets.get(text(locale)(`sheets.${key}`)) ?? { headers: [], rows: [] };
function column(sheet: Table, key: string, locale: "ar" | "en" = "en"): ExcelJS.CellValue[] {
  const index = sheet.headers.indexOf(text(locale)(`columns.${key}`));
  return index < 0 ? [] : sheet.rows.map((row) => row[index]);
}
const piastres = (values: ExcelJS.CellValue[]): number => values.reduce<number>((sum, value) => sum + (typeof value === "number" ? Math.round(value * 100) : 0), 0);

// ── Fixtures ────────────────────────────────────────────────────────────────

async function person(name: string) {
  return prisma.user.create({ data: { firstName: "Account", lastName: name, firstNameAr: "حساب", lastNameAr: name, email: `export-check-${name}@kayedu.test`, locale: "en" } });
}

async function branch(slug: string, name: string) {
  const center = await prisma.center.create({ data: { slug, name, organization: { create: { name } } } });
  await ensureDefaultPaymentMethods(prisma, center.id);
  const [method] = await listActivePaymentMethods(prisma, center.id);
  return { id: center.id, methodId: method.id };
}

async function member(centerId: string, userId: string, role: "OWNER" | "TEACHER", local: { firstName: string; lastName: string; phone: string }) {
  await prisma.membership.create({ data: scopedData(centerId, { userId, role, ...local, joinedAt: JAN_15 }) });
}

async function main() {
  await cleanup();

  // ── Who may take it (no database needed) ──────────────────────────────────
  console.log("Who");
  const open = Object.fromEntries(PERMISSIONS.map((permission) => [permission, true])) as PermissionGrants;
  check("the Owner holds it with no stored row", can("OWNER", "center.data.export", {}));
  for (const role of [...MATRIX_ROLES, "STUDENT", "PARENT", "PLATFORM_ADMIN"] as const) {
    check(`${role} never holds it, with every cell of the matrix open`, !can(role, "center.data.export", open));
  }
  check("it is never a cell of the matrix", MATRIX_ROLES.every((role) => !editableActionsFor(role).includes("center.data.export")));
  check("an experience the person holds no role for grants nothing", !canInContext({ experienceDenied: true, role: "OWNER", grants: open }, "center.data.export"));

  const route = readSource("app/api/center-export/route.ts");
  const post = route.slice(route.indexOf("export async function POST"));
  const steps = [
    "isSameOriginRequest(", "getCurrentUser()", 'getTenantContext("center")', "requireBranchScope(ctx)", "moneyReadOnly(ctx)", '"center.data.export"',
    "readBodyWithin(", "centerExportSchema.safeParse", "verifyCurrentPassword(", "spendExportBudget(", "centerExport(", "await recordExport(", "xlsxStream(",
  ];
  const places = steps.map((step) => post.indexOf(step));
  check(
    "the route asks in order: origin, sign-in, branch, support mode, Owner, password, limits, audit row, and only then sends a byte",
    places.every((place, index) => place > -1 && (index === 0 || place > places[index - 1])),
    JSON.stringify(steps.filter((_, index) => places[index] < 0 || (index > 0 && places[index] <= places[index - 1]))),
  );
  check("the branch comes from the session, never from the request", /centerId: ctx\.center\.id/.test(post) && !/data\.centerId|json\.centerId|searchParams/.test(post));
  check("the route is a POST only (a link cannot start it)", !/export (async )?function (GET|PUT|HEAD)|export const (GET|PUT|HEAD)/.test(route));
  check("nothing about the export is cached", (route.match(/"cache-control": "no-store"/g) ?? []).length === 2);
  check("the route never logs the password, the body or an error's message", !/console\.\w+\([^)]*(password|body|json|\.message)/.test(route));
  const page = readSource("app/[locale]/(center)/settings/export/page.tsx");
  check(
    "the page refuses support mode, then everyone but the Owner",
    page.indexOf("moneyReadOnly(ctx)") > 0 && page.indexOf("moneyReadOnly(ctx)") < page.indexOf('requirePermission(ctx, "center.data.export")'),
  );
  check("every refusal of the route has its words in both languages", EXPORT_ERRORS.every((key) => key in en.DataExport.errors && key in ar.DataExport.errors));
  check("both limits are protective ones, small by default", LIMITS.dataExportPerUser.floor && LIMITS.dataExportPerCenter.floor && LIMITS.dataExportPerUser.default <= 5 && LIMITS.dataExportPerCenter.default <= 10);
  check("the audit row is kept 5 years", FIVE_YEAR_AUDIT_ACTIONS.includes("center.data.export"));

  const good = centerExportSchema.safeParse({ password: "x", locale: "ar", from: "2026-02-01", to: "" });
  check("a period with one edge is read as days", good.success && good.data.from?.toISOString() === "2026-02-01T00:00:00.000Z" && good.data.to === null);
  for (const [why, bad] of [
    ["no password", { password: "", from: "", to: "" }],
    ["a day that does not exist", { password: "x", from: "2026-02-31", to: "" }],
    ["an end before the start", { password: "x", from: "2026-02-10", to: "2026-02-01" }],
    ["a password that is not text", { password: { $ne: "" } }],
    ["nothing at all", null],
  ] as const) check(`refused: ${why}`, !centerExportSchema.safeParse(bad).success);

  // ── The writer, on its own ────────────────────────────────────────────────
  console.log("\nCells and pieces");
  const nasty = ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", " =1+1", "\t=1+1", "\r\n=1", "=HYPERLINK(\"http://x\")"];
  check("a text that starts like a formula gets an apostrophe", nasty.every((value) => safeCellText(value).startsWith("'")), nasty.map(safeCellText).join(" | "));
  check("a stored phone and plain words stay as they are", ["+201000000000", "Ahmed", "3-4", "a=b", "أحمد"].every((value) => safeCellText(value) === value));
  const one = (name: string, pages: XlsxCell[][][]): XlsxSheet => ({ name, headers: ["=head", "b"], pages: (async function* () { yield* pages; })() });
  const odd = "a<b>&\"' \u0000\u0007 é 😀 سلام\nline";
  const small = await readBook(await bytesOf(xlsxStream([one("S:1/2", [[[{ kind: "text", value: FORMULA }, { kind: "text", value: odd }]], [], [[{ kind: "money", piastres: 1999 }, null]]])], { rightToLeft: true })));
  const first = [...small.sheets.values()][0];
  check("ExcelJS opens the file, and no cell in it is a formula", !small.types.has(ExcelJS.ValueType.Formula) && first.rows.length === 2);
  check("a formula typed as a name is text, its header too", first.rows[0][0] === `'${FORMULA}` && first.headers[0] === "'=head");
  check("letters, signs, emoji, Arabic and new lines survive; control characters do not", first.rows[0][1] === "a<b>&\"'  é 😀 سلام\nline", JSON.stringify(first.rows[0][1]));
  check("money is shown in pounds from whole piastres", first.rows[1][0] === 19.99);
  const long = await readBook(await bytesOf(xlsxStream([one("Long", [Array.from({ length: 7 }, (_, i): XlsxCell[] => [{ kind: "number", value: i }])])], { rightToLeft: false, maxRows: 4 })));
  check("a sheet over Excel's limit goes on in a second one, losing no row", JSON.stringify([...long.sheets].map(([name, sheet]) => [name, sheet.rows.length])) === '[["Long",3],["Long (2)",3],["Long (3)",1]]', JSON.stringify([...long.sheets.keys()]));

  let asked = 0;
  const PAGES = 400;
  const wide = (page: number): XlsxCell[][] => Array.from({ length: 500 }, (_, i) => Array.from({ length: 10 }, (_, c) => ({ kind: "text" as const, value: `r${(page * 7919 + i * 104729 + c * 1299709) % 1_000_003}` })));
  const big = xlsxStream([{ name: "Big", headers: ["a"], pages: (async function* () { for (; asked < PAGES; ) { asked += 1; yield wide(asked); } })() }], { rightToLeft: false });
  for (let i = 0; i < 3; i += 1) await big.next();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const askedByStalledReader = asked;
  check("a reader that stops stops the reading of rows", askedByStalledReader < 15, `${askedByStalledReader} pages of ${PAGES}`);
  // What is still held, not what the garbage collector has yet to sweep: that part differs from run to run.
  setFlagsFromString("--expose_gc");
  const collect = runInNewContext("gc") as () => void;
  const held = () => {
    collect();
    const { heapUsed, external } = process.memoryUsage();
    return heapUsed + external;
  };
  const before = held();
  let peak = before;
  let size = 0;
  let next = 0;
  for await (const chunk of big) {
    size += chunk.length;
    if (size < next) continue;
    next = size + 500_000;
    peak = Math.max(peak, held());
  }
  check(`200,000 rows leave in pieces: under 30 MB more held in memory (${Math.round((peak - before) / 1_048_576)} MB for a ${Math.round(size / 1_048_576)} MB file)`, asked === PAGES && peak - before < 30 * 1_048_576);

  const failing = xlsxStream([{ name: "F", headers: ["a"], pages: (async function* () { yield wide(1); throw new Error("database gone"); })() }], { rightToLeft: false });
  const cut: Uint8Array[] = [];
  const thrown = await (async () => { for await (const chunk of failing) cut.push(chunk); return null; })().catch((error: unknown) => error);
  check("a file whose rows stop half-way throws and is not taken for a whole one", thrown instanceof Error && !(await isWholeZip(new Blob([Buffer.concat(cut)]))));
  check("a whole one is", await isWholeZip(new Blob([new Uint8Array(small.bytes)])));

  // ── Two branches that share people ────────────────────────────────────────
  console.log("\nOne branch's own records");
  const [a, b] = [await branch(SLUGS[0], "Export-Check A"), await branch(SLUGS[1], "Export-Check B")];
  const [owner, teacher, shared, second, outsider] = await Promise.all(["owner", "teacher", "shared", "second", "outsider"].map(person));
  await member(a.id, owner.id, "OWNER", { firstName: "Olaowner", lastName: "Aside", phone: "+201000000001" });
  await member(a.id, teacher.id, "TEACHER", { firstName: "Tarekaside", lastName: "A", phone: "+201000000002" });
  await member(b.id, teacher.id, "TEACHER", { firstName: "Tarekbside", lastName: "B", phone: "+201000000003" });
  const subject = await prisma.catalogSubject.create({ data: { nameAr: "Export-Check مادة", nameEn: "Export-Check Subject" } });
  const grade = await prisma.catalogGrade.create({ data: { nameAr: "Export-Check صف", nameEn: "Export-Check Grade" } });
  const student = (centerId: string, userId: string, code: string, local: object) =>
    prisma.studentProfile.create({ data: scopedData(centerId, { userId, studentCode: code, gradeId: grade.id, ...local }) });
  const sharedAtA = await student(a.id, shared.id, "EXA1", {
    firstName: FORMULA, lastName: "Aside", firstNameAr: "سارة", lastNameAr: "الفرع", phone: "+201000000011", email: "sara.aside@kayedu.test",
    parentFirstName: "Parentaside", parentPhone: "+201000000012", photoUrl: "photosecret/a.jpg",
  });
  await student(b.id, shared.id, "EXB1", { firstName: "Sarabside", lastName: "B", phone: "+201000000021", parentFirstName: "Parentbside", parentPhone: "+201000000022" });
  const secondAtA = await student(a.id, second.id, "EXA2", { firstName: "Second", lastName: "Student" });
  const onlyB = await student(b.id, outsider.id, "EXB2", { firstName: "Onlyatbside", lastName: "B" });
  await prisma.user.update({ where: { id: shared.id }, data: { authId: `export-check-auth-${shared.id}`, phone: "+201000000099" } });

  const klass = (centerId: string, share: number) =>
    prisma.classGroup.create({
      data: scopedData(centerId, {
        teacherId: teacher.id, subjectId: subject.id, gradeId: grade.id, price: 12_345, centerShareType: "PERCENTAGE", centerShareValue: share,
        startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"),
      }),
    });
  const [classA, classB] = [await klass(a.id, 33), await klass(b.id, 50)];
  const session = (centerId: string, classGroupId: string, date: Date) =>
    prisma.session.create({ data: scopedData(centerId, { classGroupId, teacherId: teacher.id, date, startTime: "16:00", endTime: "18:00", priceSnapshot: 12_345 }) });
  const [january, february, late] = [await session(a.id, classA.id, JAN_15), await session(a.id, classA.id, FEB_1), await session(a.id, classA.id, FEB_28)];
  const atB = await session(b.id, classB.id, FEB_1);
  // BUG7: an exam session on the class, with its own cut.
  const exam = await session(a.id, classA.id, new Date("2026-03-10"));
  await prisma.session.update({ where: { id: exam.id }, data: { kind: "EXAM", bookingMode: "INSTANT", centerShareType: "FIXED", centerShareValue: 4_050 } });

  const pay = async (where: { id: string; methodId: string }, sessionId: string, studentProfileId: string, by: string, discount?: PaymentDiscountChoice) => {
    const attendee = await createAttendance(
      prisma,
      { centerId: where.id, sessionId, studentProfileId, enrollmentId: null, isDropIn: true, recordedBy: by },
      { historicalBackfill: true, status: "PRESENT" },
    );
    const result = await prisma.$transaction((tx) => recordPayment(tx, where.id, attendee.id, where.methodId, by, { historicalBackfill: true, discount }));
    if (!result.ok) throw new Error(`recordPayment: ${result.error}`);
    return result.payment;
  };
  await pay(a, january.id, sharedAtA.id, owner.id);
  await pay(a, february.id, sharedAtA.id, owner.id, { mode: "custom", input: { kind: "PERCENT", value: 10, bearer: "BRANCH" }, reason: "+discount" });
  const refunded = await pay(a, february.id, secondAtA.id, owner.id, { mode: "custom", input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" }, reason: "Export check" });
  const voided = await pay(a, late.id, secondAtA.id, outsider.id);
  await pay(a, late.id, sharedAtA.id, owner.id);
  await pay(b, atB.id, onlyB.id, teacher.id);
  await prisma.$transaction((tx) => refundPayment(tx, a.id, refunded.id, "-refund note", owner.id, { historicalBackfill: true }));
  await prisma.$transaction((tx) => voidPayment(tx, a.id, voided.id, "@void note", owner.id, { historicalBackfill: true }));
  // The class's cut changes afterwards: what was recorded must not.
  await prisma.classGroup.update({ where: { id: classA.id }, data: { centerShareValue: 90, price: 99_900 } });

  for (const [where, amount, date, note, isVoided] of [
    [a, 50_050, FEB_1, "=rent", false], [a, 7_777, JAN_15, "January", false], [a, 1_111, FEB_28, "Mistake", true], [b, 99_999, FEB_1, "Bsidenote", false],
  ] as const) {
    const category =
      (await prisma.expenseCategory.findFirst({ where: { centerId: where.id, name: "Rent" } })) ??
      (await prisma.expenseCategory.create({ data: scopedData(where.id, { name: "Rent" }) }));
    await prisma.expense.create({
      data: scopedData(where.id, { categoryId: category.id, amount, date, note, recordedBy: owner.id, ...(isVoided ? { voided: true, voidReason: "Twice", voidedBy: owner.id, voidedAt: new Date() } : {}) }),
    });
  }

  const sell = async (where: { id: string; methodId: string }, title: string, sales: readonly [number, string][]) => {
    const made = await prisma.$transaction((tx) =>
      createWorkbook(tx, { centerId: where.id, teacherId: teacher.id, classGroupId: null, title, price: 7_005, centerShareType: "PERCENTAGE", centerShareValue: 15, actorUserId: owner.id }),
    );
    if (!made.ok) throw new Error(`createWorkbook: ${made.error}`);
    await prisma.$transaction((tx) => recordStockMovement(tx, { centerId: where.id, workbookId: made.workbookId, kind: "RECEIVED", quantity: 20, note: null, actorUserId: owner.id }));
    const ids: string[] = [];
    for (const [quantity, at] of sales) {
      const sold = await prisma.$transaction((tx) =>
        sellWorkbook(tx, { centerId: where.id, workbookId: made.workbookId, quantity, paymentMethodId: where.methodId, buyer: { kind: "walkIn", name: "=walk in" }, actorUserId: owner.id, now: new Date(at) }),
      );
      if (!sold.ok) throw new Error(`sellWorkbook: ${sold.error}`);
      ids.push(sold.sale.id);
    }
    return ids;
  };
  // 22:30 UTC on 31 January is already 1 February in Cairo; 22:30 on 28 February is 1 March.
  const sales = await sell(a, "Book A", [[2, "2026-01-31T22:30:00Z"], [3, "2026-02-28T22:30:00Z"], [1, "2026-02-10T10:00:00Z"]]);
  await prisma.$transaction((tx) => voidWorkbookSale(tx, { centerId: a.id, saleId: sales[2], reason: "Wrong book", actorUserId: owner.id }));
  await sell(b, "Bookbside", [[5, "2026-02-10T10:00:00Z"]]);
  await prisma.session.updateMany({ where: { id: { in: [january.id, february.id] } }, data: { status: "COMPLETED", closedAt: new Date("2026-02-01T18:00:00Z") } });
  const settled = await prisma.$transaction((tx) => payTeacherForSession(tx, a.id, january.id, owner.id));
  if (!settled.ok) throw new Error(`payTeacherForSession: ${settled.error}`);

  // ADD1: homework in a January session with a tick, and in a February one nobody was checked on — and the other branch's.
  for (const [where, session, text] of [[a, january, "=Pages 20"], [a, february, "Pages 30"], [b, atB, "Bsidehomework"]] as const) {
    await prisma.notebookHomework.create({ data: scopedData(where.id, { sessionId: session.id, text, givenBy: teacher.id }) });
  }
  const januaryHomework = await prisma.notebookHomework.findFirstOrThrow({ where: { sessionId: january.id } });
  await prisma.notebookHomeworkMark.create({ data: scopedData(a.id, { homeworkId: januaryHomework.id, studentProfileId: sharedAtA.id, status: "PARTLY", markedBy: owner.id }) });

  // ADD5: what the door answered in January — one let in anyway, one not let in.
  await prisma.sessionEntryDecision.create({ data: scopedData(a.id, { sessionId: january.id, studentProfileId: sharedAtA.id, outcome: "ALLOWED", about: "HOMEWORK", decidedBy: owner.id, cameInAt: new Date() }) });
  await prisma.sessionEntryDecision.create({ data: scopedData(a.id, { sessionId: january.id, studentProfileId: secondAtA.id, outcome: "REFUSED", about: "EXAM", decidedBy: owner.id }) });
  await prisma.sessionAttendee.create({ data: scopedData(a.id, { sessionId: january.id, studentProfileId: secondAtA.id, attendanceStatus: "ABSENT", notLetIn: "EXAM", recordedBy: owner.id }) });

  // ADD3: a contact in January and one on 1 February in Cairo (still 31 January in UTC), and the other branch's.
  for (const [centerId, studentProfileId, contactedBy, contactedAt, result, note] of [
    [a.id, sharedAtA.id, owner.id, "2026-01-10T10:00:00Z", "WILL_COME", "=back on Sunday"], [a.id, secondAtA.id, outsider.id, "2026-01-31T22:30:00Z", "NO_ANSWER", null],
    [b.id, onlyB.id, owner.id, "2026-02-01T10:00:00Z", "STOPPED", "Bsidecontact"],
  ] as const) {
    await prisma.studentContact.create({ data: scopedData(centerId, { studentProfileId, contactedBy, contactedAt: new Date(contactedAt), result, note }) });
  }

  const [all, feb, paged, arabic] = [await exportBook(a.id, "en", ALL), await exportBook(a.id, "en", FEB), await exportBook(a.id, "en", ALL, 1), await exportBook(a.id, "ar", ALL)];
  const sheetKeys = Object.keys(en.DataExportFile.sheets);
  // OLD -> NEW (the ADD1 prompt): 14 sheets -> 15, with Notebook homework. The ADD3 prompt: 15 -> 16, with Contacts.
  check("every sheet is there, in both languages", sheetKeys.length === 16 && sheetKeys.every((key) => table(all, key).headers.length > 0 && table(arabic, key, "ar").headers.length > 0), [...all.sheets.keys()].join(", "));
  check("no text is missing in either language", missing.size === 0, [...missing].join(", "));
  check("the Arabic file reads from the right", arabic.rightToLeft && !all.rightToLeft);
  check("read one row at a time or five hundred, the file holds the same rows", everything(paged) === everything(all));

  const words = everything(all) + everything(arabic);
  for (const [what, secret] of [
    ["the other branch's name for a shared student", "Sarabside"], ["the other branch's phone for them", "+201000000021"], ["the other branch's parent contact", "bside"],
    ["the other branch's student", "Onlyatbside"], ["the other branch's student code", "EXB"], ["the other branch's workbook", "Bookbside"], ["the other branch's expense", "Bsidenote"], ["the other branch's homework", "Bsidehomework"], ["the other branch's note about a contact", "Bsidecontact"],
    ["the other branch's session", atB.id], ["the other branch's id", b.id], ["the account's own phone", "+201000000099"], ["the account's own name", "Account"],
    ["the account's email", "export-check-shared"], ["the login's id", `export-check-auth-${shared.id}`], ["the person's KayEdu id", shared.id], ["a photo", "photosecret"],
  ] as const) check(`never in the file: ${what}`, !words.includes(secret));
  const given = table(all, "homework");
  check(
    "notebook homework: a row for each tick, and one that says Not checked where nobody was — a period keeps its own sessions only",
    column(given, "homework").join() === "'=Pages 20,Pages 30" && column(given, "tick").join() === "Partly,Not checked" && column(given, "studentCode")[0] === column(table(all, "students"), "studentCode")[0] && column(table(feb, "homework"), "homework").join() === "Pages 30",
    JSON.stringify(given.rows),
  );
  const doorWords = en.DataExportFile.values.door;
  const doorOf = (book: Book) => column(table(book, "attendance"), "atTheDoor").filter((value) => value !== null && value !== undefined && value !== "").map(String).sort();
  check(
    "attendance: who was let in anyway and who was not, and why; blank for everybody else",
    doorOf(all).join() === [doorWords.letIn, doorWords.notLetIn.EXAM].sort().join() && doorOf(feb).length === 0,
    JSON.stringify([doorOf(all), doorOf(feb)]),
  );
  const contacts = table(all, "contacts");
  const results = en.DataExportFile.values.contactResult;
  check(
    "contacts: who was called, what came of it, the branch's own note and who called — a period keeps its own days, on this branch's clock",
    column(contacts, "contactResult").join() === [results.WILL_COME, results.NO_ANSWER].join() && String(column(contacts, "note")[0]) === "'=back on Sunday" && !column(contacts, "note")[1] &&
      column(contacts, "studentCode").join() === column(table(all, "students"), "studentCode").join() && column(contacts, "contactedBy")[1] === en.DataExportFile.values.notStaff &&
      column(table(feb, "contacts"), "contactResult").join() === results.NO_ANSWER,
    JSON.stringify(contacts.rows),
  );
  const students = table(all, "students");
  check("a student is the branch's own record: its phone, email and parent", students.rows.length === 2 && column(students, "phone")[0] === "+201000000011" && column(students, "email")[0] === "sara.aside@kayedu.test" && column(students, "parentPhone")[0] === "+201000000012");
  check("the teacher is named as this branch names them", column(table(all, "teachers"), "firstName").join() === "Tarekaside" && String(column(table(all, "sessions"), "teacher")[0]).startsWith("Tarekaside"));
  const cells = (book: Book, locale: "en" | "ar" = "en") => {
    const sessions = table(book, "sessions", locale);
    const at = column(sessions, "sessionRef", locale).indexOf(exam.id);
    return ["kind", "cutType", "cutValue"].map((key) => column(sessions, key, locale)[at]);
  };
  const [examRow, examRowAr] = [cells(all), cells(arabic, "ar")];
  const { kind, cutFixed } = en.DataExportFile.values;
  check("BUG7: an exam session says so, with its own cut; any other session's is blank, for its class's", examRow.join() === [kind.exam, cutFixed, 40.5].join() && examRowAr[0] === "امتحان" && column(table(all, "sessions"), "cutValue").filter((value) => value !== null && value !== undefined && value !== "").length === 1, JSON.stringify([examRow, examRowAr]));
  check("someone who recorded money but is not on the staff is not named", column(table(all, "payments"), "recordedBy").includes(en.DataExportFile.values.notStaff));
  const reader = readSource("lib/db/center-export.ts");
  check("it never reads an exam, a code, a photo, a signature, a consent, a parent link or whether there is a login", !/assessment|attempt|familyLink|familyCode|invitationCode|shareCode|joinToken|photoUrl|signature|guardianConsent|authId|phoneConfirmedAt|auditLog|ratingRow|teacherRating/i.test(reader.slice(reader.indexOf("type Db"))));
  const finds = [...reader.matchAll(/db\.(\w+)\.(findMany|findFirst|findUnique|groupBy|aggregate)\(\{\s*where: \{\s*(\w+)/g)];
  check("every read of a branch's table names the branch", finds.length >= 11 && finds.every((match) => (match[1] === "center" ? match[3] === "id" : match[3] === "centerId")) && !/\$queryRaw/.test(reader), finds.map((match) => `${match[1]}:${match[3]}`).join(" "));

  console.log("\nFormulas");
  check("no cell of the export is a formula", [all, feb, arabic].every((book) => !book.types.has(ExcelJS.ValueType.Formula) && !book.types.has(ExcelJS.ValueType.Hyperlink)));
  const loose = [all, arabic].flatMap((book) => [...book.sheets.values()].flatMap((sheet) => sheet.rows.flat())).filter((value) => typeof value === "string" && /^\s*[=+\-@]/.test(value) && !/^\+\d+$/.test(value));
  check("a name, a reason and a note typed as formulas are all text", loose.length === 0 && column(students, "firstName")[0] === `'${FORMULA}` && column(table(all, "payments"), "voidReason").includes("'@void note") && column(table(all, "expenses"), "note").includes("'=rent"), JSON.stringify(loose));

  console.log("\nMoney");
  for (const [name, book, range] of [["all of it", all, ALL], ["one month", feb, FEB]] as const) {
    const [revenue, refunds, discounts, expenses, workbooks] = await Promise.all([
      revenueTotals(prisma, a.id, range), refundTotals(prisma, a.id, range), discountTotals(prisma, a.id, range), expenseTotals(prisma, a.id, range), workbookSalesTotals(prisma, a.id, range, TZ),
    ]);
    const totals = book.totals;
    check(`${name}: collected and both shares are Analytics'`, totals.collected === revenue.collected && totals.branchShare === revenue.centerShare && totals.teacherShare === revenue.teacherShare && totals.payments === revenue.paymentCount && totals.collected > 0, JSON.stringify([totals, revenue]));
    check(`${name}: refunds, discounts and expenses are Analytics'`, totals.refunded === refunds.amount && totals.discounts === discounts.total && totals.expenses === expenses.total, JSON.stringify([totals, refunds, discounts, expenses]));
    check(`${name}: workbook sales and their shares are Analytics'`, totals.workbookSales === workbooks.total && totals.workbookBranchShare === workbooks.branchShare && totals.workbookTeacherShare === workbooks.teacherShare && totals.workbookSales > 0, JSON.stringify([totals, workbooks]));
    check(`${name}: the two shares make the whole`, totals.branchShare + totals.teacherShare === totals.collected && totals.workbookBranchShare + totals.workbookTeacherShare === totals.workbookSales);
    const payments = table(book, "payments");
    const counted = payments.rows.map((_, index) => column(payments, "state")[index] !== en.DataExportFile.values.money.voided);
    const sum = (key: string) => piastres(column(payments, key).filter((_, index) => counted[index]));
    check(`${name}: adding up the sheet's own cells gives the totals sheet`, sum("collected") - sum("refunded") === totals.collected && sum("branchShare") - sum("refundBranchShare") === totals.branchShare);
    const shown = new Map(table(book, "totals").rows.map((row) => [row[0], row[1]]));
    check(`${name}: the totals sheet shows them`, Object.entries(en.DataExportFile.totals).every(([key, label]) => shown.get(label) === (key === "payments" ? totals.payments : totals[key as keyof typeof totals] / 100)), JSON.stringify([...shown]));
  }
  check("a changed cut and price moved no recorded payment", column(table(all, "payments"), "price").every((value) => value === 123.45));
  const states = column(table(all, "payments"), "state").sort().join();
  check("the voided and the refunded payment are there, and marked", states === "Counted,Counted,Counted,Refunded,Voided", states);
  check("the settlement is there, paid", column(table(all, "settlements"), "status").join() === "Paid" && all.totals.settlementsPaid === settled.settlement.totalAmount);
  check("a period leaves out other days' sessions, payments and expenses, and keeps every student", table(feb, "sessions").rows.length === 2 && table(feb, "payments").rows.length === 4 && table(feb, "expenses").rows.length === 2 && table(feb, "settlements").rows.length === 0 && table(feb, "students").rows.length === 2);
  check("the data window is not applied (OD-4): it never reads the branch's window", !/clampRangeToVisibility|visibility/i.test(reader));

  const exportOf = async (centerId: string, range: DateRange) => {
    const book = await exportBook(centerId, "en", range);
    return { column: (sheet: string, key: string) => column(table(book, sheet), key), totals: book.totals };
  };
  await exportMethodCases(prisma, check, exportOf);
  await correctedExportCases(prisma, check, exportOf);
  await exportHidesKayEduCase(prisma, check);

  // ── Limits and the trace ──────────────────────────────────────────────────
  console.log("\nLimits and the audit row");
  const answers: boolean[] = [];
  for (let i = 0; i < LIMITS.dataExportPerUser.default + 1; i += 1) answers.push(await spendExportBudget("export-check-limit", owner.id));
  check("an owner's exports are limited in the hour", answers.slice(0, -1).every(Boolean) && answers.at(-1) === false, answers.join());
  await recordExport(prisma, { centerId: a.id, actorUserId: owner.id, range: FEB });
  const row = await prisma.auditLog.findFirst({ where: { centerId: a.id, action: "center.data.export" } });
  check("the audit row holds the days and ids only", row?.actorUserId === owner.id && row.entityId === a.id && JSON.stringify(Object.entries(row.after ?? {}).sort()) === '[["from","2026-02-01"],["to","2026-02-28"]]', JSON.stringify(row?.after));
  await prisma.center.update({ where: { id: a.id }, data: { kind: "PERSONAL" } }).then(
    async () => {
      const refusal = await exportBook(a.id, "en", ALL).catch((error: unknown) => error);
      check("a teacher's own workspace is not a branch and is refused", refusal instanceof Error);
    },
    () => check("a branch cannot be turned into a workspace, so only a branch is ever exported", true),
  );
}

try {
  await main();
} catch (error) {
  failures += 1;
  console.error(error);
} finally {
  await cleanup().catch((error: unknown) => {
    failures += 1;
    console.error("cleanup failed", error);
  });
  await prisma.$disconnect();
}
console.log(failures === 0 ? "\nAll export checks passed." : `\n${failures} export check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
