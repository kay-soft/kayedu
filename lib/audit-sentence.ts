/**
 * **What one audit row says (BUG4, note 24, D-BUG4-12)** — the one place that
 * turns a stored row into a sentence: who, what, which record, and from what to
 * what. "Mona changed the price of Physics · Grade 10 from EGP 80 to EGP 100".
 *
 * The row itself still holds ids and amounts only (D-20). Every name here is
 * asked for through `AuditWords.name` and looked up when the page is read
 * (`lib/db/audit-names.ts`), so a renamed class reads with its new name and a
 * deleted one says it is gone. Both the branch's own trail and KayEdu's pages
 * read this module.
 *
 * Each action has its own message, `AuditSentences.<action with "_" for ".">`,
 * plus `_<variant>` where one action can mean different things. An `edit` row
 * whose record changed in exactly one way becomes the sentence itself
 * (`changedOne`); more than one is a sentence and a list. A new action must be
 * added here and in both message files: `check:audit-retention` fails until it is.
 *
 * Pure: no Prisma, no Next — the gates run it as it is.
 */

export type AuditJson = Record<string, unknown> | null;
export type AuditFacts = { action: string; entityType: string; entityId: string; before: AuditJson; after: AuditJson };

export type AuditRefKind =
  | "announcement"
  | "assessment"
  | "assistant"
  | "attendee"
  | "batch"
  | "booking"
  | "branch"
  | "catalogRequest"
  | "class"
  | "correction"
  | "expense"
  | "expenseCategory"
  | "familyLink"
  | "fastName"
  | "grade"
  | "holiday"
  | "limit"
  | "member"
  | "method"
  | "organization"
  | "payment"
  | "person"
  | "pick"
  | "request"
  | "reservation"
  | "room"
  | "session"
  | "settlement"
  | "student"
  | "subject"
  | "system"
  | "teacher"
  | "term"
  | "workbook"
  | "workbookSale"
  | "workspaceInvitation";

export type AuditRef = { kind: AuditRefKind; id: string };

/** A record as the reader sees it now. `parts` are the other names its row holds (a payment's student and session). */
export type AuditName = { label: string; href: string | null; parts?: Readonly<Record<string, string | null | undefined>> };

/** Everything the sentences need from the reader's language and the database. */
export type AuditWords = {
  /** Never empty: a record that is gone answers "a deleted class". */
  name: (ref: AuditRef) => AuditName;
  /** One of `AuditSentences.words`, `fields` or `inText`; the key itself when it has no word. */
  word: (key: string) => string;
  field: (key: string) => string;
  inText: (key: string) => string;
  money: (piastres: number) => string;
  number: (value: number) => string;
  percent: (value: number) => string;
  /** "2027-01-03", or an instant, as a day. */
  day: (value: string) => string;
  /** An instant with its time, in the page's timezone. */
  moment: (iso: string) => string;
  /** "17:30". */
  time: (value: string) => string;
  weekday: (dayOfWeek: number) => string;
  list: (items: readonly string[]) => string;
  /** False: this reader may not see what the branch keeps (`center.profit.view`), so a payment's two parts are left out. */
  shares: boolean;
};

/** One thing the row changed, or holds. No `from`: there was none. No `to`: it was taken away. Neither: only that it changed is stored (D-20). */
export type AuditLine = { label: string; inText: string | null; from: string | null; to: string | null };

/** What only a reader with `center.profit.view` is shown: how a payment or a sale was split. */
const SHARE_FIELDS: ReadonlySet<string> = new Set(["branchPart", "teacherPart"]);

export type AuditDescription = {
  /** Under `AuditSentences`. */
  key: string;
  values: Record<string, string>;
  /** The record the row is about, linked in the sentence (`<a>{r}</a>`). */
  record: AuditName | null;
  lines: AuditLine[];
};

// ── Reading a payload ───────────────────────────────────────────────────────

const text = (json: AuditJson, key: string): string | null => {
  const value = json?.[key];
  return typeof value === "string" && value !== "" ? value : null;
};
const num = (json: AuditJson, key: string): number | null => {
  const value = json?.[key];
  return typeof value === "number" ? value : null;
};
const has = (json: AuditJson, key: string): boolean => json !== null && json[key] !== undefined && json[key] !== null;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object") : [];
const nested = (json: AuditJson, key: string): AuditJson => {
  const value = json?.[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
};

const ref = (kind: AuditRefKind, id: string | null | undefined): AuditRef | null => (id ? { kind, id } : null);
const entity = (kind: AuditRefKind) => (row: AuditFacts) => ref(kind, row.entityId);
const after = (kind: AuditRefKind, key: string) => (row: AuditFacts) => ref(kind, text(row.after, key));
const before = (kind: AuditRefKind, key: string) => (row: AuditFacts) => ref(kind, text(row.before, key));

// ── One field, before and after ─────────────────────────────────────────────

type Shown = (value: unknown, w: AuditWords, json: AuditJson) => string | null;

const nothing = (value: unknown) => value === null || value === undefined;
const asWord: Shown = (value, w) => (nothing(value) ? null : typeof value === "boolean" ? w.word(value ? "yes" : "no") : w.word(String(value)));
const asMoney: Shown = (value, w) => (typeof value === "number" ? w.money(value) : null);
const asNumber: Shown = (value, w) => (typeof value === "number" ? w.number(value) : null);
/** A contact the row says was written or left empty, never what it is (D-20). */
const asWritten: Shown = (value, w) => (typeof value === "boolean" ? w.word(value ? "written" : "empty") : null);
const asDays: Shown = (value, w) => (typeof value === "number" ? `${w.number(value)} ${w.word("days")}` : null);
const asHours: Shown = (value, w) => (typeof value === "number" ? `${w.number(value)} ${w.word("hours")}` : null);
const asMinutes: Shown = (value, w) => (typeof value === "number" ? `${w.number(value)} ${w.word("minutes")}` : null);
const asDay: Shown = (value, w) => (typeof value === "string" ? w.day(value) : null);
const asMoment: Shown = (value, w) => (typeof value === "string" ? w.moment(value) : null);
const asIs: Shown = (value) => (typeof value === "string" && value !== "" ? value : null);
const asName = (kind: AuditRefKind): Shown => (value, w) => (typeof value === "string" ? w.name({ kind, id: value }).label : null);
const asNames = (kind: AuditRefKind): Shown => (value, w) => {
  const ids = strings(value);
  return ids.length > 0 ? w.list(ids.map((id) => w.name({ kind, id }).label)) : null;
};
/** "All of them", said when a limit has no entries. */
const asLimitTo = (kind: AuditRefKind): Shown => (value, w, json) => asNames(kind)(value, w, json) ?? (Array.isArray(value) ? w.word("all") : null);
/** A cut is one thing to a reader: its type and its value together. */
const asCut = (typeKey: string, valueKey: string): Shown => (_value, w, json) => {
  const value = num(json, valueKey);
  const type = text(json, typeKey);
  return value === null || type === null ? null : type === "FIXED" ? w.money(value) : w.percent(value);
};
/** An hour range, or closed. */
const hours = (w: AuditWords, json: AuditJson): string | null => {
  if (!json) return null;
  if (json.closed === true) return w.word("closed");
  const from = text(json, "opensAt");
  const to = text(json, "closesAt");
  return from && to ? `${w.time(from)} – ${w.time(to)}` : null;
};

type FieldSpec = { field: string; key: string; show: Shown };
const f = (field: string, show: Shown, key = field): FieldSpec => ({ field, key, show });

const MONEY_FIELDS: FieldSpec[] = [
  f("price", asMoney),
  f("cut", asCut("centerShareType", "centerShareValue"), "centerShareValue"),
];
const CLASS_FIELDS: FieldSpec[] = [
  ...MONEY_FIELDS,
  f("subject", asName("subject"), "subjectId"),
  f("grade", asName("grade"), "gradeId"),
  f("system", asName("system"), "educationSystemId"),
  f("teacher", asName("teacher"), "teacherId"),
  f("room", asName("room"), "roomId"),
  f("extraRooms", asNames("room"), "extraRoomIds"),
  f("startDate", asDay),
  f("endDate", asDay),
  f("term", (value, w, json) => (value === null ? w.word("noTerm") : asName("term")(value, w, json)), "termId"),
  f("lateAfter", asMinutes, "lateThresholdMinutes"),
  f("maxStudents", (value, w, json) => (value === 0 ? w.word("noLimit") : asNumber(value, w, json))),
  f("overCapacity", asWord, "overCapacityEnabled"),
  f("sessionBooking", asWord, "sessionBookingMode"),
  f("acceptsNewStudents", asWord),
  f("requiresConfirmation", asWord),
];
/** A discount as it was typed, and who gives it up. */
const DISCOUNT_FIELDS: FieldSpec[] = [
  f("discountTyped", (_value, w, json) => discountTyped(json, w), "discountValue"),
  f("discountBearer", asWord),
  f("branchBears", asMoney, "discountCenterPartSnapshot"),
  f("teacherBears", asMoney, "discountTeacherPartSnapshot"),
];
/** What a saved exam or homework is set to; only its number of questions is stored as it was before. */
const ASSESSMENT_FIELDS: FieldSpec[] = [
  f("essays", asNumber, "essayCount"),
  f("wordLimit", asNumber, "essayWordLimit"),
  f("duration", asMinutes, "durationMinutes"),
  f("oneSitting", asWord),
  f("shuffle", asWord),
  f("showScore", asWord),
  f("showCorrectAnswers", asWord),
  f("scoreMode", asWord),
  f("requiredToEnter", asWord),
];
const SETTINGS_FIELDS: FieldSpec[] = [
  f("teacherTimeoutDays", asDays),
  f("defaultLateThreshold", asMinutes),
  f("timezone", asIs),
  f("centerDataVisibilityDays", asDays),
  f("teacherDataVisibilityDays", asDays),
  f("teacherEditDeadlineHours", asHours),
  f("publicListing", asWord),
  f("openToTeacherRequests", asWord),
  f("teacherConfirmDays", asDays),
  f("address", asWord, "hasAddress"),
  f("map", asWord, "hasMapUrl"),
  f("allowTeacherAssistants", asWord),
];
const PLAN_FIELDS: FieldSpec[] = [
  f("monthlyPrice", asMoney),
  f("periodPrice", asMoney),
  f("cycle", asWord),
  f("customMonths", asNumber),
  f("billingDay", asNumber),
  f("trialFrom", asDay),
  f("startDate", asDay),
  f("upfrontMonths", asNumber),
  f("graceDays", asDays),
];
const SHARES: FieldSpec[] = [
  f("branchPart", asMoney, "centerShareSnapshot"),
  f("teacherPart", asMoney, "teacherShareSnapshot"),
];
const REPORT: FieldSpec[] = [
  f("sessionsAdded", asNumber, "created"),
  f("sessionsRemoved", asNumber, "deleted"),
  f("sessionsChanged", asNumber, "updated"),
  f("sessionsKept", asNumber, "kept"),
];

const line = (w: AuditWords, field: string, from: string | null, to: string | null): AuditLine => ({
  label: w.field(field),
  inText: w.inText(field),
  from,
  to,
});
const counted = (from: string | null, to: string | null) => from !== null || to !== null;

/** What changed between the two payloads; a field the row does not carry is not a change. */
function changes(row: AuditFacts, w: AuditWords, fields: readonly FieldSpec[]): AuditLine[] {
  return fields.flatMap(({ field, key, show }) => {
    if (row.after?.[key] === undefined && row.before?.[key] === undefined) return [];
    // The writer sent only one side: nothing to compare with.
    if (row.before !== null && row.after !== null && (row.after[key] === undefined || row.before[key] === undefined) && !(key === "termId")) return [];
    const from = show(row.before?.[key], w, row.before);
    const to = show(row.after?.[key], w, row.after);
    return from === to || !counted(from, to) ? [] : [line(w, field, from, to)];
  });
}

/** What the row holds, said once: no before. A count of nothing is not said. */
function holds(json: AuditJson, w: AuditWords, fields: readonly FieldSpec[]): AuditLine[] {
  return fields.flatMap(({ field, key, show }) => {
    if (json?.[key] === undefined || json[key] === 0 || (!w.shares && SHARE_FIELDS.has(field))) return [];
    const to = show(json[key], w, json);
    return to === null ? [] : [{ label: w.field(field), inText: null, from: null, to }];
  });
}

// ── The table ───────────────────────────────────────────────────────────────

type Spec = {
  /** The record in the sentence. */
  record?: (row: AuditFacts) => AuditRef | null;
  /** Other names in it: value → record. */
  names?: Record<string, (row: AuditFacts) => AuditRef | null>;
  /** Names the record's own row holds: value → its part. */
  parts?: readonly string[];
  values?: (row: AuditFacts, w: AuditWords) => Record<string, string | null>;
  variant?: (row: AuditFacts) => string | null | undefined | false;
  lines?: (row: AuditFacts, w: AuditWords) => AuditLine[];
  /** One changed thing makes the sentence ("changed the price of … from … to …"). */
  edit?: boolean;
};

const amountOf = (json: AuditJson, w: AuditWords, key = "amount") => (num(json, key) === null ? null : w.money(num(json, key)!));
/** BUG7: an online exam on an exam session is named by that session, which may have no class. */
const onExamSession = (side: "before" | "after") => (row: AuditFacts) => (has(row[side], "examSessionId") ? "examSession" : null);
/** ADD5: what the door answered about a student. `about` is "homework" or "exam", never which one. */
const DOOR_ANSWER: Spec = {
  record: entity("session"),
  names: { student: after("student", "studentProfileId") },
  values: (row, w) => ({ type: w.word(text(row.after, "about") ?? "HOMEWORK") }),
};
const byTeacher = (row: AuditFacts) => (row.after?.via === "teacher" ? "teacher" : null);
const byOption = (row: AuditFacts) => (row.after?.via === "joiningOption" ? "option" : null);
const fromTo = (show: Shown, key: string) => (row: AuditFacts, w: AuditWords) => ({
  from: show(row.before?.[key], w, row.before),
  to: show(row.after?.[key], w, row.after),
});
const roleOf = (row: AuditFacts, w: AuditWords) => ({ role: w.word(text(row.after, "role") ?? text(row.before, "role") ?? "someRole") });
const slotOf = (json: AuditJson, w: AuditWords): string | null => {
  const day = text(json, "date");
  const from = text(json, "startTime");
  const to = text(json, "endTime");
  return [day ? w.day(day) : null, from && to ? `${w.time(from)} – ${w.time(to)}` : from ? w.time(from) : null].filter(Boolean).join(", ") || null;
};

/** What a branch's catalog entry is, from its frozen kind. */
const kindOf = (row: AuditFacts, w: AuditWords) => ({ kind: w.word(text(row.after, "kind") ?? text(row.before, "kind") ?? "ENTRY") });

const catalogName = (row: AuditFacts, w: AuditWords): Record<string, string | null> => {
  const entry = row.after ?? row.before;
  return { kind: w.word(`the_${row.entityType}`), r: w.name({ kind: catalogKind(row.entityType), id: row.entityId }).label || text(entry, "nameEn") };
};
function catalogKind(entityType: string): AuditRefKind {
  return entityType === "CatalogGrade" ? "grade" : entityType === "CatalogSubject" ? "subject" : "system";
}
const platformCatalog: Spec = { record: (row) => ref(catalogKind(row.entityType), row.entityId), values: catalogName };

const payer = (row: AuditFacts): AuditRef | null =>
  ref("organization", text(row.after, "organizationId")) ?? ref("person", text(row.after, "teacherUserId"));

const keptWithPayment = (row: AuditFacts, w: AuditWords) => holds(row.after, w, [f("picture", asWord, "hasImage"), f("note", asWord, "hasNote")]);

const ownerOutcome = (row: AuditFacts, w: AuditWords): AuditLine[] => {
  const previous = text(row.after, "currentOwnerUserId");
  const outcome = text(row.after, "outcome");
  if (!previous || !outcome) return [];
  const role = text(row.after, "role");
  const where = strings(row.after?.centerIds).map((id) => w.name({ kind: "branch", id }).label);
  return [
    line(w, "previousOwner", null, w.name({ kind: "person", id: previous }).label),
    line(w, "outcome", null, role ? `${w.word(role)} · ${w.list(where)}` : w.word(outcome)),
  ];
};

const offerChanges = (row: AuditFacts, w: AuditWords): AuditLine[] => {
  const changed = strings(row.after?.changed);
  return changed.length > 0 ? [line(w, "changedFields", null, w.list(changed.map((key) => w.word(`request_${key}`))))] : [];
};

const joiningLines = (row: AuditFacts, w: AuditWords): AuditLine[] =>
  holds(nested(row.after, "joining"), w, [f("approvedRequests", asNumber, "approved"), f("declinedRequests", asNumber, "declined")]);

/** The permission cells that moved, one line each. */
function permissionLines(row: AuditFacts, w: AuditWords): AuditLine[] {
  const cell = (item: Record<string, unknown>) => `${String(item.role)} ${String(item.action)}`;
  const list = (value: unknown) => new Map(objects(value).map((item) => [cell(item), item.allowed === true]));
  // The two payloads are arrays, kept under `rows` by `auditFacts`.
  const from = list(row.before?.rows);
  const to = list(row.after?.rows);
  return [...to].flatMap(([key, allowed]) => {
    const was = from.get(key) ?? false;
    if (was === allowed) return [];
    const [role, action] = key.split(" ");
    const label = `${w.word(role)} · ${w.word(`permission_${action.replaceAll(".", "_")}`)}`;
    return [{ label, inText: null, from: w.word(was ? "allowed" : "notAllowed"), to: w.word(allowed ? "allowed" : "notAllowed") }];
  });
}

function weekLines(row: AuditFacts, w: AuditWords): AuditLine[] {
  const days = (json: AuditJson) => new Map(objects(json?.days).map((day) => [Number(day.dayOfWeek), hours(w, day)]));
  const from = days(row.before);
  const to = days(row.after);
  // Saturday first, as the week runs here.
  return [6, 0, 1, 2, 3, 4, 5].flatMap((day) => {
    const was = from.get(day) ?? null;
    const is = to.get(day) ?? null;
    return was === is ? [] : [{ label: w.weekday(day), inText: null, from: was, to: is }];
  });
}

function conflictLines(row: AuditFacts, w: AuditWords): AuditLine[] {
  return objects(row.after?.conflicts).map((item) => {
    const type = String(item.type);
    const subject =
      type === "room" ? ref("room", text(item, "roomId")) : type === "teacher" ? ref("teacher", text(item, "teacherId")) : null;
    const other = ref("class", text(item, "classGroupId")) ?? ref("session", text(item, "sessionId"));
    const day = text(item, "date");
    const weekday = num(item, "dayOfWeek");
    const at = [
      other && type !== "hours" ? w.name(other).label : null,
      day ? w.day(day) : weekday !== null ? w.weekday(weekday) : null,
      text(item, "startTime") && text(item, "endTime") ? `${w.time(text(item, "startTime")!)} – ${w.time(text(item, "endTime")!)}` : null,
    ].filter(Boolean);
    return {
      label: subject ? `${w.word(`clash_${type}`)}: ${w.name(subject).label}` : w.word(`clash_${type}`),
      inText: null,
      from: null,
      to: at.join(", ") || "—",
    };
  });
}

/** Selling the last copy, or getting more, turns the sale off or on. */
const ON_SALE: FieldSpec[] = [f("onSale", asWord, "activeAfter")];

const stockLines = (row: AuditFacts, w: AuditWords): AuditLine[] => [
  line(w, "copiesHere", asNumber(row.after?.onHandBefore, w, null), asNumber(row.after?.onHandAfter, w, null)),
  ...holds(row.after, w, [f("unitPrice", asMoney), ...ON_SALE]),
];
const stock: Spec = {
  record: after("workbook", "workbookId"),
  values: (row, w) => ({ n: asNumber(Math.abs(num(row.after, "quantity") ?? 0), w, null) }),
  lines: stockLines,
};

const WORKSPACE: Spec = { record: entity("branch") };
const importLines = (row: AuditFacts, w: AuditWords): AuditLine[] =>
  holds(row.after, w, [
    f("rows", asNumber),
    f("added", asNumber, "created"),
    f("linkedRecords", asNumber, "linked"),
    f("failedRows", asNumber, "failed"),
    f("invalidRows", asNumber, "invalid"),
    f("duplicateRows", asNumber, "duplicates"),
  ]);

export const AUDIT_SENTENCES: Readonly<Record<string, Spec>> = {
  // An account's own doings (no branch).
  "account.email.change": {},
  "account.password.change": { variant: (row) => (row.after?.forced ? "forced" : row.after?.othersSignedOut ? "signOut" : null) },
  "account.password.reset": { variant: (row) => (text(row.after, "via") === "phone" ? "phone" : null) },
  "account.phone.change": { variant: (row) => (row.after?.set === false ? "removed" : row.before?.set === true ? null : "added") },
  "account.phone.confirm": {
    variant: (row) => (has(row.after, "movedFromUserId") ? "moved" : null),
    names: { person: after("person", "movedFromUserId") },
  },
  "account.link": { record: entity("person"), variant: (row) => (text(row.after, "via") === "signup" ? "signup" : { email: "email", phone: "phone" }[text(row.after, "matchedOn") ?? ""]) },
  "account.unlink": { record: entity("person") },
  "account.claim.approve": {},
  "account.claim.reject": {},

  // Exams and homework.
  "assessment.create": {
    record: entity("assessment"),
    names: { class: after("class", "classGroupId"), session: after("session", "examSessionId") },
    variant: onExamSession("after"),
    values: (row, w) => ({ type: w.word(text(row.after, "type") ?? "EXAM") }),
    lines: (row, w) => holds(row.after, w, [f("questions", asNumber, "questionCount"), f("essays", asNumber, "essayCount"), f("requiredToEnter", asWord)]),
  },
  // ADD5 (D-ADD5-1): the switch of a published one. A draft's is in its settings, below.
  "assessment.required": { record: entity("assessment"), variant: (row) => (row.after?.requiredToEnter === false ? "off" : null) },
  "assessment.update": {
    record: entity("assessment"),
    edit: true,
    lines: (row, w) => [...changes(row, w, [f("questions", asNumber, "questionCount")]), ...holds(row.after, w, ASSESSMENT_FIELDS)],
  },
  "assessment.delete": {
    names: { class: before("class", "classGroupId"), session: before("session", "examSessionId") },
    variant: onExamSession("before"),
    values: (row, w) => ({ type: w.word(text(row.before, "type") ?? "EXAM") }),
    lines: (row, w) => holds(row.before, w, [f("questions", asNumber, "questionCount")]),
  },
  "assessment.publish": {
    record: entity("assessment"),
    names: { class: after("class", "classGroupId"), session: after("session", "examSessionId") },
    variant: onExamSession("after"),
  },
  // BUG7: put on an exam session, taken with one that moved, or taken off it.
  "assessment.attach": {
    record: entity("assessment"),
    names: { session: after("session", "sessionId") },
    variant: (row) => (row.after?.moved === true ? "moved" : null),
    lines: (row, w) => changes(row, w, [f("windowStart", asMoment), f("windowEnd", asMoment)]),
  },
  "assessment.detach": { record: entity("assessment"), names: { session: before("session", "sessionId") } },
  "assessment.unpublish": { record: entity("assessment") },
  "assessment.extend": {
    record: entity("assessment"),
    values: (row, w) => {
      const key = has(row.after, "windowEnd") ? "windowEnd" : "deadline";
      return fromTo(asMoment, key)(row, w);
    },
    lines: (row, w) => holds(row.after, w, [f("closedAttempts", asNumber, "finalisedAttempts")]),
  },
  "attempt.start": { record: after("assessment", "assessmentId"), names: { student: after("student", "studentProfileId") } },
  "attempt.submit": {
    record: after("assessment", "assessmentId"),
    names: { student: after("student", "studentProfileId") },
    variant: (row) => (text(row.after, "finalisedBy") === "STUDENT" || !has(row.after, "finalisedBy") ? null : "auto"),
    lines: (row, w) => holds(row.after, w, [f("score", asNumber), f("maxScore", asNumber)]),
  },
  "attempt.grade": {
    record: after("assessment", "assessmentId"),
    names: { student: after("student", "studentProfileId") },
    variant: (row) => (row.after?.correction === true ? "again" : text(row.after, "gradingStatus") === "PENDING" ? "part" : null),
    lines: (row, w) => [
      ...changes(row, w, [f("score", asNumber)]),
      ...holds(row.after, w, [f("maxScore", asNumber), f("marksChanged", asNumber, "pointsChanged"), f("commentsChanged", asNumber, "feedbackChanged")]),
    ],
  },

  // A teacher's assistants (no branch).
  "assistant.invite.create": { values: (row, w) => ({ preset: w.word(text(row.after, "preset") ?? "CUSTOM"), until: asMoment(row.after?.expiresAt, w, null) }) },
  "assistant.invite.revoke": {},
  "assistant.invite.redeem": {
    record: entity("assistant"),
    parts: ["teacher"],
    values: (row, w) => ({ preset: w.word(text(row.after, "preset") ?? "CUSTOM") }),
    lines: (row, w) => assistantRights(row, w),
  },
  "assistant.link.leave": { record: entity("assistant"), parts: ["teacher"] },
  "assistant.link.remove": { record: entity("assistant") },
  "assistant.permission.update": {
    record: entity("assistant"),
    lines: (row, w) => [...changes(row, w, [f("preset", asWord)]), ...assistantRights(row, w)],
  },

  // Attendance.
  "attendance.correct": {
    record: after("session", "sessionId"),
    names: { attendee: entity("attendee") },
    variant: (row) => (has(row.after, "voidedPaymentId") ? "voided" : has(row.after, "refundedPaymentId") ? "refunded" : null),
    values: (row, w) => ({ student: w.name({ kind: "attendee", id: row.entityId }).label, ...fromTo(asWord, "attendanceStatus")(row, w) }),
  },
  // ADD5 (D-ADD5-6, -7): what the door answered. `about` is "homework" or "exam", never which one.
  "attendance.entry.allowed": DOOR_ANSWER,
  "attendance.entry.refused": DOOR_ANSWER,

  // ADD8 (D-ADD8-5): a name of Fast attendance corrected, or taken off its session.
  // It reads the name it has now; neither the old one nor the reason is in the row (D-20).
  "fastName.rename": { record: after("session", "sessionId"), names: { name: entity("fastName") } },
  "fastName.remove": { record: after("session", "sessionId"), names: { name: entity("fastName") } },

  "audit.prune": {
    values: (row, w) => ({ routine: asNumber(row.after?.thirtyDay ?? 0, w, null), kept: asNumber(row.after?.fiveYear ?? 0, w, null) }),
  },

  // Opening hours.
  "branch.hours.update": {
    variant: (row) => (objects(row.after?.days).length === 0 ? "off" : null),
    lines: (row, w) => [...weekLines(row, w), ...holds(row.after, w, [f("sessionsOutside", asNumber)])],
  },
  "branch.hours.exception.create": { values: (row, w) => ({ date: asDay(row.after?.date, w, null), hours: hours(w, row.after) }) },
  "branch.hours.exception.update": {
    variant: (row) => (row.before?.date !== row.after?.date ? "moved" : null),
    values: (row, w) => ({
      date: asDay(row.after?.date, w, null),
      oldDate: asDay(row.before?.date, w, null),
      from: hours(w, row.before),
      to: hours(w, row.after),
    }),
  },
  "branch.hours.exception.delete": { values: (row, w) => ({ date: asDay(row.before?.date, w, null), hours: hours(w, row.before) }) },

  // The catalog, and what the branch asks KayEdu to add to it.
  "catalog.request.send": { record: entity("catalogRequest"), values: kindOf },
  "catalog.request.resend": { record: entity("catalogRequest"), values: kindOf },
  "catalog.request.added": { record: entity("catalogRequest"), values: kindOf },
  "catalog.request.reject": { record: entity("catalogRequest"), values: kindOf },
  "catalog.request.changes": { record: entity("catalogRequest"), values: kindOf },
  "catalog.scope.update": {
    record: after("subject", "subjectId"),
    lines: (row, w) => changes(row, w, [f("grades", asLimitTo("grade"), "gradeIds"), f("systems", asLimitTo("system"), "educationSystemIds")]),
  },
  "catalog.selection.update": {
    record: entity("pick"),
    edit: true,
    lines: (row, w) => [
      ...changes(row, w, [f("basePrice", asMoney), f("defaultCut", asCut("defaultShareType", "defaultShareValue"), "defaultShareValue")]),
      // D-20: which name changed, never what it was.
      ...(row.after?.renamedEn === true ? [line(w, "nameEn", null, null)] : []),
      ...(row.after?.renamedAr === true ? [line(w, "nameAr", null, null)] : []),
    ],
  },

  // The branch itself.
  "center.data.export": {
    variant: (row) => (has(row.after, "from") || has(row.after, "to") ? "range" : null),
    values: (row, w) => ({ from: asDay(row.after?.from, w, null) ?? w.word("theStart"), to: asDay(row.after?.to, w, null) ?? w.word("today") }),
  },
  "center.logo.update": { variant: (row) => (row.before?.hadLogo === true ? "replaced" : null) },
  "center.logo.remove": {},
  "center.settings.update": { edit: true, values: (_row, w) => ({ r: w.word("theBranch") }), lines: (row, w) => changes(row, w, SETTINGS_FIELDS) },

  // A teacher's requests.
  "changeRequest.create": { record: entity("request") },
  "changeRequest.approve": { record: entity("request"), parts: ["teacher"] },
  "changeRequest.decline": { record: entity("request"), parts: ["teacher"], variant: (row) => (row.after?.blocked === true ? "blocked" : null) },
  "changeRequest.counter": { record: entity("request"), parts: ["teacher"], lines: offerChanges },
  "changeRequest.counterWithdraw": { record: entity("request"), parts: ["teacher"] },
  "changeRequest.teacherAccept": { record: entity("request") },
  "changeRequest.teacherDecline": { record: entity("request") },
  "changeRequest.withdraw": { record: entity("request") },

  // Classes.
  "classGroup.create": { record: entity("class"), lines: (row, w) => [...holds(row.after, w, CLASS_FIELDS), ...holds(nested(row.after, "sessions"), w, REPORT)] },
  "classGroup.update": {
    record: entity("class"),
    edit: true,
    lines: (row, w) => [
      ...changes(row, w, CLASS_FIELDS),
      ...joiningLines(row, w),
      ...holds(nested(row.after, "sessions"), w, REPORT),
      ...holds(nested(row.after, "reprice"), w, [f("sessionsRepriced", asNumber, "repriced"), f("sessionsKept", asNumber, "keptWithPayments")]),
    ],
  },
  "classGroup.deactivate": {
    record: entity("class"),
    lines: (row, w) => holds(row.after, w, [f("sessionsRemoved", asNumber, "sessionsDeleted"), f("sessionsCancelled", asNumber)]),
  },
  "classGroup.reactivate": { record: entity("class"), lines: (row, w) => holds(nested(row.after, "sessions"), w, REPORT) },
  // ADD4 (D-ADD4-7): the reports of a class, or one student's, were opened: the days, and how many.
  "classGroup.report": { record: entity("class"), values: (row, w) => ({ from: asDay(row.after?.from, w, null), to: asDay(row.after?.to, w, null) }), lines: (row, w) => holds(row.after, w, [f("reportStudents", asNumber, "students")]) },
  "classGroup.delete": {
    names: { teacher: before("teacher", "teacherId") },
    lines: (row, w) => holds(row.before, w, [f("price", asMoney), f("startDate", asDay), f("endDate", asDay)]),
  },
  "classGroup.sessions.resync": {
    record: entity("class"),
    variant: (row) => ({ "classSchedule.create": "added", "classSchedule.delete": "removed" })[text(row.after, "trigger") ?? ""],
    lines: (row, w) => holds(row.after, w, REPORT),
  },
  "classGroup.copyToTerm": {
    record: entity("class"),
    names: { source: after("class", "fromClassGroupId"), term: after("term", "termId") },
    lines: (row, w) => holds(row.after, w, [f("studentsMoved", asNumber, "enrolled"), f("studentsNotMoved", asNumber, "skipped")]),
  },
  "classGroup.cover.update": { record: entity("class"), variant: (row) => (row.before?.hadCover === true ? "replaced" : null) },
  "classGroup.cover.remove": { record: entity("class") },

  "enrollment.create": {
    record: after("class", "classGroupId"),
    names: { student: after("student", "studentProfileId") },
    variant: (row) => (text(row.after, "source") === "termCopy" ? "copied" : has(row.before, "status") ? "again" : null),
  },
  "enrollment.leave": { record: after("class", "classGroupId"), names: { student: after("student", "studentProfileId") } },
  "enrollment.remove": {
    record: after("class", "classGroupId"),
    names: { student: after("student", "studentProfileId") },
    variant: (row) => (text(row.after, "source") === "gradeMove" ? "gradeMove" : null),
  },

  // Expenses.
  "expense.create": { record: entity("expense"), values: (row, w) => ({ amount: amountOf(row.after, w), date: asDay(row.after?.date, w, null) }) },
  "expense.void": { record: entity("expense"), parts: ["date"], values: (row, w) => ({ amount: amountOf(row.before, w) }) },
  "expenseCategory.create": { record: entity("expenseCategory") },
  "expenseCategory.rename": { record: entity("expenseCategory") },
  "expenseCategory.activate": { record: entity("expenseCategory") },
  "expenseCategory.deactivate": { record: entity("expenseCategory") },
  "expenseCategory.delete": {},

  // Parents.
  "family.code.issue": { record: after("student", "studentProfileId"), variant: (row) => ((num(row.after, "replacedCount") ?? 0) > 0 ? "replaced" : null) },
  "family.code.revoke": { record: after("student", "studentProfileId") },
  "family.link.create": {
    record: (row) => ref("student", text(row.after, "studentProfileId")) ?? ref("familyLink", row.entityId),
    names: { link: entity("familyLink") },
    values: (row, w) => ({ parent: w.name({ kind: "familyLink", id: row.entityId }).parts?.parent ?? null }),
    variant: (row) => (row.after?.via === "myChild" ? "myChild" : row.after?.via === "recordMove" ? "moved" : row.after?.source === "PARENT_PHONE" ? "phone" : null),
  },
  "family.link.revoke": {
    record: (row) => ref("student", text(row.after, "studentProfileId")) ?? ref("familyLink", row.entityId),
    values: (row, w) => ({ parent: w.name({ kind: "familyLink", id: row.entityId }).parts?.parent ?? null }),
    variant: (row) => ({ parentPhone: "phone", wrongPerson: "wrongPerson", recordMove: "moved" })[text(row.after, "by") ?? ""],
  },
  "family.link.move": { record: entity("familyLink"), values: (row, w) => ({ parent: w.name({ kind: "familyLink", id: row.entityId }).parts?.parent ?? null }) },
  "parentLink.verify": {},
  "parentLink.revoke": {},

  "holiday.create": {
    record: entity("holiday"),
    values: (row, w) => ({ date: asDay(row.after?.date, w, null) }),
    lines: (row, w) => holds(row.after, w, [f("sessionsCancelled", asNumber, "cancelled"), f("sessionsKept", asNumber, "kept"), f("bookings", asNumber)]),
  },
  "holiday.remove": {
    values: (row, w) => ({ date: asDay(row.before?.date, w, null) }),
    lines: (row, w) => holds(row.after, w, [f("sessionsBack", asNumber, "restored"), f("keptConflicts", asNumber), f("keptOther", asNumber)]),
  },

  // Staff.
  "invitation.create": { values: (row, w) => ({ ...roleOf(row, w), until: asMoment(row.after?.expiresAt, w, null) }) },
  "invitation.revoke": {
    variant: (row) => (row.entityType === "User" ? "lostOwner" : null),
    values: (row, w): Record<string, string | null> =>
      row.entityType === "User" ? { person: w.name({ kind: "person", id: row.entityId }).label, n: asNumber(row.after?.count, w, null) } : {},
  },
  "membership.create": {
    record: entity("member"),
    values: roleOf,
    variant: (row) => {
      const via = text(row.after, "via");
      if (via === "invitation") return "invited";
      if (text(row.after, "role") !== "TEACHER") return via === "ownerChange" ? "ownerChange" : null;
      return row.after?.linked === true ? "teacherLinked" : "teacher";
    },
  },
  "membership.activate": { record: entity("member"), parts: ["role"] },
  "membership.deactivate": { record: entity("member"), parts: ["role"] },
  "membership.delete": {
    names: { person: before("person", "userId") },
    variant: (row) => (row.after?.personDeleted === true ? "whole" : null),
    lines: (row, w) => holds(row.after, w, [f("blocksRemoved", asNumber)]),
  },
  "membership.remove": {
    record: entity("member"),
    values: roleOf,
    lines: (row, w) => holds(row.after, w, [f("branchesClosed", asNumber, "branchGrantsRevoked")]),
  },
  "membership.role.change": { record: entity("member"), values: fromTo(asWord, "role") },
  "membership.branch.grant": { record: entity("member"), names: { branch: after("branch", "centerId") } },
  "membership.branch.revoke": { record: entity("member"), names: { branch: before("branch", "centerId") } },
  "membership.signature.update": { record: entity("member"), variant: (row) => (row.before?.hadSignature === true ? "replaced" : null) },
  "membership.signature.remove": { record: entity("member") },

  // Money.
  "payment.record": {
    record: after("session", "sessionId"),
    values: (row, w) => ({ student: w.name({ kind: "payment", id: row.entityId }).label, amount: amountOf(row.after, w) }),
    lines: (row, w) => holds(row.after, w, [f("paidWith", asName("method"), "paymentMethodId"), ...SHARES]),
  },
  "payment.void": {
    record: after("session", "sessionId"),
    values: (row, w) => ({ student: w.name({ kind: "payment", id: row.entityId }).label, amount: amountOf(row.before, w) }),
    variant: (row) => (text(row.after, "trigger") === "attendance.absent" ? "absent" : null),
  },
  "payment.refund": {
    record: after("session", "sessionId"),
    values: (row, w) => ({ student: w.name({ kind: "payment", id: row.entityId }).label, amount: amountOf(row.after, w) }),
    lines: (row, w) => holds(row.after, w, [f("branchPart", asMoney, "centerShareReversed"), f("teacherPart", asMoney, "teacherShareReversed")]),
  },
  "payment.discount": {
    record: after("session", "sessionId"),
    values: (row, w) => ({
      student: w.name({ kind: "payment", id: row.entityId }).label,
      amount: amountOf(row.after, w, "discountSnapshot"),
      price: amountOf(row.after, w, "priceSnapshot"),
    }),
    lines: (row, w) => holds(row.after, w, DISCOUNT_FIELDS),
  },
  "payment.method.correct": {
    record: after("session", "sessionId"),
    values: (row, w) => {
      const correction = w.name({ kind: "correction", id: text(row.after, "correctionId") ?? row.entityId });
      return {
        what: w.word(`money_${row.entityType}`),
        amount: amountOf(row.after, w),
        from: correction.parts?.from || w.word("notRecorded"),
        to: correction.parts?.to || w.word("notRecorded"),
      };
    },
    variant: (row) => (has(row.after, "sessionId") ? null : "noSession"),
  },
  "paymentMethod.create": { record: entity("method") },
  "paymentMethod.rename": { record: entity("method") },
  "paymentMethod.activate": { record: entity("method") },
  "paymentMethod.deactivate": { record: entity("method"), variant: (row) => (has(row.after, "trigger") ? "used" : null) },
  "paymentMethod.move": { record: entity("method"), values: (row, w) => ({ n: asNumber(row.after?.place ?? 0, w, null) }) },
  "paymentMethod.delete": {},
  "permission.matrix.update": { variant: (row) => (objects(row.before?.rows).length > 0 || objects(row.after?.rows).length > 0 ? null : "same"), lines: permissionLines },

  // "Is this you?" (no branch).
  "person.phone.yes": { names: { branch: after("branch", "centerId") } },
  "person.phone.no": { names: { branch: after("branch", "centerId") } },
  "person.phone.undo": { names: { branch: after("branch", "centerId") } },

  // KayEdu.
  "platform.announcement.publish": {
    record: entity("announcement"),
    values: (row, w) => ({ audience: announcementAudience(row, w) }),
    lines: (row, w) => holds(row.after, w, [f("languages", (value) => strings(value).map((key) => w.word(`lang_${key}`)).join(" + ") || null)]),
  },
  "platform.announcement.unpublish": { record: entity("announcement"), values: (row, w) => ({ audience: announcementAudience(row, w) }) },
  "platform.billing.plan.set": {
    record: (row) => (row.entityType === "Organization" ? ref("organization", row.entityId) : null),
    variant: (row) => (row.entityType === "Organization" ? null : "premium"),
    values: (row, w) => (row.entityType === "Organization" ? {} : fromTo((value, words) => asMoney(value, words, null) ?? words.word("notSet"), "premiumMonthlyPrice")(row, w)),
    lines: (row, w) => (row.entityType === "Organization" ? (row.before ? changes(row, w, PLAN_FIELDS) : holds(row.after, w, PLAN_FIELDS)) : []),
  },
  "platform.billing.price.set": {
    values: (row, w) => ({ what: w.word(`plan_${(row.entityId ?? "").replace("-", "_")}`), ...fromTo(asMoney, "price")(row, w) }),
  },
  "platform.branch.delete": {
    record: entity("branch"),
    values: (row, w) => ({ until: asMoment(row.after?.restorableUntil, w, null), state: w.word(text(row.after, "lifecycleState") ?? "ACTIVE") }),
  },
  "platform.branch.restore": { record: entity("branch"), lines: (row, w) => holds(row.before, w, [f("deletedOn", asDay, "deletedAt")]) },
  "platform.branch.pause": {
    values: (row, w) => ({ from: asDay(row.after?.startDate, w, null), to: asDay(row.after?.endDate, w, null) }),
    lines: (row, w) =>
      holds(row.after, w, [
        f("sessionsCancelled", asNumber, "sessions"),
        f("classesTouched", asNumber, "classes"),
        f("bookings", asNumber),
        f("sessionsWithPayments", asNumber, "keptWithPayments"),
      ]),
  },
  "platform.branch.pause.end": {
    values: (row, w) => ({ date: asDay(row.after?.endedOn, w, null) }),
    lines: (row, w) => holds(row.after, w, [f("sessionsBack", asNumber, "restored"), f("keptConflicts", asNumber), f("keptOther", asNumber)]),
  },
  "platform.branch.update": {
    record: entity("branch"),
    values: (row, w) => ({ what: w.list(strings(row.after?.changed).map((key) => w.word(`the_${key}`))) || w.word("the_details") }),
  },
  "platform.catalog.create": {
    ...platformCatalog,
    lines: (row, w) => holds(row.after, w, [f("defaultCut", asMoney, "defaultFixedCenterShare")]),
  },
  "platform.catalog.update": {
    ...platformCatalog,
    edit: true,
    lines: (row, w) =>
      changes(row, w, [
        f("nameEn", asIs),
        f("nameAr", asIs),
        f("defaultCut", asMoney, "defaultFixedCenterShare"),
        f("yearEndMonth", asNumber),
        f("yearEndDay", asNumber),
      ]),
  },
  "platform.catalog.deactivate": platformCatalog,
  "platform.catalog.reactivate": platformCatalog,
  "platform.catalog.delete": {
    values: (row, w) => ({ kind: w.word(`the_${row.entityType}`), name: w.word("lang") === "ar" ? text(row.before, "nameAr") : text(row.before, "nameEn") }),
  },
  "platform.catalog.reorder": { lines: (row, w) => holds(row.after, w, [f("newOrder", asNames("grade"), "gradeIds")]) },
  "platform.center.create": {
    record: entity("branch"),
    names: { organization: after("organization", "organizationId") },
    variant: (row) => (row.after?.newOrganization === true ? "newCenter" : null),
    lines: (row, w) => {
      const copied = strings(row.after?.copied);
      return copied.length > 0
        ? [
            line(w, "copiedFrom", null, w.name({ kind: "branch", id: text(row.after, "sourceCenterId") ?? "" }).label),
            line(w, "copied", null, w.list(copied.map((key) => w.word(`copy_${key}`)))),
          ]
        : [];
    },
  },
  "platform.center.lifecycle.transition": {
    record: entity("branch"),
    values: fromTo(asWord, "lifecycleState"),
    variant: (row) => (text(row.after, "lifecycleState") === "SUSPENDED" ? "suspended" : text(row.before, "lifecycleState") === "SUSPENDED" ? "reactivated" : null),
  },
  "platform.center.visibilityWindow.update": {
    edit: true,
    values: (_row, w) => ({ r: w.word("theBranch") }),
    lines: (row, w) => changes(row, w, [f("centerDataVisibilityDays", asDays), f("teacherDataVisibilityDays", asDays)]),
  },
  "platform.codes.pause": {},
  "platform.codes.resume": {},
  "platform.limits.update": {
    record: entity("limit"),
    variant: (row) => (row.after?.isDefault === true ? "reset" : null),
    values: fromTo(asNumber, "value"),
  },
  "platform.note.create": { record: (row) => ref("organization", text(row.after, "organizationId")) ?? ref("person", text(row.after, "userId")) },
  "platform.organization.limit.update": { record: entity("organization"), values: fromTo(asNumber, "maxBranches") },
  "platform.organization.owner.start": {
    record: entity("organization"),
    variant: (row) => (has(row.after, "currentOwnerUserId") ? null : "first"),
    lines: (row, w) => [...ownerOutcome(row, w), ...holds(row.after, w, [f("invitationsRevoked", asNumber)])],
  },
  "platform.organization.owner.renew": { record: entity("organization") },
  "platform.organization.owner.cancel": { record: entity("organization") },
  "platform.organization.owner.accept": { record: entity("organization"), names: { person: after("person", "userId") }, lines: ownerOutcome },
  "platform.payment.record": {
    record: payer,
    values: (row, w) => ({ amount: amountOf(row.after, w), from: asDay(row.after?.periodFrom, w, null), to: asDay(row.after?.periodTo, w, null) }),
    lines: (row, w) => holds(row.after, w, [f("paidWith", asWord, "method"), f("paidOn", asDay, "paidAt")]),
  },
  "platform.payment.proof.add": { record: payer, lines: keptWithPayment },
  "platform.payment.proof.remove": { record: payer, lines: keptWithPayment },
  "platform.payment.void": { record: payer, values: (row, w) => ({ amount: amountOf(row.after, w) }) },
  "platform.premium.grant": { record: entity("person"), variant: premiumEnd, values: premiumDays, lines: premiumStart },
  "platform.premium.extend": { record: entity("person"), variant: premiumEnd, values: premiumDays, lines: premiumStart },
  "platform.premium.revoke": { record: entity("person") },
  "platform.support.access": { record: entity("branch") },
  "platform.support.start": { names: { branch: () => null }, values: (row, w) => ({ until: asMoment(row.after?.endsAt, w, null) }) },
  "platform.support.end": { values: (row, w) => ({ why: w.word(`end_${text(row.after, "endReason") ?? "EXIT"}`) }) },
  "platform.workspace.view": { names: { person: after("person", "teacherUserId") }, values: (row, w) => ({ until: asMoment(row.after?.endsAt, w, null) }) },
  "platform.user.ban": { record: entity("person") },
  "platform.user.unban": { record: entity("person"), values: (row, w) => ({ since: asMoment(row.before?.bannedAt, w, null) }) },
  "platform.user.signOut": { record: entity("person") },
  "platform.user.temporaryPassword": { record: entity("person") },
  "platform.user.phone.release": { record: entity("person") },
  "platform.user.codes.clear": { record: entity("person") },
  "platform.user.update": {
    record: entity("person"),
    values: (row, w) => ({ what: w.list(strings(row.after?.fields).map((key) => w.word(`the_${key}`))) || w.word("the_details") }),
  },

  // Requests and bookings.
  "reservation.confirm": { record: entity("reservation"), parts: ["student"], variant: byOption },
  "reservation.reject": { record: entity("reservation"), parts: ["student"], variant: byOption },
  "sessionBooking.staffCreate": { record: after("session", "sessionId"), values: bookingStudent },
  "sessionBooking.confirm": { record: after("session", "sessionId"), values: bookingStudent, variant: byOption },
  "sessionBooking.reject": { record: after("session", "sessionId"), values: bookingStudent, variant: byOption },
  "sessionBooking.cancel": { record: after("session", "sessionId"), values: bookingStudent, variant: byTeacher },

  // Rooms.
  "room.create": { record: entity("room"), lines: (row, w) => holds(row.after, w, [f("capacity", asNumber)]) },
  "room.update": {
    record: entity("room"),
    edit: true,
    lines: (row, w) => [...changes(row, w, [f("capacity", asNumber)]), ...(strings(row.after?.fields).includes("name") ? [line(w, "roomName", null, null)] : [])],
  },
  "room.activate": { record: entity("room") },
  "room.deactivate": { record: entity("room") },
  "room.delete": {},
  "room.link": { record: entity("room"), names: { other: after("room", "otherRoomId") } },
  "room.unlink": { record: entity("room"), names: { other: after("room", "otherRoomId") } },
  "schedule.conflict.confirm": {
    record: (row) => ref(row.entityType === "ClassGroup" ? "class" : row.entityType === "ChangeRequest" ? "request" : "session", row.entityId),
    variant: (row) => (objects(row.after?.conflicts).every((item) => item.type === "hours") ? "hours" : null),
    lines: conflictLines,
  },

  // Sessions.
  "session.booking.update": {
    record: entity("session"),
    values: fromTo((value, w) => w.word(typeof value === "string" ? value : "classOption"), "bookingMode"),
    lines: joiningLines,
  },
  "session.cancel": { record: entity("session"), variant: (row) => (has(row.after, "changeRequestId") ? "asked" : null) },
  "session.close": {
    record: entity("session"),
    variant: (row) => (text(row.after, "closeMode") === "AUTO" ? "auto" : null),
    lines: (row, w) => holds(row.after, w, [f("markedAbsent", asNumber, "absentCreated")]),
  },
  "session.create": {
    record: entity("session"),
    variant: (row) =>
      row.after?.revision === true ? "revision" : row.after?.exam === true ? "exam" : text(row.after, "mode") === "oneOff" ? "oneOff" : null,
    lines: (row, w) => [
      ...holds(row.after, w, [
        f("price", asMoney, "priceSnapshot"),
        f("cut", asCut("centerShareType", "centerShareValue"), "centerShareValue"),
        f("teacher", asName("teacher"), "teacherId"),
        f("room", asName("room"), "roomId"),
        f("extraRooms", asNames("room"), "extraRoomIds"),
        f("seatLimit", asNumber),
      ]),
      ...(row.after?.holiday === true ? [line(w, "onHoliday", null, w.word("yes"))] : []),
      ...(row.after?.backdated === true ? [line(w, "backdated", null, w.word("yes"))] : []),
    ],
  },
  "session.cut.change": {
    record: entity("session"),
    values: fromTo(asCut("centerShareType", "centerShareValue"), "centerShareValue"),
    lines: (row, w) => holds(row.after, w, [f("paymentsAgain", asNumber, "paymentsResplit")]),
  },
  "session.shareOverride.update": { record: entity("session"), values: fromTo(asCut("centerShareType", "centerShareValue"), "centerShareValue") },
  "session.delete": {
    names: { teacher: before("teacher", "teacherId") },
    values: (row, w) => ({ when: slotOf(row.before, w) }),
    lines: (row, w) => holds(row.before, w, [f("class", asName("class"), "classGroupId"), f("room", asName("room"), "roomId")]),
  },
  "session.discount.set": {
    record: entity("session"),
    values: (row, w) => ({ amount: amountOf(row.after, w, "discountSnapshot"), price: amountOf(row.after, w, "priceSnapshot") }),
    lines: (row, w) => holds(row.after, w, DISCOUNT_FIELDS),
  },
  "session.discount.clear": {
    record: entity("session"),
    values: (row, w) => ({ amount: discountTyped(row.before, w) }),
    lines: (row, w) => holds(row.before, w, [f("discountBearer", asWord)]),
  },
  "session.hours.change": {
    record: entity("session"),
    values: (row, w) => ({ from: slotHours(row.before, w), to: slotHours(row.after, w) }),
    lines: (row, w) => holds(row.after, w, [f("paymentsVoided", asNumber), f("paymentsKept", asNumber)]),
  },
  "session.reschedule": {
    record: after("session", "newSessionId"),
    values: (row, w) => ({ from: slotOf(row.before, w) }),
    variant: (row) => (has(row.after, "changeRequestId") ? "asked" : null),
    lines: (row, w) => changes(row, w, [f("room", asName("room"), "roomId")]),
  },
  "session.rooms.update": {
    record: entity("session"),
    edit: true,
    lines: (row, w) => changes(row, w, [f("room", asName("room"), "roomId"), f("extraRooms", asNames("room"), "extraRoomIds")]),
  },
  "session.studentNote.update": {
    record: entity("session"),
    variant: (row) => (row.after?.hasNote === false ? "removed" : row.before?.hadNote === true ? "changed" : null),
  },
  "homework.notebook.give": {
    record: entity("session"),
    variant: (row) => (row.after?.hasHomework === false ? "removed" : row.before?.hadHomework === true ? "changed" : null),
  },
  "homework.notebook.check": {
    record: entity("session"),
    lines: (row, w) =>
      holds(row.after, w, [
        f("homeworkTicked", asNumber, "students"),
        f("notebookDone", asNumber, "done"),
        f("notebookPartly", asNumber, "partly"),
        f("notebookNotDone", asNumber, "notDone"),
      ]),
  },
  "session.workbook.attach": { record: after("session", "sessionId"), names: { workbook: after("workbook", "workbookId") } },
  "session.workbook.detach": { record: before("session", "sessionId"), names: { workbook: before("workbook", "workbookId") } },

  // Paying teachers.
  "settlement.create": {
    record: entity("settlement"),
    parts: ["period"],
    values: (row, w) => ({ amount: amountOf(row.after, w, "totalAmount") }),
    lines: (row, w) => holds(row.after, w, [f("payments", asNumber, "claimedPayments")]),
  },
  "settlement.approve": { record: entity("settlement"), values: (row, w) => ({ amount: amountOf(row.after, w, "totalAmount") }) },
  "settlement.pay": {
    record: entity("settlement"),
    parts: ["session"],
    values: (row, w) => ({ amount: amountOf(row.after, w, "totalAmount") }),
    variant: (row) => (has(row.after, "sessionId") ? "session" : null),
    lines: (row, w) => holds(row.after, w, [f("payments", asNumber, "claimedPayments")]),
  },
  "settlement.cancel": {
    record: entity("settlement"),
    values: (row, w) => ({ amount: amountOf(row.before, w, "totalAmount") }),
    lines: (row, w) => holds(row.after, w, [f("paymentsFreed", asNumber, "releasedClaims")]),
  },
  "settlement.adjust": { record: entity("settlement"), values: fromTo(asMoney, "totalAmount") },

  // Students.
  "student.block": { ...blocked("after") },
  "student.unblock": { ...blocked("before") },
  // UP1 (D-UP1-3): guardian consent is gone; this only reads the rows written before.
  "student.consent": {
    record: entity("student"),
    variant: (row) => {
      if (row.before?.method !== row.after?.method) return has(row.after, "method") ? "received" : "removed";
      return row.after?.needed === true ? "needed" : row.after?.needed === false ? "notNeeded" : null;
    },
    values: (row, w) => ({ method: asWord(row.after?.method, w, null) }),
  },
  "student.contact": {
    record: entity("student"),
    variant: (row) => ({ WILL_COME: "willCome", NO_ANSWER: "noAnswer", STOPPED: "stopped" })[text(row.after, "result") ?? ""] ?? null,
  },
  "student.report": { record: entity("student"), values: (row, w) => ({ from: asDay(row.after?.from, w, null), to: asDay(row.after?.to, w, null) }) },
  // ADD6 (D-ADD6-9): one act of a teacher with many private students, in numbers.
  "student.bring": {
    record: (row) => ref(row.entityType === "Session" ? "session" : "class", row.entityId),
    variant: (row) => (text(row.after, "via") === "excel" ? "excel" : null),
    values: (row, w) => ({ n: asNumber(row.after?.count ?? 0, w, null) }),
  },
  "student.create": {
    record: entity("student"),
    // ADD6: a teacher's private student, or one who joined a class by a teacher's link.
    variant: (row) => {
      const via = text(row.after, "via");
      return via === "link" ? "link" : row.after?.linked === true ? "linked" : via === "import" || via === "private" ? via : null;
    },
    values: (row) => ({ code: text(row.after, "studentCode") }),
  },
  // ADD7 (decision 8): many at once from the Students page. One row for each student.
  "student.classes.leave": { record: entity("student"), lines: (row, w) => holds(row.after, w, [f("classesLeft", asNames("class"), "classGroupIds")]) },
  // UP2: and what they left with it; a row from before says the first line only.
  "student.deactivate": {
    record: entity("student"),
    lines: (row, w) => holds(row.after, w, [f("classesLeft", asNames("class"), "classGroupIds"), f("bookingsCancelled", asNumber), f("requestsDeclined", asNumber)]),
  },
  "student.delete": {
    values: (row) => ({ code: text(row.before, "studentCode") }),
    variant: (row) => (row.after?.personDeleted === true ? "whole" : null),
    lines: (row, w) => holds(row.after, w, [f("blocksRemoved", asNumber)]),
  },
  "student.grade.account": { record: entity("student"), values: fromGrades },
  "student.grade.promote": {
    values: (row, w) => ({
      n: asNumber(row.after?.count, w, null),
      from: asName("grade")(row.after?.fromGradeId, w, null),
      to: asName("grade")(row.after?.toGradeId, w, null),
    }),
    lines: (row, w) => holds(row.after, w, [f("studentsNotMoved", asNumber, "skipped")]),
  },
  "student.grade.promote.undo": {
    names: { batch: entity("batch") },
    values: (row, w) => ({ n: asNumber(row.after?.reverted, w, null) }),
    lines: (row, w) => holds(row.after, w, [f("studentsNotMoved", asNumber, "skipped")]),
  },
  "student.import": { lines: importLines, values: (row, w) => ({ n: asNumber(row.after?.created ?? 0, w, null) }) },
  "student.phone.change": {
    record: entity("student"),
    variant: (row) => (row.after?.set === false ? "removed" : ({ sameStudent: "same", wrongPerson: "wrong", shared: "shared" })[text(row.after, "how") ?? ""]),
  },
  "student.phone.share": { record: entity("student"), variant: (row) => (text(row.after, "how") === "ignored" ? "ignored" : null) },
  "student.photo.update": { record: entity("student") },
  "student.photo.remove": { record: entity("student") },
  "student.promote": { record: entity("student"), values: fromGrades },
  "teacher.import": { lines: importLines, values: (row, w) => ({ n: asNumber(row.after?.created ?? 0, w, null) }) },
  // ADD6 (D-ADD6-2): the branch lets a teacher bring private students, or stops; or the teacher gives it up.
  "teacher.privateStudents": {
    record: entity("member"),
    variant: (row) => (row.after?.privateStudents === true ? null : text(row.after, "via") === "teacher" ? "own" : "off"),
  },
  // ADD7: on the branch's trail, whose student somebody is; and the teacher's own list, which only KayEdu's trail holds.
  "student.private.end": { record: entity("student"), variant: (row) => ({ newStudent: "new", student: "student" })[text(row.after, "how") ?? ""] ?? null },
  "student.private.unlink": { record: entity("student") },
  "teacher.contact.phone": { variant: (row) => (row.after?.set === false ? "removed" : text(row.after, "how") === "wrongPerson" ? "wrong" : null) },
  "teacher.contact.delete": {},
  "teacher.contact.export": { values: (row, w) => ({ n: asNumber(row.after?.count ?? 0, w, null) }) },
  "teacher.photo.update": { record: entity("member"), variant: (row) => (row.before?.hadPhoto === true ? "replaced" : null) },
  "teacher.photo.remove": { record: entity("member") },
  "teacherRequestBlock.create": { names: { person: after("person", "userId") } },
  "teacherRequestBlock.delete": { names: { person: before("person", "userId") } },

  // Terms.
  "term.create": { record: entity("term"), values: (row, w) => ({ from: asDay(row.after?.startDate, w, null), to: asDay(row.after?.endDate, w, null) }) },
  "term.update": { record: entity("term"), edit: true, lines: (row, w) => changes(row, w, [f("startDate", asDay), f("endDate", asDay)]) },
  "term.activate": { record: entity("term") },
  "term.deactivate": { record: entity("term") },
  "term.delete": { values: (row, w) => ({ from: asDay(row.before?.startDate, w, null), to: asDay(row.before?.endDate, w, null) }) },
  "term.endClasses": {
    record: entity("term"),
    values: (row, w) => ({ n: asNumber(row.after?.classes, w, null) }),
    lines: (row, w) =>
      holds(row.after, w, [f("sessionsRemoved", asNumber, "sessionsDeleted"), f("sessionsCancelled", asNumber), f("sessionsWithPayments", asNumber)]),
  },

  "user.sessions.cutoff": {
    record: entity("person"),
    variant: (row) => ({ passwordChanged: "password", removedByAdmin: "admin", roleChanged: "role" })[text(row.after, "trigger") ?? ""],
  },

  // Workbooks and codes.
  "workbook.create": {
    record: entity("workbook"),
    names: { teacher: after("teacher", "teacherId") },
    lines: (row, w) => holds(row.after, w, [...MONEY_FIELDS, f("class", asName("class"), "classGroupId"), f("buyers", asWord, "buyerRule")]),
  },
  "workbook.update": {
    record: entity("workbook"),
    edit: true,
    lines: (row, w) => [
      ...changes(row, w, [...MONEY_FIELDS, f("class", asName("class"), "classGroupId"), f("onSale", asWord, "active"), f("buyers", asWord, "buyerRule"), f("sessionsOnly", asWord)]),
      ...(row.after?.titleChanged === true ? [line(w, "workbookTitle", null, null)] : []),
      ...holds({ n: strings(row.after?.attachedSessionIds).length, m: strings(row.after?.detachedSessionIds).length }, w, [
        f("sessionsSelling", asNumber, "n"),
        f("sessionsNotSelling", asNumber, "m"),
      ]),
    ],
  },
  "workbook.delete": {
    names: { teacher: before("teacher", "teacherId") },
    lines: (row, w) => [
      ...holds(row.after, w, [f("copiesSold", asNumber), f("sales", asNumber)]),
      ...holds(row.before, w, [f("copiesHere", asNumber, "onHand"), f("owedToTeacher", asMoney, "position")]),
    ],
  },
  "workbook.sale": {
    record: after("workbook", "workbookId"),
    values: (row, w) => ({
      n: asNumber(row.after?.quantity, w, null),
      amount: amountOf(row.after, w),
      buyer: w.name({ kind: "workbookSale", id: row.entityId }).label,
    }),
    lines: (row, w) =>
      holds(row.after, w, [
        f("unitPrice", asMoney, "unitPriceSnapshot"),
        f("paidWith", asName("method"), "paymentMethodId"),
        ...SHARES,
        f("copiesLeft", asNumber, "onHandAfter"),
        ...ON_SALE,
      ]),
  },
  "workbook.sale.void": {
    record: before("workbook", "workbookId"),
    values: (row, w) => ({
      n: asNumber(row.before?.quantity, w, null),
      amount: amountOf(row.before, w),
      buyer: w.name({ kind: "workbookSale", id: row.entityId }).label,
    }),
  },
  "workbook.stock.received": stock,
  "workbook.stock.returned": stock,
  "workbook.stock.adjustment": stock,
  "workbook.teacher.pay": {
    record: after("workbook", "workbookId"),
    names: { teacher: after("teacher", "teacherId") },
    values: (row, w) => ({ amount: amountOf(row.after, w) }),
    variant: (row) => (text(row.after, "kind") === "ADVANCE" ? "advance" : null),
    lines: (row, w) => [line(w, "owedToTeacher", asMoney(row.after?.positionBefore, w, null), asMoney(row.after?.positionAfter, w, null))],
  },

  // A teacher's private workspace.
  "workspace.create": WORKSPACE,
  "workspace.rename": WORKSPACE,
  "workspace.color": { ...WORKSPACE, values: fromTo((value, w) => w.word(value === null ? "noColor" : `color_${String(value)}`), "color") },
  "workspace.archive": {
    ...WORKSPACE,
    lines: (row, w) =>
      holds(row.after, w, [f("classesStopped", asNumber, "classesDeactivated"), f("sessionsRemoved", asNumber, "sessionsDeleted"), f("sessionsCancelled", asNumber)]),
  },
  "workspace.unarchive": WORKSPACE,
  "workspace.code.create": { record: after("student", "studentProfileId"), values: (row, w) => ({ until: asMoment(row.after?.expiresAt, w, null) }) },
  "workspace.code.redeem": { record: after("student", "studentProfileId") },
  "workspace.code.revoke": { record: after("student", "studentProfileId"), variant: (row) => (row.after?.replaced === true ? "replaced" : null) },
  "workspace.invitation.accept": { record: after("student", "studentProfileId") },
  "workspace.invitation.decline": { record: entity("workspaceInvitation") },
  "workspace.invitation.cancel": { record: entity("student") },
  "workspace.student.add": {
    record: entity("student"),
    variant: (row) => (text(row.after, "source") === "copied" ? "copied" : null),
    lines: (row, w) => holds(row.after, w, [f("grade", asName("grade"), "gradeId")]),
  },
  "workspace.student.invite": { record: entity("student") },
  "workspace.student.parent": {
    record: entity("student"),
    lines: (row, w) => holds(row.after, w, [f("parentName", asWritten, "parentNameSet"), f("parentPhone", asWritten, "parentPhoneSet"), f("parentPhone2", asWritten, "parentAltPhoneSet")]),
  },
  "workspace.join": {
    record: (row) => ref("class", text(row.after, "classGroupId")) ?? ref("session", text(row.after, "sessionId")),
    names: { student: after("student", "studentProfileId") },
  },
  "workspace.joinLink.create": {
    record: (row) => ref("class", text(row.after, "classGroupId")) ?? ref("session", text(row.after, "sessionId")),
    values: (row, w) => ({ until: asMoment(row.after?.expiresAt, w, null) }),
  },
  "workspace.joinLink.revoke": {},
};

// Hoisted: the table reads better with these below it.

function announcementAudience(row: AuditFacts, w: AuditWords): string {
  const organization = text(row.after, "organizationId");
  return organization ? w.name({ kind: "organization", id: organization }).label : w.word(`audience_${text(row.after, "audience") ?? "EVERYONE"}`);
}

function premiumEnd(row: AuditFacts): string | null {
  return has(row.after, "premiumUntil") ? null : "open";
}

function premiumDays(row: AuditFacts, w: AuditWords): Record<string, string | null> {
  // Stored as the midnight after the last covered day.
  const end = Date.parse(text(row.after, "premiumUntil") ?? "");
  return { until: Number.isNaN(end) ? null : w.day(new Date(end - 1).toISOString()) };
}

function premiumStart(row: AuditFacts, w: AuditWords): AuditLine[] {
  // BUG6: the yearly end is stored only when it changed, as the midnight after its last day.
  const yearly = Date.parse(text(row.after, "premiumYearlyUntil") ?? "");
  return [
    ...holds(row.after, w, [f("premiumFrom", asDay)]),
    ...(Number.isNaN(yearly) ? [] : [line(w, "premiumYearlyUntil", null, w.day(new Date(yearly - 1).toISOString()))]),
  ];
}

/** Which of the assistant's rights came and went. */
function assistantRights(row: AuditFacts, w: AuditWords): AuditLine[] {
  const from = strings(row.before?.permissions);
  const to = strings(row.after?.permissions);
  const said = (field: string, keys: string[]) =>
    keys.length > 0 ? [line(w, field, null, w.list(keys.map((key) => w.word(`assistant_${key.replaceAll(".", "_")}`))))] : [];
  return [
    ...said("rightsAdded", to.filter((key) => !from.includes(key))),
    ...said("rightsRemoved", from.filter((key) => !to.includes(key))),
  ];
}

function bookingStudent(row: AuditFacts, w: AuditWords): Record<string, string | null> {
  return { student: w.name({ kind: "booking", id: row.entityId }).label };
}

function fromGrades(row: AuditFacts, w: AuditWords): Record<string, string | null> {
  const grade = (json: AuditJson) => asName("grade")(json?.gradeId, w, null) ?? w.word("noGrade");
  return { from: grade(row.before), to: grade(row.after) };
}

function slotHours(json: AuditJson, w: AuditWords): string | null {
  const from = text(json, "startTime");
  const to = text(json, "endTime");
  return from && to ? `${w.time(from)} – ${w.time(to)}` : null;
}

function discountTyped(json: AuditJson, w: AuditWords): string | null {
  const value = num(json, "discountValue");
  return value === null ? null : text(json, "discountKind") === "PERCENT" ? w.percent(value) : w.money(value);
}

/** Blocked from a class, or from everything one teacher teaches here. */
function blocked(side: "before" | "after"): Spec {
  const student = (row: AuditFacts) => ref("student", text(row[side], "studentProfileId")) ?? ref("person", text(row[side], "blockedUserId"));
  const refId = (row: AuditFacts) => text(row[side], "refId");
  return {
    record: student,
    variant: (row) => (text(row[side], "scope") === "TEACHER" ? "teacher" : null),
    values: (row, w) => {
      const byTeacherId = text(row[side], "scope") === "TEACHER";
      const id = text(row[side], byTeacherId ? "teacherUserId" : "classGroupId") ?? refId(row);
      return { from: id ? w.name({ kind: byTeacherId ? "teacher" : "class", id }).label : null };
    },
  };
}

// ── Reading one row ─────────────────────────────────────────────────────────

export const auditSentenceKey = (action: string): string => action.replaceAll(".", "_");

/** The most lines under one sentence; the rest are counted. */
export const AUDIT_LINES_SHOWN = 12;

/** The row as this module reads it: an array payload (the permission matrix) sits under `rows`. */
export function auditFacts(row: { action: string; entityType: string; entityId: string; before: unknown; after: unknown }): AuditFacts {
  const json = (value: unknown): AuditJson =>
    Array.isArray(value) ? { rows: value } : value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  return { action: row.action, entityType: row.entityType, entityId: row.entityId, before: json(row.before), after: json(row.after) };
}

/** The sentence, its names and what changed. An action nobody described (a row from an older version) says so. */
export function describeAudit(row: AuditFacts, w: AuditWords): AuditDescription {
  const spec = Object.hasOwn(AUDIT_SENTENCES, row.action) ? AUDIT_SENTENCES[row.action] : null;
  if (!spec) return { key: "unknown", values: {}, record: null, lines: [] };

  const recordRef = spec.record?.(row) ?? null;
  const record = recordRef ? w.name(recordRef) : null;
  const values: Record<string, string> = {};
  const set = (key: string, value: string | null | undefined) => {
    values[key] = value || "—";
  };
  if (spec.record) set("r", record?.label);
  for (const [key, find] of Object.entries(spec.names ?? {})) {
    const found = find(row);
    set(key, found ? w.name(found).label : null);
  }
  for (const part of spec.parts ?? []) set(part, record?.parts?.[part]);
  for (const [key, value] of Object.entries(spec.values?.(row, w) ?? {})) set(key, value);

  const lines = spec.lines?.(row, w) ?? [];
  // The one change is the sentence; what else the row holds stays under it.
  const changed = lines.filter((item) => item.inText !== null);
  const only = spec.edit && changed.length === 1 ? changed[0] : null;
  if (only) {
    const key = only.from === null ? (only.to === null ? "changedOnly" : "changedSet") : only.to === null ? "changedCleared" : "changedOne";
    return { key, values: { ...values, r: values.r ?? "—", field: only.inText!, from: only.from ?? "—", to: only.to ?? "—" }, record, lines: lines.filter((item) => item !== only) };
  }
  const base = auditSentenceKey(row.action);
  if (spec.edit && changed.length > 1) return { key: "changedMany", values: { ...values, r: values.r ?? "—" }, record, lines };
  const variant = spec.variant?.(row);
  return { key: variant ? `${base}__${variant}` : base, values, record, lines };
}

/** Every record a row's sentence names — collected by describing it once with a listening `name`. */
export function auditRefs(row: AuditFacts): AuditRef[] {
  const refs: AuditRef[] = [];
  const echo = (value: unknown) => String(value);
  describeAudit(row, {
    name: (wanted) => {
      refs.push(wanted);
      return { label: wanted.id, href: null, parts: {} };
    },
    word: echo,
    field: echo,
    inText: echo,
    money: echo,
    number: echo,
    percent: echo,
    day: echo,
    moment: echo,
    time: echo,
    weekday: echo,
    list: (items) => items.join(", "),
    shares: true,
  });
  return refs;
}

/**
 * Whose doing a branch reads as KayEdu's: what only KayEdu writes, whoever at
 * KayEdu pressed the button. (A KayEdu admin's other rows at a branch are named
 * by `audit-names.ts`, which knows who belongs to it.)
 */
const KAYEDU_ANSWERS: readonly string[] = ["catalog.request.added", "catalog.request.reject", "catalog.request.changes"];
export const isKayEduAction = (action: string): boolean => action.startsWith("platform.") || KAYEDU_ANSWERS.includes(action);
