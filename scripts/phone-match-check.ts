/**
 * One account, many centres, joined by the student's own phone (GO3, D-GO3):
 *
 *   npm run check:phone-match
 *
 *  1. Every way to type a phone is one number, everywhere; ten wrong ones are refused.
 *  2. A centre adds a student: another centre's number changes nothing it is told.
 *  3. Sara at three centres: That's me, Not me, a fourth centre later; no money moves.
 *  4. Attacks: a centre's own number on a shared person, an unconfirmed stranger.
 *  5. Brothers and sisters on one phone.
 *  6. A parent is not her child — until she says she studies too.
 *  7. Not me: undo for 7 days, asked again twice in 30 days.
 *  8. A centre changes the number, in every state; the hourly limit.
 *  9. Two people, one record, one moment.
 * 10. The student's own new number: No, Yes, Use it, Ignore.
 * 11. A released number.
 * 12. Teachers.
 * 13. The bell, the trail, and the screens and actions read as source.
 *
 * No message is ever sent: every code here goes to a sender of this file.
 */
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { SignupIntent, User } from "@prisma/client";

import { auditRetentionTier, isClassifiedAuditAction } from "../lib/audit-retention.ts";
import { resolveAppIdentity } from "../lib/auth/identity-link.ts";
import { confirmAccountPhone, linkedAccountOf, unlinkAccount } from "../lib/db/account-link.ts";
import { phoneHeldByAccount, setAlsoStudies, updateAccountProfile } from "../lib/db/account.ts";
import { releasePhone } from "../lib/db/admin-users.ts";
import { createAttendance } from "../lib/db/attendance.ts";
import { resolveContact, seedLocalName } from "../lib/db/identity.ts";
import { loadNotificationSubjects } from "../lib/db/notifications.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../lib/db/payment-methods.ts";
import { recordPayment } from "../lib/db/payments.ts";
import { analyseImport, importLists, writeImport } from "../lib/db/people-import.ts";
import { sendPhoneCode } from "../lib/db/phone-codes.ts";
import {
  alsoStudiesState,
  answerNotMe,
  answerThatsMe,
  hiddenPhoneRecordNoticeIds,
  openPhoneQuestions,
  phoneQuestionsForAccount,
  syncPhoneRecordNotices,
  undoNotMe,
  type PhoneQuestion,
} from "../lib/db/phone-questions.ts";
import { payTeacherForSession } from "../lib/db/settlements.ts";
import { answerNewNumber, answerShareAsk, changeStudentPhone, shareAsk, waitingNewNumber, type PhoneChangeChoice } from "../lib/db/student-phone.ts";
import { writeNewStudent } from "../lib/db/student-writes.ts";
import { scopedData, scopedWhere } from "../lib/db/tenant-scope.ts";
import { LIMITS, PHONE_QUESTION } from "../lib/limits.ts";
import type { PhoneCodeSender } from "../lib/phone-code/index.ts";
import { normalizePhone } from "../lib/phone.ts";
import { parseSearch } from "../lib/search.ts";
import { accountProfileSchema } from "../lib/validation/account.ts";
import { phoneOrEmail, signUpSchema } from "../lib/validation/auth.ts";
import { inviteParentSchema } from "../lib/validation/parents.ts";
import { studentCreateSchema, studentUpdateSchema, teacherCreateSchema } from "../lib/validation/people.ts";
import { requestResetSchema } from "../lib/validation/phone-code.ts";
import { workspaceStudentAddSchema } from "../lib/validation/workspace-students.ts";
import { importTexts } from "./lib/aa9-cases.ts";
import { deleteAuditRows } from "./lib/audit-maintenance.ts";
import { forgetWaits, keepCodeDay } from "./lib/fix2-code-limits.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { sameJson } from "./lib/same-json.ts";
import { readSource } from "./lib/source.ts";
import { linkedStudyCases } from "./lib/bug3-cases.ts";
import { workspaceQuestionCases } from "./lib/bug8-cases.ts";

const prisma = await gatePrisma();
const restoreCodeDay = await keepCodeDay(prisma);
const STEM = "phone-match-check";
const RUN = `${STEM}-${randomUUID().slice(0, 8)}`;
const ROOT = join(import.meta.dirname, "..");
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;

let failures = 0;
function check(name: string, passed: boolean, detail: unknown = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    const said = typeof detail === "string" ? detail : JSON.stringify(detail);
    console.error(`  FAIL  ${name}${said ? ` — ${said}` : ""}`);
  }
}
const read = (path: string) => readSource(join(ROOT, path));
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const files = (dir: string): string[] =>
  existsSync(join(ROOT, dir))
    ? readdirSync(join(ROOT, dir)).flatMap((name) => {
        const path = `${dir}/${name}`;
        return statSync(join(ROOT, path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      })
    : [];

// ── The world ───────────────────────────────────────────────────────────────

/** Phones proved by a WhatsApp code, the questions on. Never the real keys: no sender here calls Meta. */
const ON = {
  WHATSAPP_ACCESS_TOKEN: "gate",
  WHATSAPP_PHONE_NUMBER_ID: "gate", TURNSTILE_SITE_KEY: "gate", TURNSTILE_SECRET_KEY: "gate",
  REQUIRE_EMAIL_CONFIRMATION: "true",
  SIGNUP_PHONE_AUTOLINK: "true",
  PARENT_PHONE_AUTOLINK: "true",
};
/** Phones not proved: the questions follow SIGNUP_PHONE_AUTOLINK alone. */
const UNPROVED = { REQUIRE_EMAIL_CONFIRMATION: "true", SIGNUP_PHONE_AUTOLINK: "true", PARENT_PHONE_AUTOLINK: "true" };
const SWITCHED_OFF = { ...ON, SIGNUP_PHONE_AUTOLINK: "false" };

const authIds = new Set<string>();
const phones = new Set<string>();
const inbox = new Map<string, string>();
const phone: PhoneCodeSender = {
  name: "meta",
  paid: false,
  async send(message) {
    inbox.set(message.phone, message.code);
    return { ok: true };
  },
};

async function freePhone(): Promise<string> {
  for (;;) {
    const value = `+2011${String(randomInt(0, 1e8)).padStart(8, "0")}`;
    if (phones.has(value) || (await prisma.user.findFirst({ where: { OR: [{ phone: value }, { pendingPhone: value }] } }))) continue;
    phones.add(value);
    return value;
  }
}
const email = (tag: string) => `${RUN}-${tag}@kayedu.test`;
const reload = (user: { id: string }) => prisma.user.findUniqueOrThrow({ where: { id: user.id } });

type SignUpOptions = { env?: Record<string, string>; intent?: SignupIntent | null; address?: string; first?: string };
/** A real sign-up: Supabase has made the login, and this is its first visit. */
async function signUp(tag: string, typed: string | null, options: SignUpOptions = {}): Promise<User> {
  const id = randomUUID();
  authIds.add(id);
  const identity = await resolveAppIdentity(
    prisma,
    {
      id,
      email: options.address ?? email(tag),
      created_at: new Date().toISOString(),
      email_confirmed_at: new Date().toISOString(),
      user_metadata: {
        first_name: options.first ?? "Gate", last_name: tag, first_name_ar: "بوابة", last_name_ar: "اختبار",
        ...(options.intent === null ? {} : { signup_intent: options.intent ?? "STUDENT" }),
        ...(typed ? { phone: typed } : {}),
      },
    },
    options.env ?? ON,
  );
  if (identity.kind !== "user") throw new Error(`sign-up ${tag}: ${identity.kind}`);
  return identity.user;
}
/** Asks for a code and types it — what "Confirm your phone" does. */
async function confirm(user: { id: string }, number: string) {
  // FIX2: as if the waits had passed (check:phone-verification tests them).
  await forgetWaits(prisma, [number, user.id]);
  const sent = await sendPhoneCode(prisma, { phone: number, userId: user.id, purpose: "CONFIRM", locale: "en", ip: null }, ON, phone);
  if (!sent.ok) throw new Error(`send: ${sent.error}`);
  const result = await confirmAccountPhone(prisma, { userId: user.id, code: inbox.get(number)! }, ON);
  if (!result.ok) throw new Error(`confirm: ${result.error}`);
  return result;
}
/** Signed up, and the phone confirmed. */
async function confirmed(tag: string, number: string, options: SignUpOptions = {}): Promise<User> {
  const user = await signUp(tag, number, options);
  await confirm(user, number);
  return reload(user);
}

async function makeBranch(tag: string) {
  const center = await prisma.center.create({ data: { slug: `${RUN}-${tag}`, name: `${RUN} ${tag}`, organization: { create: { name: `${RUN} ${tag}` } } } });
  const staff = async (role: "OWNER" | "MANAGER" | "RECEPTIONIST") => {
    const user = await prisma.user.create({ data: { firstName: role, lastName: tag, locale: "en", email: email(`${tag}-${role.toLowerCase()}`), authId: randomUUID() } });
    authIds.add(user.authId!);
    await prisma.membership.create({ data: scopedData(center.id, { userId: user.id, role, joinedAt: new Date() }) });
    return user;
  };
  const [owner, manager, desk] = [await staff("OWNER"), await staff("MANAGER"), await staff("RECEPTIONIST")];
  return { ...center, owner, manager, desk };
}
type Branch = Awaited<ReturnType<typeof makeBranch>>;

let codes = 0;
type RecordInput = { phone?: string | null; parentPhone?: string; first?: string; userId?: string; address?: string };
/** A student a centre registered: a person with no login (or `userId`, one it attached to), and the centre's own record. */
async function makeStudent(branch: { id: string }, tag: string, record: RecordInput = {}) {
  const userId = record.userId ?? (await prisma.user.create({ data: { firstName: record.first ?? "Kid", lastName: tag, locale: "en", email: record.address ?? email(tag) } })).id;
  codes += 1;
  return prisma.studentProfile.create({
    data: scopedData(branch.id, { userId, studentCode: `GO3-${codes}`, firstName: record.first ?? "Kid", lastName: tag, phone: record.phone ?? null, parentPhone: record.parentPhone ?? null }),
  });
}
async function makeTeacher(branch: { id: string }, tag: string, number: string | null) {
  const user = await prisma.user.create({ data: { firstName: "Teach", lastName: tag, locale: "en", email: email(tag) } });
  const membership = await prisma.membership.create({
    data: scopedData(branch.id, { userId: user.id, role: "TEACHER", firstName: "Teach", lastName: tag, phone: number, joinedAt: new Date() }),
  });
  return { user, membership };
}

let subjectId: string | null = null;
/** One closed, paid and settled session at the centre, with this student and this teacher in it. */
async function makeHistory(branch: Branch, studentProfileId: string, teacherId: string) {
  subjectId ??= (await prisma.catalogSubject.create({ data: { nameEn: `${RUN} subject`, nameAr: `${RUN} مادة` } })).id;
  const classGroup = await prisma.classGroup.create({
    data: scopedData(branch.id, {
      startDate: new Date("2026-01-01"), endDate: new Date("2027-12-31"), teacherId, subjectId, price: 12_000, centerShareType: "FIXED", centerShareValue: 1_500,
    }),
  });
  await prisma.enrollment.create({ data: scopedData(branch.id, { classGroupId: classGroup.id, studentProfileId, status: "ACTIVE" }) });
  const session = await prisma.session.create({
    data: scopedData(branch.id, { classGroupId: classGroup.id, teacherId, date: new Date("2026-04-06T00:00:00Z"), startTime: "16:00", endTime: "18:00", priceSnapshot: 12_000 }),
  });
  const attendee = await createAttendance(
    prisma,
    { centerId: branch.id, sessionId: session.id, studentProfileId, enrollmentId: null, isDropIn: true, recordedBy: branch.owner.id },
    { historicalBackfill: true, status: "PRESENT" },
  );
  await ensureDefaultPaymentMethods(prisma, branch.id);
  const [method] = await listActivePaymentMethods(prisma, branch.id);
  const paid = await prisma.$transaction((tx) => recordPayment(tx, branch.id, attendee.id, method.id, branch.owner.id, { historicalBackfill: true }));
  const settled = await prisma.$transaction((tx) => payTeacherForSession(tx, branch.id, session.id, branch.owner.id));
  if (!paid.ok || !settled.ok) throw new Error("fixture: payment or settlement refused");
}
/** Every row of a centre that holds money, a seat or a presence — whole, so any changed column shows. */
async function ledger(centerId: string): Promise<string> {
  const where = { where: scopedWhere(centerId), orderBy: { id: "asc" as const } };
  const rows = await Promise.all([
    prisma.payment.findMany(where), prisma.settlement.findMany(where), prisma.settlementClaim.findMany(where), prisma.session.findMany(where),
    prisma.sessionAttendee.findMany(where), prisma.enrollment.findMany(where), prisma.classGroup.findMany(where), prisma.refund.findMany(where),
  ]);
  if (rows[0].length === 0) throw new Error("fixture: an empty ledger proves nothing");
  return JSON.stringify(rows);
}

const ask = (user: { id: string }, env: Record<string, string> = ON, now?: Date) => openPhoneQuestions(prisma, user.id, env, now);
const about = (questions: readonly PhoneQuestion[]) => questions.map((item) => item.recordId).sort();
const thatsMe = (user: { id: string }, record: { id: string }) => answerThatsMe(prisma, { userId: user.id, recordId: record.id }, ON);
const notMe = (user: { id: string }, record: { id: string }, now?: Date) => answerNotMe(prisma, { userId: user.id, recordId: record.id }, ON, now);
const same = (questions: readonly PhoneQuestion[], records: readonly { id: string }[]) => sameJson(about(questions), records.map((row) => row.id).sort());
const holder = async (record: { id: string }) => (await prisma.studentProfile.findUniqueOrThrow({ where: { id: record.id } })).userId;
const phoneOn = async (record: { id: string }) => (await prisma.studentProfile.findUniqueOrThrow({ where: { id: record.id } })).phone;
const childrenOf = async (userId: string) =>
  (await prisma.familyLink.findMany({ where: { parentUserId: userId, status: "ACTIVE" }, select: { studentUserId: true } })).map((link) => link.studentUserId);
const change = (branch: Branch, record: { id: string }, number: string | null, choice: PhoneChangeChoice | null = null, perHour = 1000, now?: Date) =>
  prisma.$transaction((tx) => changeStudentPhone(tx, { centerId: branch.id, studentProfileId: record.id, phone: number, choice, actorUserId: branch.desk.id, perHour }, now), { timeout: 20_000 });
const noticesOf = (userId: string, kind: "PHONE_RECORD_FOUND" | "RECORD_UNLINKED" | "STUDENT_NEW_NUMBER" | "PHONE_REMOVED") =>
  prisma.notification.findMany({ where: { userId, kind } });

async function cleanup() {
  const users = await prisma.user.findMany({
    where: { OR: [{ email: { startsWith: STEM } }, { authId: { in: [...authIds] } }, { phone: { in: [...phones] } }, { studentProfiles: { some: { center: { slug: { startsWith: STEM } } } } }] },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  const centers = (await prisma.center.findMany({ where: { slug: { startsWith: STEM } }, select: { id: true } })).map((center) => center.id);
  await deleteAuditRows(prisma, { OR: [{ actorUserId: { in: ids } }, { entityId: { in: ids } }, { centerId: { in: centers } }] });
  await prisma.phoneCodeState.deleteMany({ where: { phone: { in: [...phones] } } });
  await prisma.phoneRelease.deleteMany({ where: { OR: [{ phone: { in: [...phones] } }, { userId: { in: ids } }] } });
  await prisma.center.deleteMany({ where: { id: { in: centers } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM }, centers: { none: {} } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.catalogSubject.deleteMany({ where: { nameEn: { startsWith: STEM } } });
  await prisma.rateLimitBucket.deleteMany({ where: { OR: [...ids, ...phones, ...centers].map((key) => ({ key: { endsWith: key } })) } });
}

// ── 1. A phone, typed any way ───────────────────────────────────────────────

const MARK = (point: number) => String.fromCodePoint(point);
const SHAPES = [
  "01004266880", "0100 426 6880", "0100-426-6880", "(0100) 4266880", "+201004266880", "+20 100 426 6880", "201004266880", "00201004266880",
  "+20 01004266880", "1004266880", "٠١٠٠٤٢٦٦٨٨٠", "  01004266880  ", `${MARK(0x202a)}+20 100 426 6880${MARK(0x202c)}`, `${MARK(0x200f)}01004266880${MARK(0x200e)}`,
];
const WRONG = [
  "0100426688", "010042668801", "01304266880", "02004266880", "0223456789", "+441004266880", "abcdefghijk", "0100426688O", "+20 1004266", "٠١٣٠٤٢٦٦٨٨٠",
];

async function shapes() {
  console.log("\n1. A phone, typed any way");
  const one = "+201004266880";
  check("Every shape of the prompt is one number", SHAPES.every((typed) => normalizePhone(typed) === one), SHAPES.filter((typed) => normalizePhone(typed) !== one));
  check("Ten wrong ones are no number at all", WRONG.length === 10 && WRONG.every((typed) => normalizePhone(typed) === null), WRONG.filter((typed) => normalizePhone(typed) !== null));

  const names = { firstName: "Sara", lastName: "Ali", firstNameAr: "سارة", lastNameAr: "علي" };
  const parent = { parentFirstName: "Mona", parentLastName: "Ali", parentFirstNameAr: "منى", parentLastNameAr: "علي" };
  type Parsed = { success: boolean; data?: unknown; error?: { issues: { path: PropertyKey[]; message: string }[] } };
  const fields: [string, string, (typed: string) => Parsed][] = [
    ["sign-up", "phone", (typed) => signUpSchema.safeParse({ ...names, email: "sara@kayedu.test", password: "Correct-horse-9", confirmPassword: "Correct-horse-9", signupIntent: "STUDENT", under15: "no", acceptTerms: "on", locale: "en", phone: typed })],
    ["Account", "phone", (typed) => accountProfileSchema.safeParse({ ...names, locale: "en", preferredLocale: "en", phone: typed })],
    ["a new student", "phone", (typed) => studentCreateSchema.safeParse({ ...names, locale: "en", phone: typed })],
    ["a student's edit form", "phone", (typed) => studentUpdateSchema.safeParse({ ...names, locale: "en", studentProfileId: "x", phone: typed })],
    ["a student's parent", "parentPhone", (typed) => studentUpdateSchema.safeParse({ ...names, ...parent, locale: "en", studentProfileId: "x", parentPhone: typed })],
    ["a teacher", "phone", (typed) => teacherCreateSchema.safeParse({ ...names, locale: "en", phone: typed })],
    ["an invited parent", "parentPhone", (typed) => inviteParentSchema.safeParse({ ...names, ...parent, locale: "en", parentPhone: typed })],
    ["a private class", "phone", (typed) => workspaceStudentAddSchema.safeParse({ ...names, locale: "en", workspaceId: "x", centerId: "x", phone: typed })],
  ];
  for (const [where, field, parse] of fields) {
    const right = SHAPES.map((typed) => parse(typed));
    const wrong = WRONG.map((typed) => parse(typed));
    check(
      `${where}: every shape is saved as the one number, every wrong one is refused in words`,
      right.every((result) => result.success && (result.data as Record<string, unknown>)[field] === one) &&
        wrong.every((result) => !result.success && result.error!.issues.some((issue) => issue.path.at(-1) === field && issue.message === "invalidPhone")),
      { right: right.map((result) => result.error?.issues ?? null).filter(Boolean).slice(0, 2), wrong: wrong.map((result, index) => (result.success ? WRONG[index] : null)).filter(Boolean) },
    );
  }
  check("Sign-in and \"Forgot password?\" read every shape as the same phone", SHAPES.every((typed) => phoneOrEmail.safeParse(typed).data === one && requestResetSchema.safeParse({ contact: typed, locale: "en" }).data?.contact === one));
  const searched = SHAPES.map((typed) => {
    const query = parseSearch(typed);
    return query.kind === "words" && query.words.length === 1 && query.words[0].kind === "digits" ? query.words[0].exactPhone : null;
  });
  check("The desk's search finds the one number, whatever its shape", searched.every((found) => found === one), searched);
  for (const locale of ["en", "ar"] as const) {
    const said = [...read(`messages/${locale}.json`).matchAll(/"invalidPhone": "([^"]*)"/g)].map((match) => match[1]);
    check(`A wrong number is told what is wrong, on every form (${locale})`, said.length >= 5 && said.every((text) => ["11", "010", "011", "012", "015"].every((part) => text.includes(part))), said);
  }
}

// ── 2. Adding a student ─────────────────────────────────────────────────────

async function adding() {
  console.log("\n2. A centre adds a student, and learns nothing about the others");
  const [a, b] = [await makeBranch("add-a"), await makeBranch("add-b")];
  const [used, held, unknown] = [await freePhone(), await freePhone(), await freePhone()];
  await makeStudent(a, "add-known", { phone: used });
  const account = await confirmed("add-account", held);

  const looking = { centerId: b.id, actorUserId: b.desk.id, adding: "student" as const, budget: "import" as const };
  const answers: { kind: string; saved: boolean; link: unknown }[] = [];
  for (const number of [used, held, unknown]) {
    const { kind } = await resolveContact(looking, { email: null, phone: number });
    const typed = { firstName: "New", lastName: "Student", firstNameAr: "طالب", lastNameAr: "جديد", email: null, phone: number, altPhone: null };
    const created = await prisma.$transaction((tx) =>
      writeNewStudent(tx, {
        centerId: b.id, actorUserId: b.desk.id, linkUserId: null,
        record: { name: seedLocalName({ kind: "none", others: [] }, typed), typed, gradeId: null, educationSystemId: null, parentFirstName: null, parentLastName: null, parentFirstNameAr: null, parentLastNameAr: null, parentPhone: null, parentAltPhone: null, locale: "en" },
      }),
    );
    answers.push({ kind, saved: (await phoneOn(created)) === number, link: created.autoLink });
  }
  check("Another centre's number, an account's number and a new number get the same answer, and each is added", answers.every((answer) => sameJson(answer, answers[2]) && answer.kind === "none" && answer.saved), answers);
  check("…and the account keeps its number", (await reload(account)).phone === held);
  const here = await resolveContact(looking, { email: null, phone: used });
  check("A number already on this centre's own list is still found there", here.kind === "matched");

  // The edit form, and the Excel import, on two centres that know nothing of each other.
  const c = await makeBranch("add-c");
  const plain = await makeStudent(c, "add-edit");
  const edits = [];
  for (const number of [used, held, await freePhone()]) edits.push(await change(c, plain, number));
  check("The edit form too: the same answer for all three", edits.every((answer) => sameJson(answer, { ok: true, changed: true })), edits);
  const lists = await importLists(prisma, c.id);
  const texts = importTexts("students", "en");
  const imports: { valid: unknown[]; errors: unknown[]; duplicates: unknown[]; created: boolean[]; failed: unknown[] }[] = [];
  for (const [index, number] of [await freePhone(), used, held].entries()) {
    if (index > 0) await prisma.studentProfile.updateMany({ where: { id: plain.id }, data: { phone: null } });
    const rows = [{ row: 2, values: { firstName: "Im", lastName: "Port", firstNameAr: "استيراد", lastNameAr: "ملف", phone: `0${number.slice(3)}` } }];
    const analysis = await analyseImport(prisma, { kind: "students", centerId: c.id, actorUserId: c.owner.id, locale: "en", rows, texts, lists });
    const written = await writeImport(prisma, { kind: "students", centerId: c.id, actorUserId: c.owner.id, locale: "en", analysis });
    imports.push({ valid: analysis.valid, errors: analysis.errors, duplicates: analysis.duplicates, created: written.created.map(({ linked }) => linked), failed: written.failed });
  }
  check("The Excel import too", imports.every((answer) => sameJson(answer, imports[0])) && imports[0].valid.length === 1 && imports[0].created.length === 1, imports);

  // Attached by email: the phone is the one this centre types, never the person's.
  const attached = await prisma.user.create({ data: { firstName: "At", lastName: "Tached", locale: "en", email: email("attach"), phone: await freePhone() } });
  await makeStudent(a, "attach-a", { userId: attached.id, phone: attached.phone });
  const match = await resolveContact(looking, { email: attached.email, phone: null });
  const form = code("app/[locale]/(center)/students/actions.ts");
  check("Attaching by email still works, and brings no phone along", match.kind === "matched" && !/user\.phone|match\.phone/.test(form));
}

// ── 3. Sara ─────────────────────────────────────────────────────────────────

async function sara() {
  console.log("\n3. Sara, at three centres before she has an account");
  const [a, b, c, d] = [await makeBranch("a"), await makeBranch("b"), await makeBranch("c"), await makeBranch("d")];
  const number = await freePhone();
  const records = [];
  for (const branch of [a, b, c]) {
    const record = await makeStudent(branch, `sara-${branch.slug.slice(-1)}`, { phone: number, first: "Sara" });
    const teacher = await makeTeacher(branch, `sara-teacher-${branch.slug.slice(-1)}`, null);
    await makeHistory(branch, record.id, teacher.user.id);
    records.push(record);
  }
  const [atA, atB, atC] = records;
  const before = await Promise.all([a, b, c].map((branch) => ledger(branch.id)));

  const account = await signUp("sara", number);
  check("Signed up, not confirmed: nothing is asked and nothing opened", (await ask(account)).length === 0 && (await prisma.studentProfile.count({ where: { userId: account.id } })) === 0);
  const confirmation = await confirm(account, number);
  const asked = await ask(account);
  check("The code opens nothing by itself", confirmation.ok && !confirmation.linked && (await prisma.studentProfile.count({ where: { userId: account.id } })) === 0);
  check("Confirmed: one question for each centre, with its name and the name on its record", same(asked, records) && asked.every((item) => item.person.firstName === "Sara" && [a, b, c].some((branch) => branch.name === item.branch.name)));
  check("With SIGNUP_PHONE_AUTOLINK off nothing is asked; with codes off, the typed number is enough", (await ask(account, SWITCHED_OFF)).length === 0 && same(await ask(account, UNPROVED), records));

  const [yesA, yesB, noC] = [await thatsMe(account, atA), await thatsMe(account, atB), await notMe(account, atC)];
  check("That's me at A and B, Not me at C", yesA.ok && yesB.ok && noC.ok);
  const mine = await prisma.studentProfile.findMany({ where: { userId: account.id }, select: { id: true } });
  check("She has A and B only, and is asked nothing more", sameJson(mine.map((row) => row.id).sort(), [atA.id, atB.id].sort()) && (await ask(account)).length === 0);
  check("C keeps its student and is told nothing", (await holder(atC)) === atC.userId && (await prisma.notification.count({ where: { userId: { in: [c.owner.id, c.manager.id, c.desk.id] } } })) === 0);
  const after = await Promise.all([a, b, c].map((branch) => ledger(branch.id)));
  check("Every payment, session, settlement, attendance and enrolment is exactly as it was", sameJson(after, before));
  const [recordA] = await prisma.studentProfile.findMany({ where: { id: atA.id } });
  check("…and so is what A typed on her record", recordA.phone === atA.phone && recordA.firstName === atA.firstName && recordA.studentCode === atA.studentCode);
  check("The two people nobody is any more are gone", (await prisma.user.count({ where: { id: { in: [atA.userId, atB.userId] } } })) === 0);

  const atD = await makeStudent(d, "sara-d", { phone: number, first: "Sara" });
  check("Added at D later: the same question", same(await ask(account), [atD]));
  const again = await makeStudent(a, "sara-a-twice", { phone: number, first: "Sara" });
  check("At one centre an account takes one record: a second one there is never asked about", !about(await ask(account)).includes(again.id) && !(await thatsMe(account, again)).ok);
  const other = await makeStudent(a, "stranger-a", { phone: await freePhone() });
  check("A record that is not hers cannot be answered", !(await thatsMe(account, other)).ok && !(await notMe(account, other)).ok && !(await thatsMe(account, atC)).ok);

  await prisma.center.update({ where: { id: d.id }, data: { deletedAt: new Date(), restorableUntil: new Date(Date.now() + DAY) } });
  check("A centre that is gone asks nothing", (await ask(account)).length === 0);
  await prisma.user.update({ where: { id: account.id }, data: { bannedAt: new Date(), bannedReason: "gate", bannedBy: a.owner.id } });
  await prisma.center.update({ where: { id: d.id }, data: { deletedAt: null, restorableUntil: null } });
  check("A banned account is asked nothing", (await ask(account)).length === 0);
}

// ── 4. Attacks ──────────────────────────────────────────────────────────────

async function attacks() {
  console.log("\n4. A centre's own number, and a stranger");
  for (const first of ["A", "B"] as const) {
    const [a, b] = [await makeBranch(`atk-${first}-a`), await makeBranch(`atk-${first}-b`)];
    const [real, planted] = [await freePhone(), await freePhone()];
    // One shared person: the first centre registered her, the other attached to her by email.
    const [one, two] = first === "A" ? [a, b] : [b, a];
    const own = (branch: Branch) => (branch === a ? real : planted);
    const mineFirst = await makeStudent(one, `atk-${first}`, { phone: own(one) });
    const mineSecond = await makeStudent(two, `atk-${first}`, { phone: own(two), userId: mineFirst.userId });
    const [atA, atB] = first === "A" ? [mineFirst, mineSecond] : [mineSecond, mineFirst];
    const attacker = await confirmed(`attacker-${first}`, planted);
    const asked = await ask(attacker);
    check(`${first} registered her first — B's number is offered B's record only, never A's`, same(asked, [atB]) && !(await thatsMe(attacker, atA)).ok);
    const taken = await thatsMe(attacker, atB);
    check("…and That's me moves B's record alone: A's stays with Sara", taken.ok && (await holder(atB)) === attacker.id && (await holder(atA)) === mineFirst.userId && mineFirst.userId !== attacker.id);
    const herself = await confirmed(`real-${first}`, real);
    check("Sara, with her own number, is offered A's record and not B's", same(await ask(herself), [atA]));
  }

  // The person's own global phone opens nothing on a record it is not written on.
  const [a, b] = [await makeBranch("global-a"), await makeBranch("global-b")];
  const number = await freePhone();
  const person = await prisma.user.create({ data: { firstName: "Glo", lastName: "Bal", locale: "en", email: email("global"), phone: number } });
  const [atA, atB] = [await makeStudent(a, "global", { userId: person.id, phone: number }), await makeStudent(b, "global", { userId: person.id, phone: await freePhone() })];
  const owner = await confirmed("global-owner", number, { address: email("global-owner") });
  check("A shared person's phone counts for no record: only the number written on it does", same(await ask(owner), [atA]) && !(await thatsMe(owner, atB)).ok);

  const target = await freePhone();
  const secret = await makeStudent(a, "secret", { phone: target });
  const stranger = await signUp("stranger", target);
  check("A stranger who typed her number and did not confirm it: no question, no name, no answer", (await ask(stranger)).length === 0 && !(await thatsMe(stranger, secret)).ok && !(await notMe(stranger, secret)).ok);
  check("…and nothing in the bell", (await syncPhoneRecordNotices(prisma, stranger.id, await ask(stranger), new Date())) === 0 && (await noticesOf(stranger.id, "PHONE_RECORD_FOUND")).length === 0);

  const taken = await confirmed("already", await freePhone());
  await makeStudent(a, "already-in", { userId: taken.id, phone: target });
  const real = await confirmed("target-owner", target);
  check("A record that belongs to a login is never offered to anyone else", same(await ask(real), [secret]));
  const workspace = await makeBranch("private");
  const pupil = await makeStudent(workspace, "pupil", { phone: target });
  await prisma.organization.update({ where: { id: workspace.organizationId }, data: { ownerUserId: workspace.owner.id } });
  await prisma.center.update({ where: { id: workspace.id }, data: { kind: "PERSONAL" } });
  await prisma.membership.updateMany({ where: { centerId: workspace.id, userId: workspace.owner.id }, data: { role: "TEACHER" } });
  // BUG8 (note 37, D-BUG8-1) OLD -> NEW 2: "never one of the centres" -> asked too, as a teacher's private classes.
  const classes = (await ask(real)).find((item) => item.recordId === pupil.id);
  check("A private class is asked about too, and named as one", classes?.workspace === true && classes.teacher !== null && same(await ask(real), [secret, pupil]));
}

// ── 5. Brothers and sisters ─────────────────────────────────────────────────

async function siblings() {
  console.log("\n5. Two children, one phone");
  const [a, b] = [await makeBranch("sib-a"), await makeBranch("sib-b")];
  const [family, his] = [await freePhone(), await freePhone()];
  const [ali, omar] = [await makeStudent(a, "ali", { phone: family, first: "Ali" }), await makeStudent(a, "omar", { phone: family, first: "Omar" })];
  const [aliB, omarB] = [await makeStudent(b, "ali-b", { phone: family, first: "Ali" }), await makeStudent(b, "omar-b", { phone: family, first: "Omar" })];
  const first = await confirmed("ali", family, { address: email("ali-login") });
  const asked = await ask(first);
  check("The first child sees both children's records, each by its own name", same(asked, [ali, omar, aliB, omarB]) && asked.filter((item) => item.person.firstName === "Omar").length === 2);
  const [yes, yesB] = [await thatsMe(first, ali), await thatsMe(first, aliB)];
  check("…takes his own two, and his brother's are then out of his reach", yes.ok && yesB.ok && (await ask(first)).length === 0 && !(await thatsMe(first, omar)).ok);

  check("The second child cannot sign up with that number", await phoneHeldByAccount(prisma, family, ON));
  const second = await confirmed("omar", his, { address: email("omar-login") });
  check("…and with his own he is asked nothing yet", (await ask(second)).length === 0);
  await change(a, omar, his);
  check("His centre writes the new number on his record: he is asked about it, and only it", same(await ask(second), [omar]) && (await thatsMe(second, omar)).ok);
  check("The first child's records never moved", (await holder(ali)) === first.id && (await holder(aliB)) === first.id && (await holder(omar)) === second.id && (await holder(omarB)) === omarB.userId);
}

// ── 6. A parent ─────────────────────────────────────────────────────────────

async function parents() {
  console.log("\n6. A parent is not her child");
  const [a, b] = [await makeBranch("par-a"), await makeBranch("par-b")];
  const number = await freePhone();
  const kid = await makeStudent(a, "kid", { phone: number, parentPhone: number });
  const mother = await confirmed("mother", number, { intent: "PARENT" });
  check("Her number is the student's phone on the record: no \"That's me\"", (await ask(mother)).length === 0 && !(await thatsMe(mother, kid)).ok);
  check("…and her child is linked by the parent phone, as before", sameJson(await childrenOf(mother.id), [kid.userId]) && (await holder(kid)) !== mother.id);

  const address = email("kid-by-email");
  const byEmail = await makeStudent(a, "kid-by-email", { address });
  const parentByEmail = await signUp("mother-by-email", await freePhone(), { intent: "PARENT", address });
  check("Her email is on the child's record: she does not become the child", (await holder(byEmail)) === byEmail.userId && parentByEmail.id !== byEmail.userId && (await reload({ id: byEmail.userId })).authId === null);
  const studentAddress = email("student-by-email");
  const studentRecord = await makeStudent(a, "student-by-email", { address: studentAddress });
  const student = await signUp("student-by-email", await freePhone(), { address: studentAddress });
  check("A student's own email still links at once", student.id === studentRecord.userId);

  check("Account offers her \"I also study at a center\", whatever records exist", (await alsoStudiesState(prisma, mother, ON)) === "off" && (await alsoStudiesState(prisma, await reload(parentByEmail), ON)) === "off");
  const hers = await makeStudent(b, "mother-herself", { phone: number, first: "Mona" });
  check("Before it, not even her own record is asked about", (await ask(mother)).length === 0);
  await setAlsoStudies(prisma, mother.id);
  const asked = await ask(mother);
  check("After it she is asked, and nothing opened by itself", same(asked, [kid, hers]) && (await prisma.studentProfile.count({ where: { userId: mother.id } })) === 0 && (await alsoStudiesState(prisma, await reload(mother), ON)) === "on");
  check("The child's record says whose it is, so it is asked about once more", asked.find((item) => item.recordId === kid.id)!.childOfMine && !asked.find((item) => item.recordId === hers.id)!.childOfMine);
  check("She takes her own, and her child stays linked", (await thatsMe(mother, hers)).ok && (await notMe(mother, kid)).ok && sameJson(await childrenOf(mother.id), [kid.userId]));

  // Linked to a child without saying at sign-up what they are.
  const quiet = await freePhone();
  const child = await makeStudent(a, "quiet-kid", { parentPhone: quiet, phone: quiet });
  const nobody = await confirmed("quiet", quiet, { intent: null });
  check("Linked to a child, and never said \"student\": a parent too", sameJson(await childrenOf(nobody.id), [child.userId]) && (await ask(nobody)).length === 0 && (await alsoStudiesState(prisma, nobody, ON)) === "off");
  const studies = await makeStudent(b, "quiet-self", { userId: nobody.id, phone: null });
  check("With a student record of their own they are a student", about(await ask(nobody)).includes(child.id) && studies.userId === nobody.id && (await alsoStudiesState(prisma, nobody, ON)) === "hidden");
  const teacher = await makeTeacher(a, "mother-teaches", number);
  check("A teacher's record is asked about whoever she is", about(await ask({ id: mother.id })).includes(teacher.membership.id));
}

// ── 7. Not me ───────────────────────────────────────────────────────────────

async function notMeRules() {
  console.log("\n7. Not me, undo, and asking again");
  const a = await makeBranch("not");
  const number = await freePhone();
  const record = await makeStudent(a, "not", { phone: number });
  const user = await confirmed("not-user", number, { address: email("not-login") });
  const start = new Date();
  await notMe(user, record, start);
  const list = await phoneQuestionsForAccount(prisma, user.id, ON, start);
  check("It leaves the questions, and Account can undo it for 7 days", list.questions.length === 0 && list.undoable.length === 1 && list.undoable[0].until.getTime() === start.getTime() + 7 * DAY && PHONE_QUESTION.undoDays === 7);
  const { answerId } = list.undoable[0];
  const stranger = await confirmed("not-stranger", await freePhone());
  check("Nobody else can undo it", !(await undoNotMe(prisma, { userId: stranger.id, answerId })).ok);
  check("After 7 days it is refused, and not offered", !(await undoNotMe(prisma, { userId: user.id, answerId }, new Date(start.getTime() + 7 * DAY + 1000))).ok && (await phoneQuestionsForAccount(prisma, user.id, ON, new Date(start.getTime() + 7 * DAY + 1000))).undoable.length === 0);
  check("Within them the question is back", (await undoNotMe(prisma, { userId: user.id, answerId }, new Date(start.getTime() + 6 * DAY))).ok && same(await ask(user), [record]));
  check("…once", !(await undoNotMe(prisma, { userId: user.id, answerId })).ok);

  const putBack = async () => {
    await change(a, record, await freePhone());
    await change(a, record, number);
  };
  await notMe(user, record);
  await prisma.studentProfile.update({ where: { id: record.id }, data: { phone: number } });
  check("Saving the same number again asks nothing", (await ask(user)).length === 0);
  await putBack();
  const firstTime = same(await ask(user), [record]);
  await notMe(user, record);
  await putBack();
  const secondTime = same(await ask(user), [record]);
  await notMe(user, record);
  await putBack();
  check("Changed and put back, the centre is asked for again — twice", firstTime && secondTime && PHONE_QUESTION.repeats === 2);
  check("The third time in 30 days it is not, and the centre is not told", (await ask(user)).length === 0 && sameJson(await change(a, record, null), { ok: true, changed: true }) && sameJson(await change(a, record, number), { ok: true, changed: true }));
  check("…after the 30 days it is", same(await ask(user, ON, new Date(Date.now() + 31 * DAY)), [record]) && PHONE_QUESTION.repeatDays === 30);

  // Unlink takes the record off a login: the login is not asked about it again at once.
  const [numberTwo, b] = [await freePhone(), await makeBranch("unlink")];
  const linked = await makeStudent(b, "unlink", { phone: numberTwo });
  const owner = await confirmed("unlink-login", numberTwo);
  await thatsMe(owner, linked);
  const unlinked = await unlinkAccount(prisma, { centerId: b.id, actorUserId: b.owner.id, userId: owner.id, relation: "student" });
  const login = await prisma.user.findUniqueOrThrow({ where: { authId: owner.authId! } });
  check("Unlink still works, and does not undo itself through the question", unlinked.ok && (await holder(linked)) !== login.id && (await ask(login)).length === 0);
}

// ── 8. A centre changes the number ──────────────────────────────────────────

async function changes() {
  console.log("\n8. A centre changes a student's phone");
  const [a, b] = [await makeBranch("chg-a"), await makeBranch("chg-b")];
  const [wrong, right, third] = [await freePhone(), await freePhone(), await freePhone()];
  const [record, elsewhere] = [await makeStudent(a, "chg", { phone: wrong }), await makeStudent(b, "chg-b", { phone: wrong })];
  const teacher = await makeTeacher(a, "chg-teacher", null);
  await makeHistory(a, record.id, teacher.user.id);
  const before = await ledger(a.id);
  const [early, late] = [await confirmed("chg-wrong", wrong), await confirmed("chg-right", right)];

  await notMe(early, record);
  const [askedBefore] = [await ask(early)];
  check("Nobody pressed That's me: the change needs no question of staff", same(askedBefore, [elsewhere]) && sameJson(await change(a, record, right), { ok: true, changed: true }));
  check("…the new number is asked at once, the old one no more", same(await ask(late), [record]) && !about(await ask(early)).includes(record.id));
  await change(a, record, wrong);
  check("…and back again", !about(await ask(late)).includes(record.id) && about(await ask(early)).includes(record.id));

  check("Now she presses That's me at both centres", (await thatsMe(early, record)).ok && (await thatsMe(early, elsewhere)).ok);
  const asks = await change(a, record, right);
  check("Someone pressed it: staff are asked whose the number is, and nothing is saved", sameJson(asks, { ok: false, error: "askWhose" }) && (await phoneOn(record)) === wrong && (await holder(record)) === early.id);
  check("The same number is no change, and asks nothing", sameJson(await change(a, record, wrong), { ok: true, changed: false }));

  const renumbered = await change(a, record, third, "sameStudent");
  check("Same student, new number: the centre's copy changes, the link stays", renumbered.ok && (await phoneOn(record)) === third && (await holder(record)) === early.id && (await reload(early)).phone === wrong);
  const [row] = await prisma.studentProfile.findMany({ where: { id: record.id }, include: { user: true } });
  check("…and the centre's page does not show the account's own number", linkedAccountOf(row).linked && (linkedAccountOf(row) as { phone: string | null }).phone === null);

  const separated = await change(a, record, right, "wrongPerson");
  const holderNow = await reload({ id: await holder(record) });
  check("Wrong person: the record leaves the account, for a person with no login", separated.ok && holderNow.id !== early.id && holderNow.authId === null && holderNow.phone === null);
  check("…the centre loses nothing", sameJson(await ledger(a.id), before));
  check("…the account keeps its other centre, and gets one short notice", (await holder(elsewhere)) === early.id && (await noticesOf(early.id, "RECORD_UNLINKED")).length === 1 && !about(await ask(early)).includes(record.id));
  check("…and the new number gets the question", same(await ask(late), [record]) && (await thatsMe(late, record)).ok && (await holder(record)) === late.id && sameJson(await ledger(a.id), before));

  check("Another centre's record cannot be changed from here", sameJson(await change(b, record, wrong), { ok: false, error: "notFound" }) && (await phoneOn(record)) === right);

  // The limit.
  const limited = await makeStudent(a, "limit", { phone: await freePhone() });
  const perHour = LIMITS.studentPhoneChangePerStudent.default;
  const started = new Date();
  const three = [];
  for (let index = 0; index < 3; index += 1) three.push(await change(a, limited, await freePhone(), null, perHour));
  const last = (await phoneOn(limited))!;
  const fourth = await change(a, limited, await freePhone(), null, perHour, new Date(started.getTime() + 36 * MINUTE));
  check("Three changes an hour, and the fourth is refused with the minutes left", perHour === 3 && three.every((answer) => answer.ok) && !fourth.ok && fourth.error === "tooManyPhoneChanges" && (fourth.minutes === 24 || fourth.minutes === 25), fourth);
  check("…saving without a change still works, however the number is typed", (await change(a, limited, normalizePhone(`0${last.slice(3)}`), null, perHour)).ok && (await phoneOn(limited)) === last);
  check("…and an hour later it is allowed", (await change(a, limited, await freePhone(), null, perHour, new Date(Date.now() + 61 * MINUTE))).ok);
  const pair = await makeStudent(a, "pair", { phone: await freePhone() });
  const [x, y] = [await freePhone(), await freePhone()];
  const together = await Promise.all([change(a, pair, x, null, 1), change(a, pair, y, null, 1)]);
  check("Two at the same moment count as two", together.filter((answer) => answer.ok).length === 1 && together.some((answer) => !answer.ok && answer.error === "tooManyPhoneChanges"), together);
}

// ── 9. One moment ───────────────────────────────────────────────────────────

async function races() {
  console.log("\n9. Two people, one record, one moment");
  const a = await makeBranch("race");
  let single = true;
  for (let round = 0; round < 4; round += 1) {
    const [x, y] = [await freePhone(), await freePhone()];
    const record = await makeStudent(a, `race-${round}`, { phone: x });
    const [one, two] = [await confirmed(`race-${round}-x`, x), await confirmed(`race-${round}-y`, y)];
    // The centre corrects the number from X to Y while X answers, and Y answers.
    const [first, corrected, second] = await Promise.all([
      thatsMe(one, record),
      change(a, record, y),
      new Promise((resolve) => setTimeout(resolve, round * 10)).then(() => thatsMe(two, record)),
    ]);
    const now = await holder(record);
    const winners = [first.ok, second.ok].filter(Boolean).length;
    const consistent = first.ok ? now === one.id : second.ok ? now === two.id : now === record.userId;
    if (winners > 1 || !consistent || (!corrected.ok && !["askWhose", "recordChanged"].includes(corrected.error))) single = false;
  }
  check("Two accounts press That's me while the number changes hands: never both, and the record is where the answer says", single);
  const number = await freePhone();
  const record = await makeStudent(a, "race-twice", { phone: number });
  const user = await confirmed("race-twice", number, { address: email("race-twice-login") });
  const taps = await Promise.all([thatsMe(user, record), thatsMe(user, record), notMe(user, record)]);
  check("Pressed three times at once, one answer counts", taps.filter((tap) => tap.ok).length === 1, taps);
}

// ── 10. The student's own new number ────────────────────────────────────────

async function newNumber() {
  console.log("\n10. A student gets a new number");
  const [a, b] = [await makeBranch("num-a"), await makeBranch("num-b")];
  const old = await freePhone();
  const [atA, atB] = [await makeStudent(a, "num-a", { phone: old }), await makeStudent(b, "num-b", { phone: old })];
  const user = await confirmed("num", old);
  await thatsMe(user, atA);
  await thatsMe(user, atB);
  check("Nothing to send while the centres have the number", (await shareAsk(prisma, user.id, ON)) === null);

  const changeOwn = async (number: string) => {
    const saved = await updateAccountProfile(prisma, user.id, { firstName: "Gate", lastName: "num", firstNameAr: "بوابة", lastNameAr: "رقم", phone: number, locale: "en" }, ON);
    if (!saved.ok) throw new Error("fixture: account phone refused");
    return confirm(user, number);
  };
  const noteCount = () => prisma.notification.count({ where: { kind: "STUDENT_NEW_NUMBER", userId: { in: [a, b].flatMap((branch) => [branch.owner.id, branch.manager.id, branch.desk.id]) } } });
  const next = await freePhone();
  await changeOwn(next);
  check("Confirmed: the links stay and no centre's record changes", (await reload(user)).phone === next && (await phoneOn(atA)) === old && (await phoneOn(atB)) === old && (await holder(atA)) === user.id && (await holder(atB)) === user.id);
  const asked = await shareAsk(prisma, user.id, ON);
  check("One question, naming the centres they are linked to", sameJson(asked?.centers.map((center) => center.id).sort(), [a.id, b.id].sort()));
  check("Not while phones are not verified", (await shareAsk(prisma, user.id, UNPROVED)) === null);
  check("No: nobody is told, and it is not asked again", sameJson(await answerShareAsk(prisma, { userId: user.id, send: false }, ON), { ok: true, sentTo: 0 }) && (await shareAsk(prisma, user.id, ON)) === null && (await noteCount()) === 0 && (await prisma.studentNewNumber.count({ where: { centerId: { in: [a.id, b.id] } } })) === 0);
  check("…nor can it be answered twice", !(await answerShareAsk(prisma, { userId: user.id, send: true }, ON)).ok);

  const waiting = (branch: Branch, record: { id: string }) => waitingNewNumber(prisma, { centerId: branch.id, studentProfileId: record.id }, ON);
  const second = await freePhone();
  await changeOwn(second);
  check("Yes: each centre has it waiting on the student's page", sameJson(await answerShareAsk(prisma, { userId: user.id, send: true }, ON), { ok: true, sentTo: 2 }) && (await waiting(a, atA))?.phone === second && (await waiting(b, atB))?.phone === second && (await phoneOn(atA)) === old);
  check("…its Owner and Manager are told, not the desk", (await noteCount()) === 4 && (await noticesOf(a.desk.id, "STUDENT_NEW_NUMBER")).length === 0 && (await noticesOf(a.owner.id, "STUDENT_NEW_NUMBER")).every((notice) => notice.centerId === a.id));
  check("A centre sees its own line only", (await waitingNewNumber(prisma, { centerId: b.id, studentProfileId: atA.id }, ON)) === null);
  const stale = (await waiting(a, atA))!;
  const answer = (branch: Branch, record: { id: string }, id: string, use: boolean) =>
    answerNewNumber(prisma, { centerId: branch.id, studentProfileId: record.id, newNumberId: id, actorUserId: branch.desk.id, use }, ON);
  check("…and cannot answer another's", !(await answer(b, atA, stale.id, true)).ok);

  const newest = await freePhone();
  await changeOwn(newest);
  check("Changed again: the older one is not offered while the new one is unanswered", (await waiting(a, atA)) === null);
  await answerShareAsk(prisma, { userId: user.id, send: true }, ON);
  const [lineA, lineB] = [(await waiting(a, atA))!, (await waiting(b, atB))!];
  check("A newer number replaces the one still waiting", lineA.phone === newest && lineA.id !== stale.id && !(await answer(a, atA, stale.id, true)).ok);
  const used = await answer(a, atA, lineA.id, true);
  const ignored = await answer(b, atB, lineB.id, false);
  check("A uses it, B ignores it: A has the new number, B the old one, both links stay", used.ok && ignored.ok && (await phoneOn(atA)) === newest && (await phoneOn(atB)) === old && (await holder(atA)) === user.id && (await holder(atB)) === user.id);
  check("…and nothing waits any more", (await waiting(a, atA)) === null && (await waiting(b, atB)) === null && !(await answer(a, atA, lineA.id, true)).ok);
  check("Use it does not count toward the three changes an hour", (await change(a, atA, await freePhone(), "sameStudent", 1)).ok);

  const parent = await confirmed("num-parent", await freePhone(), { intent: "PARENT" });
  check("Somebody at no centre is not asked", (await shareAsk(prisma, parent.id, ON)) === null);
}

// ── 11. A released number ───────────────────────────────────────────────────

async function released() {
  console.log("\n11. A number KayEdu released");
  const a = await makeBranch("rel");
  const admin = await prisma.user.create({ data: { firstName: "Gate", lastName: "Admin", locale: "en", email: email("admin"), isPlatformAdmin: true, authId: randomUUID() } });
  authIds.add(admin.authId!);
  const number = await freePhone();
  const record = await makeStudent(a, "rel", { phone: number });
  const old = await confirmed("rel-old", number, { address: email("rel-old-login") });
  const freed = await releasePhone(prisma, { actorUserId: admin.id, userId: old.id, reason: "New owner" });
  const owner = await confirmed("rel-new", number);
  check("Its new owner is not asked about a record it was written on before", freed.ok && (await ask(owner)).length === 0 && !(await thatsMe(owner, record)).ok);
  await prisma.studentProfile.update({ where: { id: record.id }, data: { phone: number } });
  check("…saving the same number changes nothing", (await ask(owner)).length === 0);
  await change(a, record, await freePhone());
  await change(a, record, number);
  check("…and is, once the centre writes it again", same(await ask(owner), [record]));
}

// ── 12. Teachers ────────────────────────────────────────────────────────────

async function teachers() {
  console.log("\n12. Teachers");
  const [a, b, c] = [await makeBranch("tch-a"), await makeBranch("tch-b"), await makeBranch("tch-c")];
  const number = await freePhone();
  const [atA, atB] = [await makeTeacher(a, "tch-a", number), await makeTeacher(b, "tch-b", number)];
  const pupil = await makeStudent(a, "tch-pupil");
  await makeHistory(a, pupil.id, atA.user.id);
  const before = await ledger(a.id);
  const login = await confirmed("tch", number, { intent: "TEACHER" });
  const asked = await ask(login);
  check("A teacher is asked the same question", sameJson(about(asked), [atA.membership.id, atB.membership.id].sort()) && asked.every((item) => item.kind === "teacher"));
  check("A record with classes and payouts takes the whole login along; one without moves by itself", asked.find((item) => item.recordId === atA.membership.id)!.movesLogin && !asked.find((item) => item.recordId === atB.membership.id)!.movesLogin);
  const yes = await answerThatsMe(prisma, { userId: login.id, recordId: atA.membership.id }, ON);
  const person = await prisma.user.findUniqueOrThrow({ where: { authId: login.authId! } });
  check("That's me: the login is that teacher now, and not one row of A changed", yes.ok && yes.userId === atA.user.id && person.id === atA.user.id && person.phone === number && sameJson(await ledger(a.id), before));
  const more = await answerThatsMe(prisma, { userId: person.id, recordId: atB.membership.id }, ON);
  check("…and B's record follows", more.ok && (await prisma.membership.findUniqueOrThrow({ where: { id: atB.membership.id } })).userId === person.id);
  const atC = await makeTeacher(c, "tch-c", number);
  const pupilC = await makeStudent(c, "tch-pupil-c");
  await makeHistory(c, pupilC.id, atC.user.id);
  check("A third one with a history of its own cannot come along: it is not offered (docs/05, entry 24)", !about(await ask(person)).includes(atC.membership.id) && !(await answerThatsMe(prisma, { userId: person.id, recordId: atC.membership.id }, ON)).ok);
  const staff = await freePhone();
  const desk = await prisma.user.create({ data: { firstName: "De", lastName: "Sk", locale: "en", email: email("desk") } });
  await prisma.membership.create({ data: scopedData(a.id, { userId: desk.id, role: "RECEPTIONIST", phone: staff, joinedAt: new Date() }) });
  const typed = await confirmed("staff-phone", staff, { intent: "TEACHER" });
  check("Staff join by invitation only: their number asks nothing", (await ask(typed)).length === 0);
}

// ── 13. The bell, the trail, the screens ────────────────────────────────────

async function trail() {
  console.log("\n13. The bell, the trail and the screens");
  const a = await makeBranch("bell");
  const number = await freePhone();
  const record = await makeStudent(a, "bell", { phone: number });
  const user = await confirmed("bell", number, { address: email("bell-login") });
  const questions = await ask(user);
  const [first, second] = [await syncPhoneRecordNotices(prisma, user.id, questions, new Date()), await syncPhoneRecordNotices(prisma, user.id, questions, new Date())];
  const [notice] = await noticesOf(user.id, "PHONE_RECORD_FOUND");
  check("One notice a question, however often the bell is read, and it holds ids only", first === 1 && second === 0 && sameJson(notice.payload, { recordId: record.id }) && notice.centerId === a.id);
  check("It is shown while the question is open…", (await hiddenPhoneRecordNoticeIds(prisma, user.id, questions)).length === 0);
  await thatsMe(user, record);
  check("…and hidden once it is answered", sameJson(await hiddenPhoneRecordNoticeIds(prisma, user.id, await ask(user)), [notice.id]));
  const subjects = await loadNotificationSubjects(prisma, [{ ...notice, kind: "STUDENT_NEW_NUMBER", payload: { studentProfileId: record.id } }], "en");
  check("A centre's notice names its own student", subjects.studentRecords.size === 1);

  const rows = await prisma.auditLog.findMany({ where: { OR: [{ action: { startsWith: "person.phone." } }, { action: { startsWith: "student.phone." } }], actorUserId: { in: (await prisma.user.findMany({ where: { OR: [{ email: { startsWith: RUN } }, { authId: { in: [...authIds] } }] }, select: { id: true } })).map((row) => row.id) } } });
  const actions = ["person.phone.yes", "person.phone.no", "person.phone.undo", "student.phone.change", "student.phone.share"];
  check("Every answer and every change left its row", actions.every((action) => rows.some((row) => row.action === action)), [...new Set(rows.map((row) => row.action))]);
  check("…kept 5 years", actions.every((action) => isClassifiedAuditAction(action) && auditRetentionTier(action) === "FIVE_YEARS"));
  const written = JSON.stringify(rows.map(({ before, after }) => [before, after]));
  check("…with ids only: no number, no name", ![...phones].some((value) => written.includes(value.slice(3))) && !/Sara|Kid|Gate/.test(written));
  check("A centre's own trail holds none of the answers", rows.every((row) => row.action.startsWith("person.phone.") === (row.centerId === null)));

  const actionFile = "app/[locale]/(auth)/phone-record-actions.ts";
  const exported = code(actionFile).split("export async function ").slice(1);
  check("Five actions, each for the signed-in person only, each rate limited", exported.length === 5 && exported.every((body) => /await caller\(\)/.test(body) && /await allowed\(user\.id\)/.test(body) && !/formData\.get|userId: parsed/.test(body)));
  check("What a question shows is the centre's name and the name on its record", /branch: branchName\(branch, locale\),\s*person: displayName\(person, locale\),\s*childOfMine,\s*\}\)/.test(code("lib/phone-question-view.ts")));
  const app = [...files("app"), ...files("components")];
  const using = (pattern: RegExp) => app.filter((path) => pattern.test(code(path))).sort();
  check("…and no screen is given more", using(/<PhoneQuestionsList/).every((path) => /<PhoneQuestionsList \{\.\.\.phoneQuestionViews\(questions, locale\)\}/.test(code(path))) && using(/personId/).filter((path) => /phone-records|your-centers|account/.test(path)).length === 0);
  check("The parent portal only links to it", using(/<PhoneQuestionsNotice/).includes("app/[locale]/(parent)/parent/page.tsx") && !/action|"use server"/.test(code("components/phone-records/phone-questions-notice.tsx")));
  check("Not me asks \"Are you sure?\"", /label=\{t\("no"\)\}[\s\S]*title=\{t\("noTitle"\)\}[\s\S]*action=\{no\}/.test(code("components/phone-records/phone-questions-list.tsx")) && JSON.parse(read("messages/en.json")).PhoneRecords.noTitle === "Are you sure?");

  // BUG8: private teachers are named beside the centers, because they ask too now.
  const quoted = "When you confirm your number, KayEdu shows you the centers and private teachers that registered a student with it. You choose which records are yours. They cannot see each other's records.";
  for (const locale of ["en", "ar"] as const) {
    const texts = JSON.parse(read(`messages/${locale}.json`));
    const line: string = texts.Auth.register.phoneRecords;
    // ADD7: the Privacy page says the same and names one place more, the centers where a teacher brought a private student.
    const [end, more] = locale === "ar"
      ? [" بهذا الرقم.", " بهذا الرقم، والمراكز التي أحضر إليها مدرّس طالبًا بهذا الرقم."]
      : [" with it.", " with it, and the centers where a teacher brought one with it."];
    const onPrivacy = line.replace(end, more);
    check(`The founder's sentence is under the phone field and in Account (${locale})`, (locale === "ar" || line === quoted) && texts.Account.profile.phoneRecords === line);
    check(`…and on the Privacy page, with the centers a teacher brings a student to (${locale})`, line.split(end).length === 2 && JSON.stringify(texts.LegalPages.privacy).includes(onPrivacy));
    check(`The words of the prompt (${locale})`, locale === "ar"
      ? texts.PhoneRecords.yes === "هذا أنا" && texts.PhoneRecords.no === "ليس أنا"
      : texts.PhoneRecords.yes === "That's me" && texts.PhoneRecords.no === "Not me" && texts.Students.phoneChange.hint === "New number? Change it here. Don't add the student again." &&
        texts.Students.newNumber.title === "This student has a new number" && texts.Students.newNumber.use === "Use it" && texts.Students.newNumber.ignore === "Ignore" &&
        texts.PhoneRecords.account.also === "I also study at a center" && /Send .*to your centers\?/.test(texts.PhoneRecords.share.title) &&
        texts.Auth.errors.phoneHasAccount.endsWith("Sharing a phone with a brother or sister? Use another number, and ask your center to write it on your record.") &&
        /confirm their number in their KayEdu account/.test(texts.AccountLink.errors.recordElsewhere));
  }
  check("Whoever picks Parent does not see it", /\{phoneLinks && intent !== "PARENT" \? <p[^>]*>\{t\("register\.phoneRecords"\)\}/.test(code("app/[locale]/(auth)/register/register-form.tsx")) && /asksAboutRecords=\{signupPhoneAutoLinkEnabled\(\) && alsoStudies !== "off"\}/.test(code("app/[locale]/account/page.tsx")));
  const edit = code("app/[locale]/(center)/students/actions.ts");
  check("The edit form saves nothing until the phone may be saved", edit.indexOf("await changeStudentPhone(tx") > 0 && edit.indexOf("await changeStudentPhone(tx") < edit.indexOf("if (!changed.ok) return changed;") && /limitValue\("studentPhoneChangePerStudent"\)/.test(edit));
  const linkers = files("lib").filter((path) => /findLinkTarget\([^)]*phone/.test(code(path)));
  check("No sign-up links by phone any more", linkers.length === 0, linkers);

  const migration = readdirSync(join(ROOT, "prisma/migrations")).find((name) => name.endsWith("_go3_phone_answers"))!;
  const sql = read(`prisma/migrations/${migration}/migration.sql`).replace(/--.*$/gm, "");
  check("The migration only adds, with RLS on its two tables", !/DROP (TABLE|COLUMN|INDEX|TYPE)/i.test(sql) && ["PhoneAnswer", "StudentNewNumber"].every((table) => sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)));
}

const studyDetails = () => linkedStudyCases(prisma, check);
const privateClasses = () => workspaceQuestionCases(prisma, check);

async function main() {
  await cleanup();
  // Each on its own fixtures: one that breaks does not hide the others.
  for (const part of [shapes, adding, sara, attacks, siblings, parents, notMeRules, changes, races, newNumber, released, teachers, trail, studyDetails, privateClasses]) {
    await part().catch((error: unknown) => check(`${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? error.message).slice(-900) : String(error)));
  }
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup();
    await restoreCodeDay();
    await prisma.$disconnect();
    if (failures > 0) {
      console.error(`\n${failures} phone match check(s) failed.`);
      process.exit(1);
    }
    console.log("\nAll phone match checks passed.");
  });
