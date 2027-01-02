import { createTranslator } from "use-intl/core";

import { AUDIT_SENTENCES, auditFacts, auditRefs, describeAudit, isKayEduAction, type AuditJson, type AuditName, type AuditRef } from "../../lib/audit-sentence.ts";
import { auditWords, type AuditTranslator } from "../../lib/audit-words.ts";
import { payloadKeys, written } from "./audit-actions.ts";
import { readSource } from "./source.ts";

/**
 * BUG4 (note 24) — **every audit action the app writes has its own sentence, in
 * English and in Arabic, and says all it holds.** Static: the actions and their
 * payload keys are read from the source (`audit-actions.ts`), the sentences are
 * built by the same code the pages use, and the words come from the real
 * message files. Run by `check:audit-retention`, so a new action fails until it
 * is classified *and* described.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;
type Payload = Record<string, unknown> | readonly unknown[] | null;
type Tree = { [key: string]: string | Tree };

const messages: Record<"en" | "ar", Tree> = {
  en: JSON.parse(readSource("messages/en.json")) as Tree,
  ar: JSON.parse(readSource("messages/ar.json")) as Tree,
};
const LOCALES = ["en", "ar"] as const;
const sentences = (locale: "en" | "ar") => messages[locale].AuditSentences as Tree;

/** A template's fixed start, spelled out: what its writers put after it. */
const TEMPLATES: Readonly<Record<string, readonly string[]>> = {
  "platform.catalog.*": ["create", "update", "deactivate", "reactivate", "delete", "reorder"],
  "person.phone.*": ["yes", "no", "undo"],
  "family.link.*": ["create", "revoke", "move"],
};
const spelled = (action: string): string[] => (TEMPLATES[action] ? TEMPLATES[action].map((end) => action.slice(0, -1) + end) : [action]);
const actions = [...new Set([...written.keys()].flatMap(spelled))].sort();

/** Rows no code writes any more; the ones already stored are still read. */
const OLD_ACTIONS: readonly string[] = [
  // UP1 (D-UP1-3): the consent is gone, its old rows still read.
  "student.consent",
  "account.claim.approve",
  "account.claim.reject",
  "parentLink.verify",
  "parentLink.revoke",
  "session.shareOverride.update",
  "student.photo.update",
  "student.photo.remove",
];

/** One row that reaches each variant of a sentence: [action, record type, before, after]. */
const VARIANTS: Readonly<Record<string, readonly [string, string, Payload, Payload]>> = {
  account_password_change__forced: ["account.password.change", "User", null, { forced: true }],
  account_password_change__signOut: ["account.password.change", "User", null, { othersSignedOut: true }],
  account_password_reset__phone: ["account.password.reset", "User", null, { via: "phone" }],
  account_phone_change: ["account.phone.change", "User", { set: true }, { set: true }],
  account_phone_change__added: ["account.phone.change", "User", { set: false }, { set: true }],
  account_phone_change__removed: ["account.phone.change", "User", { set: true }, { set: false }],
  account_phone_confirm__moved: ["account.phone.confirm", "User", null, { movedFromUserId: "x" }],
  account_link__signup: ["account.link", "User", null, { via: "signup" }],
  account_link__email: ["account.link", "User", null, { matchedOn: "email" }],
  account_link__phone: ["account.link", "User", null, { matchedOn: "phone" }],
  assessment_create__examSession: ["assessment.create", "Assessment", null, { type: "EXAM", classGroupId: null, examSessionId: "x" }],
  assessment_delete__examSession: ["assessment.delete", "Assessment", { type: "EXAM", classGroupId: null, examSessionId: "x" }, null],
  assessment_publish__examSession: ["assessment.publish", "Assessment", null, { classGroupId: null, examSessionId: "x" }],
  assessment_attach__moved: ["assessment.attach", "Assessment", { sessionId: "y" }, { sessionId: "x", moved: true }],
  assessment_required__off: ["assessment.required", "Assessment", { requiredToEnter: true }, { requiredToEnter: false }],
  attempt_submit__auto: ["attempt.submit", "AssessmentAttempt", null, { finalisedBy: "SYSTEM" }],
  attempt_grade__again: ["attempt.grade", "AssessmentAttempt", null, { correction: true }],
  attempt_grade__part: ["attempt.grade", "AssessmentAttempt", null, { gradingStatus: "PENDING" }],
  attendance_correct__voided: ["attendance.correct", "SessionAttendee", null, { voidedPaymentId: "x" }],
  attendance_correct__refunded: ["attendance.correct", "SessionAttendee", null, { refundedPaymentId: "x" }],
  branch_hours_update: ["branch.hours.update", "Center", null, { days: [{ dayOfWeek: 1, opensAt: "09:00", closesAt: "21:00" }] }],
  branch_hours_update__off: ["branch.hours.update", "Center", null, { days: [] }],
  branch_hours_exception_update: ["branch.hours.exception.update", "BranchHoursException", { date: "2027-01-03" }, { date: "2027-01-03" }],
  branch_hours_exception_update__moved: ["branch.hours.exception.update", "BranchHoursException", { date: "2027-01-03" }, { date: "2027-01-04" }],
  center_data_export__range: ["center.data.export", "Center", null, { from: "2027-01-01" }],
  center_logo_update__replaced: ["center.logo.update", "Center", { hadLogo: true }, {}],
  changeRequest_decline__blocked: ["changeRequest.decline", "ChangeRequest", null, { blocked: true }],
  classGroup_cover_update__replaced: ["classGroup.cover.update", "ClassGroup", { hadCover: true }, {}],
  classGroup_sessions_resync__added: ["classGroup.sessions.resync", "ClassGroup", null, { trigger: "classSchedule.create" }],
  classGroup_sessions_resync__removed: ["classGroup.sessions.resync", "ClassGroup", null, { trigger: "classSchedule.delete" }],
  enrollment_create__again: ["enrollment.create", "Enrollment", { status: "REMOVED" }, { status: "ACTIVE" }],
  enrollment_create__copied: ["enrollment.create", "Enrollment", null, { source: "termCopy" }],
  enrollment_remove__gradeMove: ["enrollment.remove", "Enrollment", null, { source: "gradeMove" }],
  family_code_issue__replaced: ["family.code.issue", "FamilyCode", null, { replacedCount: 1 }],
  family_link_create__phone: ["family.link.create", "FamilyLink", null, { source: "PARENT_PHONE" }],
  family_link_create__myChild: ["family.link.create", "FamilyLink", null, { via: "myChild" }],
  family_link_create__moved: ["family.link.create", "FamilyLink", null, { via: "recordMove" }],
  family_link_revoke__phone: ["family.link.revoke", "FamilyLink", null, { by: "parentPhone" }],
  family_link_revoke__wrongPerson: ["family.link.revoke", "FamilyLink", null, { by: "wrongPerson" }],
  family_link_revoke__moved: ["family.link.revoke", "FamilyLink", null, { by: "recordMove" }],
  invitation_revoke__lostOwner: ["invitation.revoke", "User", null, { trigger: "inviterLostOwner", count: 2 }],
  membership_create__invited: ["membership.create", "Membership", null, { via: "invitation", role: "MANAGER" }],
  membership_create__ownerChange: ["membership.create", "Membership", null, { via: "ownerChange", role: "MANAGER" }],
  membership_create__teacher: ["membership.create", "Membership", null, { role: "TEACHER" }],
  membership_create__teacherLinked: ["membership.create", "Membership", null, { role: "TEACHER", linked: true }],
  membership_delete__whole: ["membership.delete", "Membership", null, { personDeleted: true }],
  homework_notebook_give: ["homework.notebook.give", "Session", { hadHomework: false }, { hasHomework: true, length: 14 }],
  homework_notebook_give__changed: ["homework.notebook.give", "Session", { hadHomework: true }, { hasHomework: true, length: 14 }],
  homework_notebook_give__removed: ["homework.notebook.give", "Session", { hadHomework: true }, { hasHomework: false, length: 0 }],
  homework_notebook_check: ["homework.notebook.check", "Session", null, { students: 12, done: 9, partly: 2, notDone: 1 }],
  student_report: ["student.report", "StudentProfile", null, { from: "2026-10-01", to: "2026-10-31" }],
  classGroup_report: ["classGroup.report", "ClassGroup", null, { from: "2026-10-01", to: "2026-10-31", students: 12 }],
  student_contact: ["student.contact", "StudentProfile", null, { result: "OTHER" }],
  student_contact__willCome: ["student.contact", "StudentProfile", null, { result: "WILL_COME" }],
  student_contact__noAnswer: ["student.contact", "StudentProfile", null, { result: "NO_ANSWER" }],
  student_contact__stopped: ["student.contact", "StudentProfile", null, { result: "STOPPED" }],
  membership_signature_update__replaced: ["membership.signature.update", "Membership", { hadSignature: true }, {}],
  payment_void__absent: ["payment.void", "Payment", null, { trigger: "attendance.absent" }],
  payment_method_correct: ["payment.method.correct", "Payment", null, { sessionId: "x" }],
  payment_method_correct__noSession: ["payment.method.correct", "Expense", null, { sessionId: null }],
  paymentMethod_deactivate__used: ["paymentMethod.deactivate", "PaymentMethod", null, { trigger: "deleteRequestedButReferencedByPayments" }],
  permission_matrix_update: ["permission.matrix.update", "Center", [], [{ role: "MANAGER", action: "expense.manage", allowed: true }]],
  permission_matrix_update__same: ["permission.matrix.update", "Center", [], []],
  platform_billing_plan_set: ["platform.billing.plan.set", "Organization", null, {}],
  platform_billing_plan_set__premium: ["platform.billing.plan.set", "PlatformSettings", null, {}],
  platform_billing_price_set: ["platform.billing.price.set", "PlanPrice", { price: 100_000 }, { price: 120_000 }],
  platform_center_create__newCenter: ["platform.center.create", "Center", null, { newOrganization: true }],
  platform_center_lifecycle_transition__suspended: ["platform.center.lifecycle.transition", "Center", { lifecycleState: "ACTIVE" }, { lifecycleState: "SUSPENDED" }],
  platform_center_lifecycle_transition__reactivated: ["platform.center.lifecycle.transition", "Center", { lifecycleState: "SUSPENDED" }, { lifecycleState: "ACTIVE" }],
  platform_limits_update__reset: ["platform.limits.update", "PlatformLimit", { value: 3 }, { value: 2, isDefault: true }],
  platform_organization_owner_start: ["platform.organization.owner.start", "Organization", null, { currentOwnerUserId: "x", outcome: "REMOVED" }],
  platform_organization_owner_start__first: ["platform.organization.owner.start", "Organization", null, { currentOwnerUserId: null }],
  platform_premium_grant: ["platform.premium.grant", "User", null, { premiumUntil: "2027-02-01T22:00:00.000Z" }],
  platform_premium_grant__open: ["platform.premium.grant", "User", null, { premiumUntil: null }],
  platform_premium_extend: ["platform.premium.extend", "User", null, { premiumUntil: "2027-02-01T22:00:00.000Z" }],
  platform_premium_extend__open: ["platform.premium.extend", "User", null, { premiumUntil: null }],
  reservation_confirm__option: ["reservation.confirm", "Enrollment", null, { via: "joiningOption" }],
  reservation_reject__option: ["reservation.reject", "Enrollment", null, { via: "joiningOption" }],
  sessionBooking_confirm__option: ["sessionBooking.confirm", "SessionBooking", null, { via: "joiningOption" }],
  sessionBooking_reject__option: ["sessionBooking.reject", "SessionBooking", null, { via: "joiningOption" }],
  sessionBooking_cancel__teacher: ["sessionBooking.cancel", "SessionBooking", null, { via: "teacher" }],
  schedule_conflict_confirm: ["schedule.conflict.confirm", "Session", null, { conflicts: [{ type: "room", roomId: "x" }] }],
  schedule_conflict_confirm__hours: ["schedule.conflict.confirm", "Session", null, { conflicts: [{ type: "hours" }] }],
  session_cancel__asked: ["session.cancel", "Session", null, { changeRequestId: "x" }],
  session_close__auto: ["session.close", "Session", null, { closeMode: "AUTO" }],
  session_create__exam: ["session.create", "Session", null, { exam: true }],
  session_create__oneOff: ["session.create", "Session", null, { mode: "oneOff" }],
  session_create__revision: ["session.create", "Session", null, { revision: true }],
  session_reschedule__asked: ["session.reschedule", "Session", null, { changeRequestId: "x" }],
  session_studentNote_update__changed: ["session.studentNote.update", "Session", { hadNote: true }, { hasNote: true }],
  session_studentNote_update__removed: ["session.studentNote.update", "Session", { hadNote: true }, { hasNote: false }],
  settlement_pay__session: ["settlement.pay", "Settlement", null, { sessionId: "x", totalAmount: 100 }],
  student_block__teacher: ["student.block", "StudentBlock", null, { scope: "TEACHER", refId: "x" }],
  student_unblock__teacher: ["student.unblock", "StudentBlock", { scope: "TEACHER", refId: "x" }, null],
  student_consent__needed: ["student.consent", "StudentProfile", { needed: null, method: null }, { needed: true, method: null }],
  student_consent__notNeeded: ["student.consent", "StudentProfile", { needed: true, method: null }, { needed: false, method: null }],
  student_consent__received: ["student.consent", "StudentProfile", { needed: true, method: null }, { needed: true, method: "SIGNED_PAPER" }],
  student_consent__removed: ["student.consent", "StudentProfile", { needed: true, method: "SIGNED_PAPER" }, { needed: true, method: null }],
  student_create__linked: ["student.create", "StudentProfile", null, { linked: true }],
  student_create__import: ["student.create", "StudentProfile", null, { via: "import" }],
  student_create__private: ["student.create", "StudentProfile", null, { via: "private" }],
  student_create__link: ["student.create", "StudentProfile", null, { via: "link" }],
  student_bring__excel: ["student.bring", "ClassGroup", null, { count: 12, via: "excel" }],
  teacher_privateStudents: ["teacher.privateStudents", "Membership", { privateStudents: false }, { privateStudents: true, via: "request" }],
  teacher_privateStudents__own: ["teacher.privateStudents", "Membership", { privateStudents: true }, { privateStudents: false, via: "teacher" }],
  student_delete__whole: ["student.delete", "StudentProfile", null, { personDeleted: true }],
  student_phone_change__removed: ["student.phone.change", "StudentProfile", null, { set: false }],
  student_phone_change__same: ["student.phone.change", "StudentProfile", null, { how: "sameStudent" }],
  student_phone_change__wrong: ["student.phone.change", "StudentProfile", null, { how: "wrongPerson" }],
  student_phone_change__shared: ["student.phone.change", "StudentProfile", null, { how: "shared" }],
  student_phone_share__ignored: ["student.phone.share", "StudentProfile", null, { how: "ignored" }],
  student_private_end__new: ["student.private.end", "StudentProfile", null, { how: "newStudent" }],
  student_private_end__student: ["student.private.end", "StudentProfile", null, { how: "student" }],
  teacher_contact_phone__removed: ["teacher.contact.phone", "TeacherStudentContact", { set: true }, { set: false, how: "typed" }],
  teacher_contact_phone__wrong: ["teacher.contact.phone", "TeacherStudentContact", { set: true }, { set: true, how: "wrongPerson" }],
  teacher_photo_update__replaced: ["teacher.photo.update", "Membership", { hadPhoto: true }, {}],
  user_sessions_cutoff__password: ["user.sessions.cutoff", "User", null, { trigger: "passwordChanged" }],
  user_sessions_cutoff__admin: ["user.sessions.cutoff", "User", null, { trigger: "removedByAdmin" }],
  user_sessions_cutoff__role: ["user.sessions.cutoff", "User", null, { trigger: "roleChanged" }],
  workbook_teacher_pay__advance: ["workbook.teacher.pay", "WorkbookTeacherPayment", null, { kind: "ADVANCE" }],
  workspace_code_revoke__replaced: ["workspace.code.revoke", "WorkspaceShareCode", null, { replaced: true }],
  workspace_student_add__copied: ["workspace.student.add", "StudentProfile", null, { source: "copied" }],
};

/**
 * Stored keys no sentence says out loud, each with its reason. Everything else a
 * writer stores must be read by the sentence, or this gate fails: "none may show
 * a general sentence when it holds more".
 */
const RESTATES = "the action's own words already say it";
const NAMED = "an id behind a name the sentence already shows";
const SILENT: Readonly<Record<string, string>> = {
  // The state the action is named after.
  status: RESTATES,
  active: RESTATES,
  voided: RESTATES,
  refunded: RESTATES,
  revoked: RESTATES,
  deleted: RESTATES,
  linked: RESTATES,
  confirmed: RESTATES,
  verified: RESTATES,
  renamed: RESTATES,
  allSessions: RESTATES,
  mustChangePassword: RESTATES,
  phoneSet: RESTATES,
  signOutOthers: RESTATES,
  othersSignedOut: RESTATES,
  oneStep: RESTATES,
  restore: RESTATES,
  moveStudents: RESTATES,
  privateStudent: RESTATES,
  profileCreated: RESTATES,
  outcome: RESTATES,
  autoScore: RESTATES,
  gradingStatus: RESTATES,
  hasLogo: RESTATES,
  hadLogo: RESTATES,
  hasPhoto: RESTATES,
  hadPhoto: RESTATES,
  hasCover: RESTATES,
  hadCover: RESTATES,
  hasSignature: RESTATES,
  hadSignature: RESTATES,
  relinked: RESTATES,
  cancelReason: RESTATES,
  leftBy: RESTATES,
  mode: RESTATES,
  context: "which form asked; the sentence names what was saved",
  trigger: RESTATES,
  source: RESTATES,
  via: RESTATES,
  by: "who did it is the line's own person",
  offeredBy: "who did it is the line's own person",
  selfApproved: "a badge on the line",
  // Ids.
  id: NAMED,
  sessionId: NAMED,
  classGroupId: NAMED,
  teacherId: NAMED,
  teacherUserId: NAMED,
  teacherMembershipId: NAMED,
  userId: NAMED,
  accountUserId: NAMED,
  organizationId: NAMED,
  centerId: NAMED,
  categoryId: NAMED,
  roomId: NAMED,
  studentProfileId: NAMED,
  paymentId: NAMED,
  refundId: NAMED,
  enrollmentId: NAMED,
  invitationId: NAMED,
  matchedOn: "a branch finds an account by its email only; the sentence says there was one",
  membershipId: NAMED,
  inviteId: NAMED,
  ownerChangeId: NAMED,
  changeId: "the record of the correction, not something a reader can open",
  parts: "the amounts per method; the correction's own two names are said",
  walkIn: "the buyer's name, or \"someone passing by\", is said",
  // Said by the record's own name or by the time beside the line.
  kind: "part of the record's name",
  type: "part of the record's name",
  role: "always a teacher; the sentence's page is the teachers' own",
  key: "the limit's name is said",
  slug: "the branch's name is said",
  date: "part of the session's name",
  startTime: "part of the session's name",
  endTime: "part of the session's name",
  startDate: "part of the term's name",
  endDate: "part of the term's name",
  periodFrom: "part of the payment's period",
  periodTo: "part of the payment's period",
  questionCount: "said when the exam was saved",
  scoreMode: "said when it changes",
  lifecycleState: "a new branch always starts in the same state",
  organizationCreated: RESTATES,
  color: "a new workspace's colour; a change of it is said",
  premiumFrom: "said when it was given",
  premiumUntil: "said when it was given",
  premiumYearlyUntil: "said when it was given (BUG6)",
  points: "answer by answer, by id; how many changed is said",
  number: "how many corrections; the money's page lists them",
  length: "how long the note is",
  complete: "whether the clean-up reached the end of the list",
  keptCurrent: "whether this device stayed signed in; the sentence says the others were signed out",
  stoppedWaiting: "how many older attempts stopped waiting",
  placeholderRemoved: "a record that only waited for this account",
  outsideHours: "said by the clash itself",
  centerShareSnapshot: "the sale's own line says its two parts",
  teacherShareSnapshot: "the sale's own line says its two parts",
  activeAfter: "said when a sale or a delivery turns it",
  // How a discount was typed: what each side gives up, in money, is said.
  discountBranchPart: "said in money",
  discountSplitKind: "said in money",
  discountSplitValue: "said in money",
  discountSource: "a discount on one payment, or the session's own",
  // Moments of the action itself: the line's time.
  bannedAt: "the line's own time",
  closedAt: "the line's own time",
  startedAt: "the line's own time",
  endedAt: "the line's own time",
  voidedAt: "the line's own time",
  removedAt: "the line's own time",
  archivedAt: "the line's own time",
  unpublishedAt: "the line's own time",
};

/** `audit-categories.ts` holds a query on the payload, not a payload. */
const NOT_A_PAYLOAD: ReadonlySet<string> = new Set(["path", "equals"]);

const echoWords = (names: (ref: AuditRef) => AuditName = (ref) => ({ label: ref.id, href: null, parts: {} })) => {
  const echo = (value: unknown) => String(value);
  return {
    name: names, word: echo, field: echo, inText: echo, money: echo, number: echo, percent: echo,
    day: echo, moment: echo, time: echo, weekday: echo, list: (items: readonly string[]) => items.join(","), shares: true,
  };
};

const placeholders = (message: string) => new Set([...message.matchAll(/\{(\w+)[,}]/g)].map((match) => match[1]));

function translator(locale: "en" | "ar") {
  return createTranslator({ locale, messages: messages[locale] as never, onError: () => {}, getMessageFallback: ({ key }) => `!${key}` }) as unknown as AuditTranslator & {
    markup: (key: string, values: Record<string, unknown>) => string;
  };
}

/** The whole line as the page prints it, without its markup. */
function said(locale: "en" | "ar", row: { action: string; entityType: string; entityId?: string; before?: Payload; after?: Payload }, who: string, names: Record<string, string | AuditName>) {
  const t = translator(locale);
  const description = describeAudit(
    auditFacts({ action: row.action, entityType: row.entityType, entityId: row.entityId ?? "id", before: row.before ?? null, after: row.after ?? null }),
    auditWords({
      t, locale, timeZone: "Africa/Cairo", shares: true, limitsHref: null,
      names: (ref) => {
        const found = names[ref.id];
        return found === undefined ? undefined : typeof found === "string" ? { label: found, href: null } : found;
      },
    }),
  );
  const plain = (text: string) => text.replaceAll("\u00a0", " ").replaceAll("\u200f", "");
  return {
    text: plain(t.markup(`AuditSentences.${description.key}`, { who, ...description.values, a: (chunks: string) => chunks })),
    lines: description.lines.map((item) => plain(`${item.label}: ${item.from ?? "·"} > ${item.to ?? "·"}`)),
  };
}

export function auditSentenceCases(check: Check) {
  console.log("\nBUG4 note 24 — every audit action says what happened, in English and Arabic\n");

  const missing = actions.filter((action) => !Object.hasOwn(AUDIT_SENTENCES, action));
  check(`every action the app writes has a sentence of its own (${actions.length} actions)`, missing.length === 0, missing.join(", "));
  const extra = Object.keys(AUDIT_SENTENCES).filter((action) => !actions.includes(action) && !OLD_ACTIONS.includes(action));
  check("no sentence is left for an action nothing writes (the old ones are listed)", extra.length === 0, extra.join(", "));

  // Every sentence the table can answer: the plain one, and each variant.
  const reached = new Set<string>(["unknown", "changedOne", "changedSet", "changedCleared", "changedOnly", "changedMany"]);
  const problems: string[] = [];
  const reach = (action: string, entityType: string, before: Payload, after: Payload, wanted?: string) => {
    const found = describeAudit(auditFacts({ action, entityType, entityId: "id", before, after }), echoWords());
    reached.add(found.key);
    if (wanted && found.key !== wanted) problems.push(`${action}: ${found.key} instead of ${wanted}`);
    for (const locale of LOCALES) {
      const message = sentences(locale)[found.key];
      if (typeof message !== "string") {
        problems.push(`${locale}: no ${found.key}`);
        continue;
      }
      for (const name of placeholders(message)) if (name !== "who" && found.values[name] === undefined) problems.push(`${locale}: ${found.key} needs {${name}}`);
      if (message.includes("<a>") && (message.match(/<a>/g)!.length !== 1 || !message.includes("</a>"))) problems.push(`${locale}: ${found.key} links badly`);
      if (message.includes("<a>{r}</a>") && !AUDIT_SENTENCES[action].record) problems.push(`${locale}: ${found.key} links a record it does not name`);
    }
  };
  for (const [key, row] of Object.entries(VARIANTS)) reach(...row, key);
  const full = new Proxy({}, { get: (_target, key) => (key === "rows" || typeof key !== "string" ? undefined : "x"), has: () => true }) as Record<string, unknown>;
  for (const action of Object.keys(AUDIT_SENTENCES)) {
    reach(action, "Center", {}, {});
    reach(action, "Center", full, full);
  }
  check(`every sentence has its names, and links only a record it names (${reached.size} sentences)`, problems.length === 0, [...new Set(problems)].slice(0, 12).join("; "));

  const isSentence = (key: string) => typeof sentences("en")[key] === "string" && !/^(line|lineSet|lineCleared|lineChanged|more)$/.test(key);
  const unreachable = Object.keys(sentences("en")).filter((key) => isSentence(key) && !reached.has(key));
  check("every sentence in the message files can be reached", unreachable.length === 0, unreachable.join(", "));
  for (const locale of LOCALES) {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const key of Object.keys(sentences(locale)).filter(isSentence)) {
      const message = String(sentences(locale)[key]);
      if (seen.has(message)) twice.push(`${key} = ${seen.get(message)}`);
      seen.set(message, key);
    }
    check(`no two actions read the same (${locale})`, twice.length === 0, twice.join("; "));
  }
  const untranslated = Object.keys(sentences("en")).filter((key) => isSentence(key) && !/[\u0600-\u06ff]/.test(String(sentences("ar")[key])));
  check("every Arabic sentence is Arabic", untranslated.length === 0, untranslated.join(", "));

  // What is stored, and what is said.
  const unsaid: string[] = [];
  for (const [template, keys] of payloadKeys) {
    const read = new Set<string>();
    const values: unknown[] = [null, "x", 1, 7, true, ["x"], [{ dayOfWeek: 1, opensAt: "a", type: "room" }], {}];
    for (const action of spelled(template)) {
      for (const value of values) for (const other of [value, null, "y", 2, false]) {
        const listening = (answer: unknown) => new Proxy({} as Record<string, unknown>, { get: (_target, key) => (typeof key === "string" && read.add(key), answer) });
        for (const entityType of ["CatalogGrade", "User", "Organization", "Payment"])
          describeAudit({ action, entityType, entityId: "id", before: listening(other) as AuditJson, after: listening(value) as AuditJson }, echoWords());
      }
    }
    for (const [key, where] of keys) if (!read.has(key) && !NOT_A_PAYLOAD.has(key) && !SILENT[key]) unsaid.push(`${template}.${key} (${where})`);
  }
  check("everything a row holds is said, or is on the silent list with its reason", unsaid.length === 0, unsaid.join("; "));

  // The words themselves, on the note's own example and its neighbours.
  const names = { c1: "Physics · Grade 10", s1: "Physics, 3 Jan", st: "Ali Hassan", r1: "Room 1", r2: "Room 2" };
  const example = (row: Parameters<typeof said>[1], who = "Mona") => [said("en", row, who, names), said("ar", row, who, names)] as const;
  const [priceEn, priceAr] = example({ action: "classGroup.update", entityType: "ClassGroup", entityId: "c1", before: { price: 8000, roomId: "r1" }, after: { price: 10000, roomId: "r1" } });
  check(
    "\"Mona changed the price of Physics · Grade 10 from EGP 80 to EGP 100\", and nothing under it",
    priceEn.text === "Mona changed the price of Physics · Grade 10 from EGP 80 to EGP 100" && priceEn.lines.length === 0,
    `${priceEn.text} | ${priceEn.lines.join("; ")}`,
  );
  check("the same line in Arabic says who, which class, from and to", ["Mona", "Physics · Grade 10", "٨٠", "١٠٠", "السعر"].every((part) => priceAr.text.includes(part)), priceAr.text);
  const [twoEn] = example({ action: "classGroup.update", entityType: "ClassGroup", entityId: "c1", before: { price: 8000, roomId: "r1" }, after: { price: 10000, roomId: "r2" } });
  check("two changes are a sentence and one line each", twoEn.text.includes("changed Physics · Grade 10") && twoEn.lines.length === 2 && twoEn.lines.some((item) => item.includes("Room 1 > Room 2")), `${twoEn.text} | ${twoEn.lines.join("; ")}`);
  const [goneEn] = example({ action: "classGroup.update", entityType: "ClassGroup", entityId: "gone", before: { price: 1 }, after: { price: 2 } });
  check("a record that was deleted says so, never its id", goneEn.text.includes("(deleted class)") && !goneEn.text.includes("gone"), goneEn.text);
  const [unknownEn, unknownAr] = example({ action: "something.new", entityType: "Thing" });
  check("a row nobody described says so instead of showing its key", !unknownEn.text.includes("something.new") && !unknownAr.text.includes("something.new") && !unknownEn.text.startsWith("!"), unknownEn.text);

  // No word is left as a key: every sentence and line, with every stored word the app can write.
  const raw: string[] = [];
  for (const locale of LOCALES) {
    const t = translator(locale);
    const words = auditWords({ t, locale, timeZone: "UTC", shares: true, limitsHref: null, names: (ref) => ({ label: `N-${ref.id}`, href: null, parts: {} }) });
    for (const [action, entityType, before, after] of Object.values(VARIANTS)) {
      const found = describeAudit(auditFacts({ action, entityType, entityId: action.startsWith("platform.limits.") ? "signInPerEmail" : action === "platform.billing.price.set" ? "center-6" : "id", before, after }), words);
      for (const value of [...Object.values(found.values), ...found.lines.flatMap((item) => [item.label, item.from, item.to])])
        if (value && /^[a-z]+([A-Z_][A-Za-z]*)+$|^[A-Z]+(_[A-Z]+)+$/.test(value)) raw.push(`${locale}: ${action} "${value}"`);
    }
  }
  check("no stored key is shown as it is", raw.length === 0, raw.join("; "));

  // D-20 and who a branch reads.
  const shareRow = auditFacts({ action: "payment.record", entityType: "Payment", entityId: "p", before: null, after: { sessionId: "s1", amount: 10000, centerShareSnapshot: 2000, teacherShareSnapshot: 8000 } });
  const withShares = describeAudit(shareRow, echoWords()).lines.length;
  const without = describeAudit(shareRow, { ...echoWords(), shares: false }).lines;
  check("a payment's two parts are left out for a reader who may not see them", withShares === 2 && without.length === 0, `${withShares}, ${without.length}`);
  check(
    "KayEdu's own decisions read as KayEdu's; the branch's request to it does not",
    ["platform.center.lifecycle.transition", "platform.branch.pause", "catalog.request.added", "catalog.request.reject", "catalog.request.changes"].every(isKayEduAction) &&
      !["catalog.request.send", "catalog.request.resend", "classGroup.update"].some(isKayEduAction),
  );
  const asked = auditRefs(auditFacts({ action: "session.reschedule", entityType: "Session", entityId: "old", before: { roomId: "r1" }, after: { newSessionId: "s1", roomId: "r2" } }));
  check("a row asks for every name it shows", ["s1", "r1", "r2"].every((id) => asked.some((item) => item.id === id)), asked.map((item) => item.id).join(", "));
}
