import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";

// Relative imports on purpose — `npm run check:people` runs the import outside
// the Next.js runtime (the lib/db/students.ts reasoning).
import { catalogLabel, normalizeCatalogName } from "../catalog.ts";
import { displayName } from "../person-name.ts";
import { checkRateLimits } from "../rate-limit.ts";
import { unpacksWithin } from "../xlsx-guard.ts";
import { studentCreateSchema, teacherCreateSchema, type SamePerson } from "../validation/people.ts";
import { writeAuditRow } from "./audit-row.ts";
import { centerEducationSystems, centerGrades, listCatalogSubjects } from "./catalog.ts";
import { studyMismatch } from "../grade-warning.ts";
import { MatchGoneError, describeMatch, resolveContact } from "./identity.ts";
import { samePersonStep, sameStudentIn } from "./private-ends.ts";
import { gradeLabel, systemLabel } from "./staff-add.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { writeNewStudent } from "./student-writes.ts";
import { addTeacherMembership, isUniqueViolation } from "./teacher-membership.ts";

/**
 * **Import from Excel (AA9, T3 — D-AA9).** A branch adds many students, or
 * many teachers, from a filled template — their records only, never a class or
 * an enrolment. The rules, here and nowhere else:
 *
 * 1. **The template** — one sheet, a header row in the page's language (either
 *    language reads back), a note on every header, and a second sheet "Lists"
 *    with the allowed grades, education systems and subjects (this branch's
 *    own names) and yes / no. Phone columns are text, so a leading 0 stays.
 * 2. **The file** — an .xlsx of at most 2 MB and 1,000 rows, parsed on the
 *    server (exceljs). The header row must be the template's.
 * 3. **Every row is checked as the form checks it** — the same zod schema
 *    (`studentCreateSchema` / `teacherCreateSchema`: the AA1 name rules,
 *    lib/phone.ts), a grade, system or subject read by its name in either
 *    language, and the duplicate rules of adding one by hand (rule 4):
 *    `resolveContact`, then `describeMatch` — a match by global email only may
 *    be linked; someone already registered here (a phone or an email match)
 *    is refused; two people at once is a conflict. Within the file, a repeated
 *    phone or email is refused on its second row.
 * 4. **Nothing is written by the preview.** "Import N rows" sends the same file
 *    again (its sha256 must be the previewed one); everything is checked again
 *    and the valid rows are written through **the form's own writers**
 *    (`writeNewStudent`, `addTeacherMembership`), in batches of 50 per
 *    transaction — a batch that fails is retried row by row, so one bad row
 *    never sinks 49 — each with its normal audit rows, then one
 *    `student.import` / `teacher.import` row with the counts (ids only).
 *    **ADD7 (D-ADD7-14):** a row whose phone a teacher typed for a student here is not
 *    decided by the file: the preview asks "Is it the same person?", and the answers come
 *    with the import. *Yes* puts the row's contact on that one record, and its name, grade
 *    and system stay as they are here; *No* is a new student; no answer, no import.
 * 5. **Rate limits, per staff member** — `peopleImportPerUser` (and per branch,
 *    `peopleImportPerCenter`), one count per preview and per import; the row
 *    lookups run on that budget (`budget: "import"`), not the per-minute one.
 *
 * The caller has checked `student.manage` / `teacher.manage` at a branch.
 */

type Db = PrismaClient;

export type ImportKind = "students" | "teachers";

export const IMPORT_LIMITS = {
  maxRows: 1000,
  maxBytes: 2 * 1024 * 1024,
  /** What the file may unpack to — far above any real template (UI1, D-UI1-10). */
  maxUnpackedBytes: 40 * 1024 * 1024,
  batchSize: 50,
} as const;

/** The data validation lists' reach — the template's rows. */
const TEMPLATE_ROWS = IMPORT_LIMITS.maxRows;

type ListName = "grades" | "systems" | "subjects" | "yesNo";
type Column = { key: string; list?: ListName; phone?: boolean; required?: boolean };

export const STUDENT_COLUMNS: readonly Column[] = [
  { key: "firstName", required: true },
  { key: "lastName", required: true },
  { key: "firstNameAr", required: true },
  { key: "lastNameAr", required: true },
  { key: "phone", phone: true },
  { key: "altPhone", phone: true },
  { key: "email" },
  { key: "grade", list: "grades" },
  { key: "educationSystem", list: "systems" },
  { key: "parentFirstName" },
  { key: "parentLastName" },
  { key: "parentFirstNameAr" },
  { key: "parentLastNameAr" },
  { key: "parentPhone", phone: true },
  { key: "parentAltPhone", phone: true },
];

export const TEACHER_COLUMNS: readonly Column[] = [
  { key: "firstName", required: true },
  { key: "lastName", required: true },
  { key: "firstNameAr", required: true },
  { key: "lastNameAr", required: true },
  { key: "phone", phone: true },
  { key: "altPhone", phone: true },
  { key: "email" },
  { key: "defaultSubject", list: "subjects" },
  { key: "trusted", list: "yesNo" },
];

export function importColumns(kind: ImportKind): readonly Column[] {
  return kind === "students" ? STUDENT_COLUMNS : TEACHER_COLUMNS;
}

/** A column's header in both languages, and its note in the template's (UI strings come from the messages). */
export type ImportTexts = {
  locale: "ar" | "en";
  sheet: string;
  listsSheet: string;
  headers: Record<string, { en: string; ar: string }>;
  notes: Record<string, string>;
  listHeaders: Record<ListName, string>;
  yes: { en: string; ar: string };
  no: { en: string; ar: string };
};

// ── The lists (this branch's own names) ─────────────────────────────────────

type ListEntry = { id: string; nameAr: string; nameEn: string; displayNameAr?: string | null; displayNameEn?: string | null };

export type ImportLists = { grades: ListEntry[]; systems: ListEntry[]; subjects: ListEntry[] };

/** What a row may name: the branch's grades and systems on offer (as the form), every active subject. */
export async function importLists(db: Db, centerId: string): Promise<ImportLists> {
  const [grades, systems, subjects] = await Promise.all([
    centerGrades(db, centerId),
    centerEducationSystems(db, centerId),
    listCatalogSubjects(db),
  ]);
  return {
    grades: grades.filter((row) => row.catalogActive),
    systems: systems.filter((row) => row.catalogActive),
    subjects,
  };
}

/** Every name an entry answers to — both languages, and the branch's own names — normalized. */
function nameKeys(entry: ListEntry): string[] {
  return [entry.nameEn, entry.nameAr, entry.displayNameEn, entry.displayNameAr]
    .map((value) => normalizeCatalogName(value)?.toLowerCase())
    .filter((value): value is string => Boolean(value));
}

function indexByName(entries: readonly ListEntry[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const entry of entries) for (const key of nameKeys(entry)) if (!index.has(key)) index.set(key, entry.id);
  return index;
}

// ── The template ────────────────────────────────────────────────────────────

/** The .xlsx a branch fills in: one sheet with notes, and "Lists" with the allowed values. */
export async function buildImportTemplate(kind: ImportKind, texts: ImportTexts, lists: ImportLists): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "KayEdu";
  const rtl = texts.locale === "ar";
  const columns = importColumns(kind);
  const sheet = workbook.addWorksheet(texts.sheet, { views: [{ state: "frozen", ySplit: 1, rightToLeft: rtl }] });
  sheet.columns = columns.map((column) => ({
    header: texts.headers[column.key][texts.locale],
    key: column.key,
    width: 24,
    // A phone stays text, so 010… keeps its 0.
    style: column.phone ? { numFmt: "@" } : {},
  }));
  const header = sheet.getRow(1);
  header.font = { bold: true };
  columns.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.note = texts.notes[column.key];
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: column.required ? "FFFDE68A" : "FFE2E8F0" } };
  });

  const listsSheet = workbook.addWorksheet(texts.listsSheet, { views: [{ rightToLeft: rtl }] });
  const listColumns: { name: ListName; values: string[] }[] = [];
  const label = (entry: ListEntry) => catalogLabel(texts.locale, entry, entry);
  if (kind === "students") {
    listColumns.push({ name: "grades", values: lists.grades.map(label) });
    listColumns.push({ name: "systems", values: lists.systems.map(label) });
  } else {
    listColumns.push({ name: "subjects", values: lists.subjects.map(label) });
    listColumns.push({ name: "yesNo", values: [texts.yes[texts.locale], texts.no[texts.locale]] });
  }
  listColumns.forEach((list, index) => {
    const column = listsSheet.getColumn(index + 1);
    column.width = 28;
    listsSheet.getCell(1, index + 1).value = texts.listHeaders[list.name];
    listsSheet.getCell(1, index + 1).font = { bold: true };
    list.values.forEach((value, row) => {
      listsSheet.getCell(row + 2, index + 1).value = value;
    });
  });

  // A dropdown on each list column, pointing at its "Lists" range.
  const letter = (n: number) => String.fromCharCode(64 + n);
  const quoted = `'${texts.listsSheet.replace(/'/g, "''")}'`;
  columns.forEach((column, index) => {
    if (!column.list) return;
    const at = listColumns.findIndex((list) => list.name === column.list);
    const size = Math.max(listColumns[at].values.length, 1);
    const range = `${quoted}!$${letter(at + 1)}$2:$${letter(at + 1)}$${size + 1}`;
    for (let row = 2; row <= TEMPLATE_ROWS + 1; row += 1) {
      sheet.getCell(row, index + 1).dataValidation = { type: "list", allowBlank: true, formulae: [range] };
    }
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// ── Reading a file ──────────────────────────────────────────────────────────

export type ImportFileError = "unreadable" | "wrongTemplate" | "tooManyRows" | "empty" | "tooLarge";

type ParsedRow = { row: number; values: Record<string, string> };

function cellText(cell: ExcelJS.Cell): string {
  const text = typeof cell.text === "string" ? cell.text : String(cell.value ?? "");
  return text.replace(/\s+/g, " ").trim();
}

const headerKey = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/** The file's rows, or why it cannot be read. Never throws on a bad file. */
export async function parseImportFile(
  kind: ImportKind,
  bytes: Uint8Array,
  headers: ImportTexts["headers"],
): Promise<{ ok: true; rows: ParsedRow[] } | { ok: false; error: ImportFileError; column?: string }> {
  if (bytes.byteLength > IMPORT_LIMITS.maxBytes) return { ok: false, error: "tooLarge" };
  // Before the parser, which would unpack whatever it is given.
  if (!unpacksWithin(bytes, IMPORT_LIMITS.maxUnpackedBytes)) return { ok: false, error: "unreadable" };
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return { ok: false, error: "unreadable" };
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return { ok: false, error: "unreadable" };
  const columns = importColumns(kind);
  const headerRow = sheet.getRow(1);
  for (const [index, column] of columns.entries()) {
    const typed = headerKey(cellText(headerRow.getCell(index + 1)));
    const expected = headers[column.key];
    if (!expected || (typed !== headerKey(expected.en) && typed !== headerKey(expected.ar))) {
      return { ok: false, error: "wrongTemplate", column: column.key };
    }
  }
  const rows: ParsedRow[] = [];
  let tooMany = false;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1 || tooMany) return;
    const values: Record<string, string> = {};
    let any = false;
    columns.forEach((column, index) => {
      const text = cellText(row.getCell(index + 1));
      values[column.key] = text;
      if (text) any = true;
    });
    if (!any) return;
    if (rows.length >= IMPORT_LIMITS.maxRows) {
      tooMany = true;
      return;
    }
    rows.push({ row: rowNumber, values });
  });
  if (tooMany) return { ok: false, error: "tooManyRows" };
  if (rows.length === 0) return { ok: false, error: "empty" };
  return { ok: true, rows };
}

/** The file's fingerprint: "Import N rows" must send the file that was previewed. */
export function importFingerprint(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// ── Checking the rows ───────────────────────────────────────────────────────

export type ImportRowIssue = { row: number; name: string; column: string; message: string; params?: Record<string, string | number> };
export type ImportValidRow = {
  row: number;
  name: string;
  link: boolean;
  /**
   * BUG3 (note 12) — the row is linked to an existing person whose own account
   * has another grade or education system than the file: both are named, and
   * the row is still imported. Only for a person shown by name here (D-08).
   */
  differs?: { file: string; account: string }[];
};

/** ADD7: a row to be answered before it can be imported. */
export type ImportQuestion = { row: number; name: string; people: SamePerson[] };
/** Row number → the student it is, or "no". */
export type ImportAnswers = ReadonlyMap<number, string>;

type StudentPlan = {
  kind: "students";
  row: number;
  name: string;
  /** ADD7: the student here that this row is; nobody new is made. */
  sameId?: string;
  linkUserId: string | null;
  /** The match is described with a name here (D-08 (b)): the record takes the person's own name. */
  seedPersonName: boolean;
  data: ReturnType<typeof studentCreateSchema.parse>;
};
type TeacherPlan = {
  kind: "teachers";
  row: number;
  name: string;
  linkUserId: string | null;
  data: ReturnType<typeof teacherCreateSchema.parse>;
  defaultSubjectId: string | null;
};
type Plan = StudentPlan | TeacherPlan;

export type ImportAnalysis = {
  total: number;
  valid: ImportValidRow[];
  errors: ImportRowIssue[];
  duplicates: ImportRowIssue[];
  questions: ImportQuestion[];
  plans: Plan[];
};

/** zod's field → the template column it came from. */
const FIELD_COLUMN: Record<string, string> = { gradeId: "grade", educationSystemId: "educationSystem", isTrustedTeacher: "trusted" };

function rowName(values: Record<string, string>, locale: string): string {
  return (
    displayName(
      { firstName: values.firstName, lastName: values.lastName, firstNameAr: values.firstNameAr || null, lastNameAr: values.lastNameAr || null },
      locale,
    ) || "—"
  );
}

function yesNo(value: string, texts: ImportTexts): "true" | "false" | undefined | null {
  const key = headerKey(value);
  if (!key) return undefined;
  const yes = [texts.yes.en, texts.yes.ar, "yes", "true", "1", "نعم"].map(headerKey);
  const no = [texts.no.en, texts.no.ar, "no", "false", "0", "لا"].map(headerKey);
  if (yes.includes(key)) return "true";
  if (no.includes(key)) return "false";
  return null;
}

/** One row the form's own rules accept, its lists' names read as ids. */
export type CheckedImportRow = { row: number; name: string; data: Plan["data"]; defaultSubjectId: string | null };

/**
 * What a file says, checked without the database: the form's schema, the names
 * in the lists, and a phone or an email that a row above already used. Shared
 * with a teacher's own import (ADD6, `app/api/private-students-import`), which
 * asks nothing about who is registered.
 */
export function checkImportRows(input: {
  kind: ImportKind;
  locale: "ar" | "en";
  rows: ParsedRow[];
  texts: ImportTexts;
  lists: ImportLists;
}): { rows: CheckedImportRow[]; errors: ImportRowIssue[]; duplicates: ImportRowIssue[] } {
  const { kind, locale } = input;
  const grades = indexByName(input.lists.grades);
  const systems = indexByName(input.lists.systems);
  const subjects = indexByName(input.lists.subjects);

  const errors: ImportRowIssue[] = [];
  const duplicates: ImportRowIssue[] = [];
  const checked: CheckedImportRow[] = [];

  for (const { row, values } of input.rows) {
    const name = rowName(values, locale);
    const rowErrors: ImportRowIssue[] = [];
    const lookup = (column: string, index: Map<string, string>, message: string) => {
      const typed = values[column];
      if (!typed) return "";
      const id = index.get(normalizeCatalogName(typed)?.toLowerCase() ?? "");
      if (!id) rowErrors.push({ row, name, column, message });
      return id ?? "";
    };
    let parsed: { success: true; data: Plan["data"] } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
    let defaultSubjectId: string | null = null;
    if (kind === "students") {
      const gradeId = lookup("grade", grades, "gradeNotFound");
      const educationSystemId = lookup("educationSystem", systems, "educationSystemNotFound");
      parsed = studentCreateSchema.safeParse({
        locale,
        firstName: values.firstName,
        lastName: values.lastName,
        firstNameAr: values.firstNameAr,
        lastNameAr: values.lastNameAr,
        email: values.email,
        phone: values.phone,
        altPhone: values.altPhone,
        gradeId,
        educationSystemId,
        parentFirstName: values.parentFirstName,
        parentLastName: values.parentLastName,
        parentFirstNameAr: values.parentFirstNameAr,
        parentLastNameAr: values.parentLastNameAr,
        parentPhone: values.parentPhone,
        parentAltPhone: values.parentAltPhone,
      });
    } else {
      defaultSubjectId = lookup("defaultSubject", subjects, "subjectNotFound") || null;
      const trusted = yesNo(values.trusted, input.texts);
      if (trusted === null) rowErrors.push({ row, name, column: "trusted", message: "yesOrNo" });
      parsed = teacherCreateSchema.safeParse({
        locale,
        firstName: values.firstName,
        lastName: values.lastName,
        firstNameAr: values.firstNameAr,
        lastNameAr: values.lastNameAr,
        email: values.email,
        phone: values.phone,
        altPhone: values.altPhone,
        isTrustedTeacher: trusted ?? undefined,
      });
    }
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? "");
        const column = FIELD_COLUMN[field] ?? field;
        // A list name that was not found already said so.
        if (rowErrors.some((existing) => existing.column === column)) continue;
        rowErrors.push({ row, name, column, message: issue.message });
      }
    }
    if (rowErrors.length > 0 || !parsed.success) {
      errors.push(...rowErrors);
      continue;
    }
    checked.push({ row, name, data: parsed.data, defaultSubjectId });
  }

  // Within the file: a phone or an email a row above already used.
  const seen = new Map<string, number>();
  const unique: typeof checked = [];
  for (const item of checked) {
    const contact = item.data as { phone: string | null; email: string | null };
    const keys = [contact.phone ? `phone:${contact.phone}` : null, contact.email ? `email:${contact.email}` : null].filter(
      (key): key is string => key !== null,
    );
    const repeat = keys.find((key) => seen.has(key));
    if (repeat) {
      duplicates.push({ row: item.row, name: item.name, column: repeat.split(":")[0], message: "duplicateInFile", params: { row: seen.get(repeat)! } });
      continue;
    }
    for (const key of keys) seen.set(key, item.row);
    unique.push(item);
  }
  return { rows: unique, errors, duplicates };
}

/**
 * Every row checked — `checkImportRows`, then the hand-add duplicate rules
 * against the database. Reads only. `plans` are the rows an import would write.
 */
export async function analyseImport(
  db: Db,
  input: { kind: ImportKind; centerId: string; actorUserId: string; locale: "ar" | "en"; rows: ParsedRow[]; texts: ImportTexts; lists: ImportLists; answers?: ImportAnswers },
): Promise<ImportAnalysis> {
  const { kind, centerId, locale } = input;
  const { rows: unique, errors, duplicates } = checkImportRows(input);

  // Against the database: the hand-add rules (rule 4).
  const plans: Plan[] = [];
  const valid: ImportValidRow[] = [];
  const questions: ImportQuestion[] = [];
  const adding = kind === "students" ? "student" : "teacher";
  for (const item of unique) {
    const contact = item.data as { phone: string | null; email: string | null };
    const resolution = await resolveContact(
      { centerId, actorUserId: input.actorUserId, adding, budget: "import" },
      { email: contact.email, phone: contact.phone },
      db,
    );
    if (kind === "students" && resolution.kind !== "rateLimited") {
      const answer = { samePerson: input.answers?.get(item.row), samePersonPhone: contact.phone };
      const same = await samePersonStep(db, { centerId, locale, phone: contact.phone, ...answer });
      if (same.kind === "ask") {
        questions.push({ row: item.row, name: item.name, people: same.samePerson.people });
        continue;
      }
      if (same.kind === "same") {
        plans.push({ kind: "students", row: item.row, name: item.name, sameId: same.studentProfileId, linkUserId: null, seedPersonName: false, data: item.data as StudentPlan["data"] });
        valid.push({ row: item.row, name: item.name, link: false });
        continue;
      }
    }
    if (resolution.kind === "conflict" || resolution.kind === "rateLimited") {
      duplicates.push({ row: item.row, name: item.name, column: "email", message: resolution.kind === "conflict" ? "contactConflict" : "rateLimited" });
      continue;
    }
    let linkUserId: string | null = null;
    let seedPersonName = false;
    if (resolution.kind === "matched") {
      const match = await describeMatch(centerId, resolution.match, contact, locale, db);
      const here = kind === "students" ? match.existingHere === "student" : match.existingHere === "teacher";
      if (here || !match.linkable) {
        duplicates.push({
          row: item.row,
          name: item.name,
          column: match.matchedOn.includes("phone") ? "phone" : "email",
          message: kind === "students" ? "alreadyStudent" : "alreadyTeacher",
        });
        continue;
      }
      linkUserId = match.userId;
      seedPersonName = match.name !== null;
    }
    plans.push(
      kind === "students"
        ? { kind: "students", row: item.row, name: item.name, linkUserId, seedPersonName, data: item.data as StudentPlan["data"] }
        : { kind: "teachers", row: item.row, name: item.name, linkUserId, data: item.data as TeacherPlan["data"], defaultSubjectId: item.defaultSubjectId },
    );
    valid.push({ row: item.row, name: item.name, link: linkUserId !== null });
  }

  if (kind === "students") await addStudyDifferences(db, { centerId, locale, plans, valid });
  return { total: input.rows.length, valid, errors, duplicates, questions, plans };
}

/** BUG3 — the grade and system the file gives a linked student, against what their account says. */
async function addStudyDifferences(
  db: Db,
  input: { centerId: string; locale: string; plans: Plan[]; valid: ImportValidRow[] },
): Promise<void> {
  const linked = input.plans.filter(
    (plan): plan is StudentPlan & { linkUserId: string } => plan.kind === "students" && plan.linkUserId !== null && plan.seedPersonName,
  );
  if (linked.length === 0) return;
  const accounts = new Map(
    (
      await db.user.findMany({
        where: { id: { in: linked.map((plan) => plan.linkUserId) } },
        select: { id: true, gradeId: true, educationSystemId: true },
      })
    ).map((user) => [user.id, user]),
  );
  for (const plan of linked) {
    const account = accounts.get(plan.linkUserId);
    const differs = account ? studyMismatch(plan.data, account, account) : null;
    const row = input.valid.find((entry) => entry.row === plan.row);
    if (!account || !differs || !row) continue;
    const { centerId, locale } = input;
    row.differs = await Promise.all([
      ...(differs.grade
        ? [Promise.all([gradeLabel(db, centerId, locale, plan.data.gradeId!), gradeLabel(db, centerId, locale, account.gradeId!)])]
        : []),
      ...(differs.system
        ? [Promise.all([systemLabel(db, centerId, locale, plan.data.educationSystemId!), systemLabel(db, centerId, locale, account.educationSystemId!)])]
        : []),
    ]).then((pairs) => pairs.map(([file, own]) => ({ file, account: own })));
  }
}

/** One count per preview and per import, per staff member and per branch. */
export function spendImportBudget(centerId: string, actorUserId: string): Promise<boolean> {
  return checkRateLimits([
    { name: "peopleImportPerUser", key: actorUserId },
    { name: "peopleImportPerCenter", key: centerId },
  ]);
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** `same`: ADD7 — a student who was here already; the row's contact went on their record. */
export type ImportCreated = { row: number; name: string; linked: boolean; same?: boolean; code?: string };
export type ImportFailed = { row: number; name: string; message: string };
export type ImportOutcome = { created: ImportCreated[]; failed: ImportFailed[] };

type Tx = Prisma.TransactionClient;

class RowRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

async function writePlan(tx: Tx, plan: Plan, centerId: string, actorUserId: string, locale: string): Promise<ImportCreated> {
  if (plan.kind === "students" && plan.sameId) {
    const { phone, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone } = plan.data;
    const parent = { parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone };
    const same = await sameStudentIn(tx, { centerId, actorUserId, studentProfileId: plan.sameId, contact: { phone, altPhone, email, ...parent } });
    if (!same.ok) throw new RowRefused(same.error);
    return { row: plan.row, name: plan.name, linked: false, same: true, code: same.code };
  }
  if (plan.kind === "students") {
    const data = plan.data;
    // A link keeps the person's own name (as the form, `seedLocalName`) — unless
    // they are known only outside this organisation (D-08 (b)) — a new person the typed one.
    const person = plan.linkUserId && plan.seedPersonName
      ? await tx.user.findUnique({ where: { id: plan.linkUserId }, select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } })
      : null;
    const typedName = { firstName: data.firstName, lastName: data.lastName, firstNameAr: data.firstNameAr, lastNameAr: data.lastNameAr };
    const created = await writeNewStudent(tx, {
      centerId,
      actorUserId,
      linkUserId: plan.linkUserId,
      via: "import",
      record: {
        name: person ?? typedName,
        typed: { ...typedName, email: data.email, phone: data.phone, altPhone: data.altPhone },
        gradeId: data.gradeId,
        educationSystemId: data.educationSystemId,
        parentFirstName: data.parentFirstName,
        parentLastName: data.parentLastName,
        parentFirstNameAr: data.parentFirstNameAr,
        parentLastNameAr: data.parentLastNameAr,
        parentPhone: data.parentPhone,
        parentAltPhone: data.parentAltPhone,
        locale,
      },
    });
    return { row: plan.row, name: plan.name, linked: plan.linkUserId !== null, code: created.studentCode };
  }
  const data = plan.data;
  const result = await addTeacherMembership(
    tx,
    centerId,
    {
      firstName: data.firstName,
      lastName: data.lastName,
      firstNameAr: data.firstNameAr,
      lastNameAr: data.lastNameAr,
      email: data.email,
      phone: data.phone,
      altPhone: data.altPhone,
      locale,
    },
    { actorUserId, linkUserId: plan.linkUserId, via: "teacher.import", refusePrivileged: false, isTrustedTeacher: data.isTrustedTeacher, defaultSubjectId: plan.defaultSubjectId },
  );
  if (!result.ok) throw new RowRefused(result.error);
  // The subject they teach seeds a new person only — never an existing account's own preference.
  if (result.outcome === "created" && plan.defaultSubjectId) {
    await tx.user.update({ where: { id: result.userId }, data: { defaultSubjectId: plan.defaultSubjectId } });
  }
  return { row: plan.row, name: plan.name, linked: result.outcome !== "created" };
}

function failureOf(error: unknown): string {
  if (error instanceof RowRefused) return error.reason;
  if (error instanceof MatchGoneError) return "matchGone";
  if (isUniqueViolation(error)) return "contactInUse";
  return "writeFailed";
}

/**
 * Writes the analysed rows (step 4): batches of 50, one transaction each; a
 * batch that fails is retried row by row. Then the one counts row.
 */
export async function writeImport(
  db: Db,
  input: { kind: ImportKind; centerId: string; actorUserId: string; locale: string; analysis: ImportAnalysis },
): Promise<ImportOutcome> {
  const { centerId, actorUserId, locale } = input;
  const created: ImportCreated[] = [];
  const failed: ImportFailed[] = [];
  const plans = input.analysis.plans;
  for (let start = 0; start < plans.length; start += IMPORT_LIMITS.batchSize) {
    const batch = plans.slice(start, start + IMPORT_LIMITS.batchSize);
    try {
      const written = await db.$transaction(async (tx) => {
        const rows: ImportCreated[] = [];
        for (const plan of batch) rows.push(await writePlan(tx, plan, centerId, actorUserId, locale));
        return rows;
      }, WRITE_TRANSACTION_OPTIONS);
      created.push(...written);
    } catch {
      for (const plan of batch) {
        try {
          created.push(await db.$transaction((tx) => writePlan(tx, plan, centerId, actorUserId, locale), WRITE_TRANSACTION_OPTIONS));
        } catch (error) {
          failed.push({ row: plan.row, name: plan.name, message: failureOf(error) });
        }
      }
    }
  }
  await writeAuditRow(db, {
    centerId,
    actorUserId,
    action: input.kind === "students" ? "student.import" : "teacher.import",
    entityType: "Center",
    entityId: centerId,
    after: {
      rows: input.analysis.total,
      created: created.filter((row) => !row.linked && !row.same).length,
      linked: created.filter((row) => row.linked || row.same).length,
      failed: failed.length,
      invalid: new Set(input.analysis.errors.map((issue) => issue.row)).size,
      duplicates: input.analysis.duplicates.length,
    },
  });
  created.sort((a, b) => a.row - b.row);
  failed.sort((a, b) => a.row - b.row);
  return { created, failed };
}
