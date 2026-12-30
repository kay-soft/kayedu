/**
 * Notifications check — the W1 acceptance gate (docs/03-build-order.md W1
 * "Gates"; D-W12, docs/00 §5.1 "W-batch").
 *
 * Run with:  npm run check:notifications   (staging or a local database only — S1)
 *
 * Exercises the REAL producers through the real event writers
 * (`confirmReservation`, `rejectReservation`, `confirmBooking`,
 * `rejectBooking`, `cancelSession`, `rescheduleSession`, `createBranchPause`)
 * and the real reads in `lib/db/notifications.ts`, outside the Next.js runtime:
 *
 *  1. Producers — each event writes exactly one notice per recipient: the
 *     requester on an enrolment or booking decision; each ACTIVE enrolled
 *     student and each confirmed booker on a cancel (one session, or a branch
 *     pause) or a reschedule (payload: the old session and the new one).
 *     A student with no relation to the session gets nothing.
 *  2. Same transaction — an event rolled back leaves no notice, and every
 *     producer call in lib/db hands on the event's own `tx` (static).
 *  3. Dedupe — the same event twice writes one row.
 *  4. Own notices only — another person lists none of them, cannot open one
 *     (it stays unread) and "mark all" never touches them.
 *  5. Access re-check — a deactivated profile hides session notices, a
 *     suspended or deleted branch hides every notice about it; nothing is
 *     deleted, and restoring access shows them again.
 *  6. Ids only — every payload is exactly its kind's uuids; a name is refused
 *     by the writer and by the database CHECK.
 *  7. RLS on the table, zero policies.
 *  8. Email — with EMAIL_ENABLED off nothing is sent; there is no cron.
 *  9–15. W3b (D-W32), through the real `publishAssessment`, `extendAssessment`,
 *     `deleteAssessment` and `syncAssessmentSoonNotices`: each assessment kind,
 *     the thresholds at their edges, dedupe on repeat and concurrent reads, every
 *     hiding case of the re-check, rolled-back writers, deletion, ids only.
 *  16–20. Y18 (D-Y18), through the real `syncYearEndNotice`, `recordYearDecision`
 *     and `setAccountGrade`: the year-end notice computed on read, one per system
 *     and year, hidden after a decision; Move (account grade only), Stay, CHANGED;
 *     the grade change refused while classes of the grade run; the payload CHECK.
 *  21–25. Y21 (D-Y21), through the real `syncBillingNotices`,
 *     `hiddenBillingNoticeIds` and the billing writers: who hears which reminder
 *     (admin, the organization's OWNERs only, the premium teacher), once per
 *     period, overdue past the grace, hidden once paid / renewed / no longer an
 *     Owner or admin, nothing for a premium ended long ago; the `day` CHECK;
 *     every kind's text in both languages.
 *  26–30. Y22 (D-Y22), through the real `publishAnnouncement`,
 *     `unpublishAnnouncement`, `syncAnnouncementNotices` and
 *     `hiddenAnnouncementNoticeIds`: admin-only publishing, the text rules,
 *     ids-only audit, no fan-out at publish; each audience reached exactly
 *     (Owners, staff, teachers — a workspace too —, students, parents,
 *     everyone, one organization), once, only for announcements since sign-up;
 *     a student's bell has the students' one and an Owner's does not;
 *     unpublish hides unread notices and keeps read ones; the edit trigger;
 *     the text in both languages; RLS on the new tables.
 *  31. ADD2 (D-ADD2), through the real writers and the bell itself
 *     (`lib/notifications/reach.ts`): the four notices to a parent and the pages
 *     they open, one event one notice (at the same moment too), each switch by
 *     its real action, nothing from before (`scripts/lib/add2-cases.ts`).
 *
 * Needs a reachable database and cleans up after itself.
 */


import type { NotificationKind, Prisma } from "@prisma/client";
import { IntlMessageFormat } from "intl-messageformat";

import { deleteAuditRows, deletePlatformPayments } from "./lib/audit-maintenance.ts";
import { premiumUntilForDay } from "../lib/auth/premium.ts";
import { billingToday, shiftDay } from "../lib/billing.ts";
import { recordOrganizationPayment, recordPremiumPayment, setOrganizationBillingPlan, voidPlatformPayment } from "../lib/db/billing.ts";
import { hiddenBillingNoticeIds, syncBillingNotices, wantedBillingNotices, type BillingReader } from "../lib/db/billing-notices.ts";
import {
  announcementReader,
  hiddenAnnouncementNoticeIds,
  listAnnouncements,
  publishAnnouncement,
  syncAnnouncementNotices,
  unpublishAnnouncement,
} from "../lib/db/announcements.ts";
import { announcementTextFor } from "../lib/announcements.ts";
import { createPersonalWorkspace } from "../lib/db/platform.ts";
import { gatePrisma } from "./lib/gate-db.ts";
import { assessmentDefaults, type AssessmentDraft } from "../lib/assessments.ts";
import { resolveCenterRelations } from "../lib/auth/relations.ts";
import { startAttempt, submitAttempt, type AssessmentStudent } from "../lib/db/assessment-attempts.ts";
import {
  createAssessment,
  deleteAssessment,
  extendAssessment,
  publishAssessment,
  unpublishAssessment,
  type AssessmentTeacher,
} from "../lib/db/assessments.ts";
import { createBranchPause } from "../lib/db/branch-admin.ts";
import {
  NotificationPayloadError,
  countRead,
  countUnread,
  dismissNotification,
  dismissReadNotifications,
  hiddenAssessmentNoticeIds,
  hiddenYearEndNoticeIds,
  listNotifications,
  loadNotificationSubjects,
  markAllNotificationsRead,
  markNotificationRead,
  notify,
  notifyAssessmentExtended,
  notifyAssessmentPublished,
  notifyReservationResolved,
  notifySessionCancelled,
  syncAssessmentSoonNotices,
  syncYearEndNotice,
  type NotificationReach,
  visibleWhere,
} from "../lib/db/notifications.ts";
import { setAccountGrade } from "../lib/db/account-study.ts";
import { gradeChangeBlockers, pendingYearPrompt, recordYearDecision } from "../lib/db/school-year.ts";
import { currentYearKey, schoolToday } from "../lib/school-year.ts";
import { confirmReservation, rejectReservation } from "../lib/db/reservations.ts";
import { confirmBooking, rejectBooking } from "../lib/db/session-bookings.ts";
import { cancelSession, rescheduleSession } from "../lib/db/sessions.ts";
import {
  ASSESSMENT_NOTICE_KINDS,
  ASSESSMENT_SOON,
  HIDDEN_NOTICE_KINDS,
  NOTIFICATION_KIND_LIST,
  NOTIFICATION_KINDS,
  assessmentSoonNotice,
  dedupeKeys,
  isClosedNotice,
  isIdsOnlyPayload,
  notificationHref,
} from "../lib/notifications/kinds.ts";
import { emailEnabled, queueNotificationEmails } from "../lib/notify/email.ts";
import { readSource } from "./lib/source.ts";
import { EXPECTED_NOTIFICATION_KINDS } from "./lib/expected-notification-kinds.ts";
// ADD2 — parents are told about their child's day.
import { parentNoticeCases } from "./lib/add2-cases.ts";

const prisma = await gatePrisma();
const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const STEM = "notifications-check";
const SLUG_A = `${STEM}-a`;
const SLUG_B = `${STEM}-b`;
const SLUG_W3B = `${STEM}-w3b`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function cleanup() {
  // Y22 first: its announcements hold their publisher; its workspace holds its owner.
  await cleanupAnnouncements();
  // Y21 first: its plan and payments hold their organization and accounts.
  await cleanupBilling();
  // Y18 first: its users point at its grades, which go before their system.
  await cleanupYearEnd();
  // Notices cascade with their branch and with their recipient. The W3b branch's
  // assessment writers audit, and the log is append-only (a trigger).
  const audited = await prisma.center.findMany({ where: { slug: SLUG_W3B }, select: { id: true } });
  if (audited.length > 0) await deleteAuditRows(prisma, { centerId: { in: audited.map((center) => center.id) } });
  await prisma.center.deleteMany({ where: { slug: { in: [SLUG_A, SLUG_B, SLUG_W3B] } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: `${STEM}-` } } });
}

/** A UTC-midnight day marker `days` from today, and its "YYYY-MM-DD" key. */
function day(days: number): { date: Date; key: string } {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
  return { date, key: date.toISOString().slice(0, 10) };
}

/** `premium`: a teacher who makes exams or homework (BUG6, note 40). */
async function makeUser(tag: string, premium = false) {
  return prisma.user.create({
    data: { firstName: "N", lastName: tag, email: `${STEM}-${tag}@kayedu.test`, locale: "en", premiumUntil: premium ? new Date(Date.now() + 60 * 86_400_000) : null },
  });
}

async function makeCenter(slug: string) {
  return prisma.center.create({
    data: { slug, name: slug, organization: { create: { name: slug } } },
  });
}

async function makeClass(centerId: string, teacherId: string, extra: Partial<Prisma.ClassGroupUncheckedCreateInput> = {}) {
  return prisma.classGroup.create({
    data: {
      centerId,
      teacherId,
      price: 10_000,
      startDate: day(-30).date,
      endDate: day(120).date,
      ...extra,
    },
  });
}

async function makeSession(centerId: string, classGroupId: string, teacherId: string, days: number, startTime: string) {
  const [hours, minutes] = startTime.split(":").map(Number);
  const endTime = `${String(hours + 1).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  return prisma.session.create({
    data: { centerId, classGroupId, teacherId, date: day(days).date, startTime, endTime, priceSnapshot: 10_000 },
  });
}

async function reach(userId: string): Promise<NotificationReach> {
  const relations = await resolveCenterRelations(prisma, userId);
  return { relationCenterIds: relations.map((relation) => relation.center.id) };
}

async function rowsFor(userId: string, kind?: NotificationKind) {
  return prisma.notification.findMany({
    where: { userId, ...(kind ? { kind } : {}) },
    orderBy: { createdAt: "asc" },
  });
}

/** A payload equals the expected ids — key order aside (JSONB stores keys in its own order). */
function samePayload(actual: unknown, expected: Record<string, string>): boolean {
  if (!actual || typeof actual !== "object") return false;
  const entries = Object.entries(actual as Record<string, unknown>);
  return entries.length === Object.keys(expected).length && entries.every(([key, value]) => expected[key] === value);
}

/** Runs `fn` in a transaction that is then rolled back on purpose. */
async function rolledBack(fn: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<boolean> {
  const marker = new Error("rollback on purpose");
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw marker;
    });
  } catch (error) {
    return error === marker;
  }
  return false;
}

// ── 2 (static) & 8: every producer gets the event's own tx; no cron, no sender ─

function checkStatic() {
  console.log("Static: producers, email, cron");
  const writers = ["lib/db/reservations.ts", "lib/db/session-bookings.ts", "lib/db/sessions.ts"];
  const calls = writers.flatMap((file) =>
    [...readSource(`${ROOT}/${file}`).matchAll(/\bnotify\w+\(\s*(\w+)\s*,/g)].map((match) => ({
      file,
      arg: match[1],
    })),
  );
  check(
    "The six producer calls sit in the three event writers",
    calls.length === 6,
    JSON.stringify(calls),
  );
  check(
    "Every producer call hands on the event's own transaction (`tx`)",
    calls.every((call) => call.arg === "tx"),
    JSON.stringify(calls.filter((call) => call.arg !== "tx")),
  );

  const email = readSource(`${ROOT}/lib/notify/email.ts`);
  check("lib/notify/email.ts imports nothing and calls no network — no sender exists yet", !/^import /m.test(email) && !/fetch\(/.test(email));
  const vercel = JSON.parse(readSource(`${ROOT}/vercel.json`)) as Record<string, unknown>;
  check("No cron is configured (vercel.json has no `crons`)", !("crons" in vercel));

  const before = process.env.EMAIL_ENABLED;
  delete process.env.EMAIL_ENABLED;
  const off = !emailEnabled() && queueNotificationEmails([{ userId: "u", kind: "SESSION_CANCELLED" }]).status === "off";
  process.env.EMAIL_ENABLED = "true";
  const onButNoSender = queueNotificationEmails([{ userId: "u", kind: "SESSION_CANCELLED" }]).status === "noSender";
  if (before === undefined) delete process.env.EMAIL_ENABLED;
  else process.env.EMAIL_ENABLED = before;
  check("EMAIL_ENABLED unset → off: the hook sends nothing", off);
  check("EMAIL_ENABLED=true still sends nothing until M20's sender exists", onButNoSender);
  check("This run's environment has EMAIL_ENABLED off", !emailEnabled());
}

// ── 9–15. Assessment notices (W3b, D-W32) ───────────────────────────────────

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function readyDraft(
  type: "EXAM" | "HOMEWORK",
  times: { windowStart?: Date; windowEnd?: Date; deadline?: Date },
  extra: Partial<AssessmentDraft> = {},
): AssessmentDraft {
  return {
    ...assessmentDefaults(type),
    title: `${type} fixture`,
    instructions: null,
    windowStart: times.windowStart ?? null,
    windowEnd: times.windowEnd ?? null,
    deadline: times.deadline ?? null,
    questions: [{ text: "Q", points: 1, options: [{ text: "A", isCorrect: true }, { text: "B", isCorrect: false }] }],
    ...extra,
  };
}

/** The reach a real request resolves: relations, student branches, and what the re-check hid. */
async function fullReach(userId: string, now: Date, options: { unreadOnly?: boolean } = {}): Promise<NotificationReach> {
  const relations = await resolveCenterRelations(prisma, userId);
  const studentCenterIds = relations.filter((relation) => relation.studentProfile).map((relation) => relation.center.id);
  return {
    relationCenterIds: relations.map((relation) => relation.center.id),
    studentCenterIds,
    hiddenNoticeIds: await hiddenAssessmentNoticeIds(prisma, userId, studentCenterIds, now, options),
  };
}

const noticesOf = (userId: string, assessmentId: string) =>
  prisma.notification.findMany({
    where: { userId, dedupeKey: { startsWith: dedupeKeys.assessmentPrefix(assessmentId) } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

async function visibleOf(userId: string, assessmentId: string, now: Date) {
  const { rows } = await listNotifications(prisma, userId, await fullReach(userId, now), { skip: 0, take: 100 });
  return rows.filter((row) => row.dedupeKey.startsWith(dedupeKeys.assessmentPrefix(assessmentId)));
}

/** The real writer's own transaction, rolled back after its last statement. */
function rollingBackClient() {
  const marker = new Error("rollback on purpose");
  const client = new Proxy(prisma, {
    get(target, key, receiver) {
      if (key !== "$transaction") return Reflect.get(target, key, receiver);
      return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        target.$transaction(async (tx) => {
          await fn(tx);
          throw marker;
        });
    },
  });
  return { client, isRollback: (error: unknown) => error === marker };
}

function checkSoonRulesPure() {
  console.log("\n9. The soon thresholds (pure, one constant)");
  const now = new Date("2026-11-10T10:00:00.000Z");
  const later = (ms: number) => new Date(now.getTime() + ms);
  const exam = (at: Date) => assessmentSoonNotice({ type: "EXAM", windowStart: at, deadline: null }, now);
  const homework = (at: Date) => assessmentSoonNotice({ type: "HOMEWORK", windowStart: null, deadline: at }, now);
  check("One constant: 60 minutes and 24 hours", ASSESSMENT_SOON.OPENS_SOON_MINUTES === 60 && ASSESSMENT_SOON.DUE_SOON_HOURS === 24);
  check("Exam 45 minutes from opening → opens soon", exam(later(45 * MINUTE_MS))?.kind === "ASSESSMENT_OPENS_SOON");
  check("Exam exactly 60 minutes from opening → opens soon", exam(later(60 * MINUTE_MS))?.kind === "ASSESSMENT_OPENS_SOON");
  check("Exam 60 minutes and 1 ms from opening → nothing", exam(later(60 * MINUTE_MS + 1)) === null);
  check("Exam opening right now → nothing (it has opened)", exam(now) === null);
  check("Homework 20 hours from its deadline → due soon", homework(later(20 * HOUR_MS))?.kind === "ASSESSMENT_DUE_SOON");
  check("Homework exactly 24 hours from its deadline → due soon", homework(later(24 * HOUR_MS))?.kind === "ASSESSMENT_DUE_SOON");
  check("Homework 24 hours and 1 ms from its deadline → nothing", homework(later(24 * HOUR_MS + 1)) === null);
  check("Homework at its deadline → nothing (it has closed)", homework(now) === null);
  check("An exam never reads a deadline", assessmentSoonNotice({ type: "EXAM", windowStart: null, deadline: later(MINUTE_MS) }, now) === null);
  check(
    "The deep link is the assessment's own page",
    notificationHref("ASSESSMENT_PUBLISHED", { assessmentId: "11111111-1111-4111-8111-111111111111" }) ===
      "/student/assessments/11111111-1111-4111-8111-111111111111",
  );
}

/** FIX2 (D-FIX2-7): the day's phone codes, told to KayEdu's admins (who gets one: check:phone-verification). */
async function checkPhoneCodeNotices() {
  console.log("\nFIX2. The day's WhatsApp codes");
  for (const locale of ["en", "ar"]) {
    const text = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds.PHONE_CODES_USED;
    const said = ["50", "80", "100"].map((level) => String(new IntlMessageFormat(text, locale).format({ level, percent: `P${level}`, date: "DAY" })));
    check(`${locale}: each mark has its own sentence with the day; 100 % never promises codes for resets`, new Set(said).size === 3 && said.every((line) => line.includes("DAY")) && said[0].includes("P50") && said[1].includes("P80") && !said[2].includes("P100"), said.join(" | "));
  }
  const good = { day: "2026-12-30", level: "80" };
  check("Its payload is a day and one of three marks, and nothing else", isIdsOnlyPayload("PHONE_CODES_USED", good) && [{ day: good.day }, { ...good, level: "90" }, { ...good, phone: "+201012345678" }, { ...good, day: "today" }].every((payload) => !isIdsOnlyPayload("PHONE_CODES_USED", payload as Record<string, string>)));
  check("It opens the codes on the admin's dashboard, and only an admin's inbox has it", notificationHref("PHONE_CODES_USED", good) === "/admin/platform#phone-codes" && !JSON.stringify(visibleWhere("u", { centerIds: [], accessibleCenterIds: [] } as never)).includes('{"kind":{"in":["CATALOG_REQUEST_SENT"') && JSON.stringify(visibleWhere("u", { centerIds: [], accessibleCenterIds: [], platformAdmin: true } as never)).includes("PHONE_CODES_USED"));
}

function checkAssessmentNoticeTexts() {
  console.log("\n15. The notice texts and the statics");
  // ADD2: and how many of how many did not hand it in, for ASSESSMENT_CLOSED.
  const values = { title: "T", className: "C", branch: "B", start: "S", end: "E", who: "some", missed: "6", eligible: "24" };
  for (const locale of ["en", "ar"]) {
    const kinds = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds;
    for (const kind of NOTIFICATION_KIND_LIST.filter((row) => row.startsWith("ASSESSMENT_"))) {
      for (const type of ["EXAM", "HOMEWORK"]) {
        let text = "";
        try {
          text = String(new IntlMessageFormat(kinds[kind], locale).format({ ...values, type }));
        } catch (error) {
          text = `ERROR ${String(error)}`;
        }
        const namesEnd = !text.startsWith("ERROR") && text.includes("T") && text.includes("C") && text.includes("B") && text.includes("E");
        check(`${locale} ${kind} (${type}) renders the title, class, branch and closing time`, namesEnd, text);
      }
    }
    const published = new IntlMessageFormat(kinds.ASSESSMENT_PUBLISHED, locale);
    check(`${locale}: a published exam's text states when it opens`, String(published.format({ ...values, type: "EXAM" })).includes("S"));
  }
  const writer = readSource(`${ROOT}/lib/db/assessments.ts`);
  check("Publish notifies inside its transaction", /notifyAssessmentPublished\(tx,/.test(writer));
  check("Extend notifies inside its transaction", /notifyAssessmentExtended\(tx,/.test(writer));
  check("Delete removes notices inside its transaction", /deleteAssessmentNotices\(tx,/.test(writer));
  const reachSource = readSource(`${ROOT}/lib/notifications/reach.ts`);
  check(
    "The soon sync runs only for a person with a student profile",
    /relation\.studentProfile/.test(reachSource) && /studentCenterIds\.length > 0 \? syncAssessmentSoonNotices\(/.test(reachSource),
  );
  const parentCalendar = readSource(`${ROOT}/app/[locale]/(parent)/parent/calendar/page.tsx`);
  check("The parent's calendar reads no assessment", !/assessment/i.test(parentCalendar));
  check("Every assessment kind is in the catalogue, ids only", ASSESSMENT_NOTICE_KINDS.every((kind) => NOTIFICATION_KIND_LIST.includes(kind)));
}

async function checkAssessmentNotices() {
  checkSoonRulesPure();

  const center = await makeCenter(SLUG_W3B);
  const teacherUser = await makeUser("w3b-teacher", true);
  const membership = await prisma.membership.create({
    data: { centerId: center.id, userId: teacherUser.id, role: "TEACHER", firstName: "T", lastName: "W3b" },
  });
  const teacher: AssessmentTeacher = { centerId: center.id, membershipId: membership.id, userId: teacherUser.id };
  const actor = { userId: teacherUser.id };
  const T = new Date();
  const at = (ms: number) => new Date(T.getTime() + ms);

  const makeStudentIn = async (tag: string, classGroupId: string | null, status: "ACTIVE" | "REMOVED" | "BLOCKED" = "ACTIVE") => {
    const user = await makeUser(`w3b-${tag}`);
    const profile = await prisma.studentProfile.create({
      data: { centerId: center.id, userId: user.id, studentCode: `w3b-${tag}`, firstName: "S", lastName: tag },
    });
    const enrollment = classGroupId
      ? await prisma.enrollment.create({ data: { centerId: center.id, studentProfileId: profile.id, classGroupId, status } })
      : null;
    const student: AssessmentStudent = { centerId: center.id, studentProfileId: profile.id, userId: user.id };
    return { user, profile, enrollment, student };
  };

  const newExam = async (classGroupId: string, start: number, extra: Partial<AssessmentDraft> = {}) => {
    const created = await createAssessment(prisma, actor, teacher, {
      type: "EXAM",
      classGroupId,
      draft: readyDraft("EXAM", { windowStart: at(start), windowEnd: at(start + 3 * HOUR_MS) }, { durationMinutes: 30, ...extra }),
    });
    if (!created.ok) throw new Error(`fixture exam: ${JSON.stringify(created)}`);
    return created.id;
  };
  const newHomework = async (classGroupId: string, deadline: number, extra: Partial<AssessmentDraft> = {}) => {
    const session = await makeSession(center.id, classGroupId, teacherUser.id, 1, "10:00");
    const created = await createAssessment(prisma, actor, teacher, {
      type: "HOMEWORK",
      sessionId: session.id,
      draft: readyDraft("HOMEWORK", { deadline: at(deadline) }, extra),
    });
    if (!created.ok) throw new Error(`fixture homework: ${JSON.stringify(created)}`);
    return created.id;
  };
  const publish = async (id: string, when: Date = T) => {
    const result = await publishAssessment(prisma, actor, teacher, id, when);
    if (!result.ok) throw new Error(`fixture publish: ${JSON.stringify(result)}`);
  };
  const sync = (userId: string, now: Date) => syncAssessmentSoonNotices(prisma, userId, [center.id], now);

  // ── 10. Published ─────────────────────────────────────────────────────────
  console.log("\n10. ASSESSMENT_PUBLISHED — in the publish transaction");
  const classPublish = await makeClass(center.id, teacherUser.id);
  const enrolled = await makeStudentIn("enrolled", classPublish.id);
  const left = await makeStudentIn("left", classPublish.id, "REMOVED");
  const blocked = await makeStudentIn("blocked", classPublish.id, "BLOCKED");
  const notEnrolled = await makeStudentIn("not-enrolled", null);
  const parent = await makeUser("w3b-parent");
  await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: enrolled.user.id, source: "STUDENT_INVITE" } });

  const examId = await newExam(classPublish.id, 2 * HOUR_MS);
  const unreadBefore = await countUnread(prisma, enrolled.user.id, await fullReach(enrolled.user.id, T, { unreadOnly: true }));
  const rollback = rollingBackClient();
  const refused = await publishAssessment(rollback.client, actor, teacher, examId, T).then(() => null, (error) => error);
  check(
    "A rolled-back publish leaves no notice and the row a DRAFT",
    rollback.isRollback(refused) &&
      (await noticesOf(enrolled.user.id, examId)).length === 0 &&
      (await prisma.assessment.findUniqueOrThrow({ where: { id: examId } })).status === "DRAFT",
  );
  await publish(examId);
  const publishedRows = await noticesOf(enrolled.user.id, examId);
  check("The enrolled student gets exactly one notice", publishedRows.length === 1, JSON.stringify(publishedRows));
  check("It is ASSESSMENT_PUBLISHED, about this branch", publishedRows[0]?.kind === "ASSESSMENT_PUBLISHED" && publishedRows[0]?.centerId === center.id);
  check("Its payload is the assessment's id, nothing else", samePayload(publishedRows[0]?.payload, { assessmentId: examId }));
  check("Its key is assessment:<id>:published:<publishedAt>", publishedRows[0]?.dedupeKey === `assessment:${examId}:published:${T.getTime()}`, publishedRows[0]?.dedupeKey);
  check(
    "The student's bell count rises by one",
    (await countUnread(prisma, enrolled.user.id, await fullReach(enrolled.user.id, T, { unreadOnly: true }))) === unreadBefore + 1,
  );
  for (const [name, userId] of [
    ["A student who left", left.user.id],
    ["A blocked student", blocked.user.id],
    ["A student not enrolled", notEnrolled.user.id],
    ["A parent of the enrolled student", parent.id],
    ["The teacher", teacherUser.id],
  ] as const) {
    check(`${name} gets nothing`, (await noticesOf(userId, examId)).length === 0);
  }
  await prisma.$transaction((tx) => notifyAssessmentPublished(tx, { id: examId, centerId: center.id, classGroupId: classPublish.id, examSessionId: null }, T));
  check("The same publish twice writes one row", (await noticesOf(enrolled.user.id, examId)).length === 1);
  await prisma.$transaction((tx) => notifyAssessmentPublished(tx, { id: examId, centerId: center.id, classGroupId: classPublish.id, examSessionId: null }, T));

  // ── 11. Soon, computed on read ────────────────────────────────────────────
  console.log("\n11. OPENS_SOON and DUE_SOON — computed on read, with no job");
  const classSoon = await makeClass(center.id, teacherUser.id);
  const soonStudent = await makeStudentIn("soon", classSoon.id);
  const soonLeft = await makeStudentIn("soon-left", classSoon.id, "REMOVED");
  const soonOutsider = await makeStudentIn("soon-outsider", null);
  const opens45 = await newExam(classSoon.id, 45 * MINUTE_MS);
  await publish(opens45);
  await sync(soonStudent.user.id, T);
  const soonKindsOf = async (userId: string, id: string) =>
    (await noticesOf(userId, id)).filter((row) => row.kind === "ASSESSMENT_OPENS_SOON" || row.kind === "ASSESSMENT_DUE_SOON");
  const opens = await soonKindsOf(soonStudent.user.id, opens45);
  check("An exam 45 minutes from opening produces one opens-soon notice", opens.length === 1 && opens[0].kind === "ASSESSMENT_OPENS_SOON", JSON.stringify(opens));
  check(
    "Its key is assessment:<id>:<kind>:<windowStart>",
    opens[0]?.dedupeKey === `assessment:${opens45}:ASSESSMENT_OPENS_SOON:${at(45 * MINUTE_MS).getTime()}`,
    opens[0]?.dedupeKey,
  );
  check("Its payload is ids only", samePayload(opens[0]?.payload, { assessmentId: opens45 }));
  await sync(soonStudent.user.id, T);
  await sync(soonStudent.user.id, at(MINUTE_MS));
  check("Reloading creates no second notice", (await soonKindsOf(soonStudent.user.id, opens45)).length === 1);
  await sync(soonLeft.user.id, T);
  await sync(soonOutsider.user.id, T);
  check("A student who left gets no soon notice", (await soonKindsOf(soonLeft.user.id, opens45)).length === 0);
  check("A student not enrolled gets no soon notice", (await soonKindsOf(soonOutsider.user.id, opens45)).length === 0);

  const due20 = await newHomework(classSoon.id, 20 * HOUR_MS);
  await publish(due20);
  await sync(soonStudent.user.id, T);
  const due = await soonKindsOf(soonStudent.user.id, due20);
  check("A homework due in 20 hours produces one due-soon notice", due.length === 1 && due[0].kind === "ASSESSMENT_DUE_SOON", JSON.stringify(due));
  check("Its key is assessment:<id>:<kind>:<deadline>", due[0]?.dedupeKey === `assessment:${due20}:ASSESSMENT_DUE_SOON:${at(20 * HOUR_MS).getTime()}`, due[0]?.dedupeKey);

  // Boundaries against the database, with a student who sees only this class.
  const classEdge = await makeClass(center.id, teacherUser.id);
  const edgeStudent = await makeStudentIn("edge", classEdge.id);
  const edgeExam = await newExam(classEdge.id, 5 * HOUR_MS);
  const edgeHomework = await newHomework(classEdge.id, 30 * HOUR_MS);
  await publish(edgeExam);
  await publish(edgeHomework);
  const windowStart = at(5 * HOUR_MS).getTime();
  const deadline = at(30 * HOUR_MS).getTime();
  await sync(edgeStudent.user.id, new Date(windowStart - 60 * MINUTE_MS - 1));
  check("Database: the exam at 60 minutes + 1 ms gets nothing", (await soonKindsOf(edgeStudent.user.id, edgeExam)).length === 0);
  await sync(edgeStudent.user.id, new Date(windowStart));
  check("Database: the exam at its opening moment gets nothing", (await soonKindsOf(edgeStudent.user.id, edgeExam)).length === 0);
  await sync(edgeStudent.user.id, new Date(windowStart - 60 * MINUTE_MS));
  check("Database: the exam at exactly 60 minutes gets its notice", (await soonKindsOf(edgeStudent.user.id, edgeExam)).length === 1);
  await sync(edgeStudent.user.id, new Date(deadline - 24 * HOUR_MS - 1));
  check("Database: the homework at 24 hours + 1 ms gets nothing", (await soonKindsOf(edgeStudent.user.id, edgeHomework)).length === 0);
  await sync(edgeStudent.user.id, new Date(deadline));
  check("Database: the homework at its deadline gets nothing", (await soonKindsOf(edgeStudent.user.id, edgeHomework)).length === 0);
  await sync(edgeStudent.user.id, new Date(deadline - 24 * HOUR_MS));
  check("Database: the homework at exactly 24 hours gets its notice", (await soonKindsOf(edgeStudent.user.id, edgeHomework)).length === 1);

  // Two concurrent reads.
  const classRace = await makeClass(center.id, teacherUser.id);
  const raceStudent = await makeStudentIn("race", classRace.id);
  const raceExam = await newExam(classRace.id, 30 * MINUTE_MS);
  const raceHomework = await newHomework(classRace.id, 3 * HOUR_MS);
  await publish(raceExam);
  await publish(raceHomework);
  await Promise.all([sync(raceStudent.user.id, T), sync(raceStudent.user.id, T), sync(raceStudent.user.id, T)]);
  check(
    "Concurrent reads leave one row per notice",
    (await soonKindsOf(raceStudent.user.id, raceExam)).length === 1 && (await soonKindsOf(raceStudent.user.id, raceHomework)).length === 1,
  );

  // ── 12. The re-check ──────────────────────────────────────────────────────
  console.log("\n12. The read-time re-check — hidden, never deleted");
  const visibleCount = async () => (await visibleOf(enrolled.user.id, examId, T)).length;
  const storedCount = async () => (await noticesOf(enrolled.user.id, examId)).length;
  const hiddenWhile = async (name: string, change: () => Promise<unknown>, restore: () => Promise<unknown>) => {
    const stored = await storedCount();
    await change();
    const whileHidden = await visibleCount();
    const unreadHidden = await countUnread(prisma, enrolled.user.id, await fullReach(enrolled.user.id, T, { unreadOnly: true }));
    const stillStored = await storedCount();
    await restore();
    check(`${name} hides it`, whileHidden === 0, String(whileHidden));
    check(`${name}: the bell does not count it`, unreadHidden === unreadBefore, String(unreadHidden));
    check(`${name}: the row is still stored`, stillStored === stored);
    check(`${name}: undoing it shows the notice again`, (await visibleCount()) === 1);
  };
  check("Visible with full access", (await visibleCount()) === 1);
  await hiddenWhile(
    "An inactive class",
    () => prisma.classGroup.update({ where: { id: classPublish.id }, data: { active: false } }),
    () => prisma.classGroup.update({ where: { id: classPublish.id }, data: { active: true } }),
  );
  await hiddenWhile(
    "A student leaving the class",
    () => prisma.enrollment.update({ where: { id: enrolled.enrollment!.id }, data: { status: "REMOVED" } }),
    () => prisma.enrollment.update({ where: { id: enrolled.enrollment!.id }, data: { status: "ACTIVE" } }),
  );
  await hiddenWhile(
    "A blocked enrolment",
    () => prisma.enrollment.update({ where: { id: enrolled.enrollment!.id }, data: { status: "BLOCKED" } }),
    () => prisma.enrollment.update({ where: { id: enrolled.enrollment!.id }, data: { status: "ACTIVE" } }),
  );
  await hiddenWhile(
    "A deactivated profile",
    () => prisma.studentProfile.update({ where: { id: enrolled.profile.id }, data: { active: false } }),
    () => prisma.studentProfile.update({ where: { id: enrolled.profile.id }, data: { active: true } }),
  );
  await hiddenWhile(
    "A suspended branch",
    () => prisma.center.update({ where: { id: center.id }, data: { lifecycleState: "SUSPENDED" } }),
    () => prisma.center.update({ where: { id: center.id }, data: { lifecycleState: "ACTIVE" } }),
  );
  await prisma.$transaction((tx) =>
    notify(tx, [
      {
        userId: teacherUser.id,
        kind: "ASSESSMENT_PUBLISHED",
        centerId: center.id,
        payload: { assessmentId: examId },
        dedupeKey: dedupeKeys.assessmentPublished(examId, T),
      },
    ]),
  );
  check("A person who is staff at the branch, not a student, sees no assessment notice", (await visibleOf(teacherUser.id, examId, T)).length === 0);

  const unpublishTo = await unpublishAssessment(prisma, actor, teacher, examId);
  check("Unpublish succeeds", unpublishTo.ok);
  const hiddenId = publishedRows[0].id;
  check("An unpublished assessment hides its notice", (await visibleCount()) === 0);
  check("A hidden notice cannot be opened", (await markNotificationRead(prisma, enrolled.user.id, await fullReach(enrolled.user.id, T), hiddenId)) === null);
  await markAllNotificationsRead(prisma, enrolled.user.id, await fullReach(enrolled.user.id, T, { unreadOnly: true }));
  check("\"Mark all\" leaves a hidden notice unread", (await prisma.notification.findUniqueOrThrow({ where: { id: hiddenId } })).readAt === null);
  await publish(examId, at(1_000));
  const republished = await noticesOf(enrolled.user.id, examId);
  const shown = await visibleOf(enrolled.user.id, examId, T);
  check("Republishing writes a new notice (publishedAt is in the key)", republished.length === 2, JSON.stringify(republished.map((row) => row.dedupeKey)));
  check(
    "Only the new one shows, so one publish rings once",
    shown.length === 1 && shown[0].dedupeKey === dedupeKeys.assessmentPublished(examId, at(1_000)),
    JSON.stringify(shown.map((row) => row.dedupeKey)),
  );

  // The soon notices and a final attempt.
  const { rows: beforeSubmit } = await listNotifications(prisma, soonStudent.user.id, await fullReach(soonStudent.user.id, T), { skip: 0, take: 100 });
  const dueShown = (rows: { kind: string; dedupeKey: string }[]) =>
    rows.filter((row) => row.kind === "ASSESSMENT_DUE_SOON" && row.dedupeKey.startsWith(dedupeKeys.assessmentPrefix(due20))).length;
  check("The due-soon notice shows before any attempt", dueShown(beforeSubmit) === 1);
  const started = await startAttempt(prisma, soonStudent.student, due20, T);
  if (!started.ok) throw new Error(`fixture start: ${JSON.stringify(started)}`);
  const inProgress = await visibleOf(soonStudent.user.id, due20, T);
  check("An attempt still in progress keeps it", dueShown(inProgress) === 1);
  await sync(soonStudent.user.id, T);
  check("An attempt still in progress adds no second one", (await soonKindsOf(soonStudent.user.id, due20)).length === 1);
  await submitAttempt(prisma, soonStudent.student, started.attemptId, at(MINUTE_MS));
  check("Submitting hides it", dueShown(await visibleOf(soonStudent.user.id, due20, at(MINUTE_MS))) === 0);
  await sync(soonStudent.user.id, at(2 * MINUTE_MS));
  check("A read after submitting creates nothing new", (await soonKindsOf(soonStudent.user.id, due20)).length === 1);
  const dueRow = (await soonKindsOf(soonStudent.user.id, due20))[0];
  check("The full re-check names a hidden notice", (await hiddenAssessmentNoticeIds(prisma, soonStudent.user.id, [center.id], at(MINUTE_MS))).includes(dueRow.id));
  await prisma.notification.update({ where: { id: dueRow.id }, data: { readAt: at(MINUTE_MS) } });
  check(
    "The bell's unread-only re-check leaves a read notice out",
    !(await hiddenAssessmentNoticeIds(prisma, soonStudent.user.id, [center.id], at(MINUTE_MS), { unreadOnly: true })).includes(dueRow.id),
  );

  const finalExamRows = await soonKindsOf(soonStudent.user.id, opens45);
  await prisma.assessmentAttempt.create({
    data: {
      centerId: center.id,
      assessmentId: opens45,
      studentProfileId: soonStudent.profile.id,
      startedAt: T,
      lastSeenAt: T,
      submittedAt: T,
      finalisedBy: "STUDENT",
      score: 0,
      maxScore: 1,
    },
  });
  check("A final attempt hides the opens-soon notice", !(await visibleOf(soonStudent.user.id, opens45, T)).some((row) => row.id === finalExamRows[0]?.id));
  check("It is still stored", (await soonKindsOf(soonStudent.user.id, opens45)).length === 1);

  const classDue = await makeClass(center.id, teacherUser.id);
  const dueStudent = await makeStudentIn("overdue", classDue.id);
  const timedHomework = await newHomework(classDue.id, 10 * HOUR_MS, { durationMinutes: 10 });
  await publish(timedHomework);
  await sync(dueStudent.user.id, T);
  const timedStart = await startAttempt(prisma, dueStudent.student, timedHomework, T);
  if (!timedStart.ok) throw new Error(`fixture start: ${JSON.stringify(timedStart)}`);
  const pastItsEnd = at(11 * MINUTE_MS);
  check(
    "An attempt past its end counts as final before anyone finalised it (D-W10), with nothing written",
    !(await visibleOf(dueStudent.user.id, timedHomework, pastItsEnd)).some((row) => row.kind === "ASSESSMENT_DUE_SOON") &&
      (await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: timedStart.attemptId } })).submittedAt === null,
  );

  // ── 13. Extended ──────────────────────────────────────────────────────────
  console.log("\n13. ASSESSMENT_EXTENDED — in the extend transaction");
  const classExtend = await makeClass(center.id, teacherUser.id);
  const fresh = await makeStudentIn("fresh", classExtend.id);
  const working = await makeStudentIn("working", classExtend.id);
  const finished = await makeStudentIn("finished", classExtend.id);
  const overdue = await makeStudentIn("past-end", classExtend.id);
  const gone = await makeStudentIn("gone", classExtend.id, "REMOVED");
  const extendId = await newExam(classExtend.id, -1 * HOUR_MS);
  await publish(extendId);
  for (const [student, when] of [[working.student, T], [finished.student, T], [overdue.student, at(-40 * MINUTE_MS)]] as const) {
    const result = await startAttempt(prisma, student, extendId, when);
    if (!result.ok) throw new Error(`fixture start: ${JSON.stringify(result)}`);
    if (student === finished.student) await submitAttempt(prisma, student, result.attemptId, T);
  }
  const extendedOf = async (userId: string) => (await noticesOf(userId, extendId)).filter((row) => row.kind === "ASSESSMENT_EXTENDED");
  const firstEnd = at(5 * HOUR_MS);
  const extendRollback = rollingBackClient();
  const extendRefused = await extendAssessment(extendRollback.client, actor, teacher, extendId, firstEnd, T).then(() => null, (error) => error);
  check(
    "A rolled-back extension leaves no notice and the old end",
    extendRollback.isRollback(extendRefused) &&
      (await extendedOf(fresh.user.id)).length === 0 &&
      (await prisma.assessment.findUniqueOrThrow({ where: { id: extendId } })).windowEnd?.getTime() === at(2 * HOUR_MS).getTime(),
  );
  const extended = await extendAssessment(prisma, actor, teacher, extendId, firstEnd, T);
  check("The extension succeeds", extended.ok, JSON.stringify(extended));
  check("A student with no attempt is told", (await extendedOf(fresh.user.id)).length === 1);
  check("A student mid-attempt is told", (await extendedOf(working.user.id)).length === 1);
  check("A student who submitted is not", (await extendedOf(finished.user.id)).length === 0);
  check("An attempt the extension finalised at its old end is not", (await extendedOf(overdue.user.id)).length === 0);
  check("A student who left is not", (await extendedOf(gone.user.id)).length === 0);
  check("Its key carries the new end", (await extendedOf(fresh.user.id))[0]?.dedupeKey === `assessment:${extendId}:extended:${firstEnd.getTime()}`);
  await prisma.$transaction((tx) => notifyAssessmentExtended(tx, { id: extendId, centerId: center.id, classGroupId: classExtend.id, examSessionId: null }, firstEnd));
  check("The same extension twice writes one row", (await extendedOf(fresh.user.id)).length === 1);
  const secondEnd = at(6 * HOUR_MS);
  await extendAssessment(prisma, actor, teacher, extendId, secondEnd, T);
  check("A later extension is a new notice", (await extendedOf(fresh.user.id)).length === 2);
  await prisma.classGroup.update({ where: { id: classExtend.id }, data: { active: false } });
  await extendAssessment(prisma, actor, teacher, extendId, at(7 * HOUR_MS), T);
  await prisma.classGroup.update({ where: { id: classExtend.id }, data: { active: true } });
  check("Nobody is told while the class is inactive", (await extendedOf(fresh.user.id)).length === 2);

  // ── 14. Delete, payloads, current names ───────────────────────────────────
  console.log("\n14. Deleting removes the notices; payloads are ids only; the text reads current values");
  const classDelete = await makeClass(center.id, teacherUser.id);
  const deleteStudent = await makeStudentIn("delete", classDelete.id);
  const doomed = await newExam(classDelete.id, 30 * MINUTE_MS);
  const kept = await newExam(classDelete.id, 40 * MINUTE_MS);
  await publish(doomed);
  await publish(kept);
  await sync(deleteStudent.user.id, T);
  const storedBefore = (await noticesOf(deleteStudent.user.id, doomed)).length;
  const keptBefore = (await noticesOf(deleteStudent.user.id, kept)).length;
  check("Fixture: both exams hold a published and an opens-soon notice", storedBefore === 2 && keptBefore === 2, `${storedBefore}/${keptBefore}`);
  await unpublishAssessment(prisma, actor, teacher, doomed);
  check("Unpublishing hides them and deletes none", (await noticesOf(deleteStudent.user.id, doomed)).length === 2 && (await visibleOf(deleteStudent.user.id, doomed, T)).length === 0);
  const deleteRollback = rollingBackClient();
  const deleteRefused = await deleteAssessment(deleteRollback.client, actor, teacher, doomed).then(() => null, (error) => error);
  check(
    "A rolled-back delete keeps the assessment and its notices",
    deleteRollback.isRollback(deleteRefused) && (await noticesOf(deleteStudent.user.id, doomed)).length === 2,
  );
  const removed = await deleteAssessment(prisma, actor, teacher, doomed);
  check("Deleting the draft succeeds", removed.ok, JSON.stringify(removed));
  check("It leaves no notice row, of any kind", (await prisma.notification.count({ where: { dedupeKey: { startsWith: dedupeKeys.assessmentPrefix(doomed) } } })) === 0);
  check("Another assessment's notices are untouched", (await noticesOf(deleteStudent.user.id, kept)).length === keptBefore);

  const allRows = await prisma.notification.findMany({ where: { centerId: center.id } });
  check(
    "Every assessment payload is exactly its id",
    allRows.length > 0 && allRows.every((row) => isIdsOnlyPayload(row.kind, row.payload) && UUID.test((row.payload as { assessmentId: string }).assessmentId)),
  );
  const nameRefused = await prisma
    .$transaction((tx) =>
      notify(tx, [
        {
          userId: enrolled.user.id,
          kind: "ASSESSMENT_PUBLISHED",
          centerId: center.id,
          payload: { assessmentId: examId, title: "A name" },
          dedupeKey: `assessment:${examId}:refused`,
        },
      ]),
    )
    .then(() => null, (error) => error);
  check("A title in the payload is refused by the writer", nameRefused instanceof NotificationPayloadError);

  await prisma.assessment.update({ where: { id: kept }, data: { title: "Renamed" } });
  // Frozen at creation by a trigger (D-14), so it is set there.
  const zonedSession = await prisma.session.create({
    data: {
      centerId: center.id,
      classGroupId: classDelete.id,
      teacherId: teacherUser.id,
      date: day(2).date,
      startTime: "11:00",
      endTime: "12:00",
      priceSnapshot: 10_000,
      timezone: "Asia/Dubai",
    },
  });
  const zonedHomework = await createAssessment(prisma, actor, teacher, {
    type: "HOMEWORK",
    sessionId: zonedSession.id,
    draft: readyDraft("HOMEWORK", { deadline: at(10 * HOUR_MS) }),
  });
  if (!zonedHomework.ok) throw new Error("fixture zoned homework");
  await publish(zonedHomework.id);
  const subjects = await loadNotificationSubjects(prisma, [
    ...(await noticesOf(deleteStudent.user.id, kept)),
    ...(await noticesOf(deleteStudent.user.id, zonedHomework.id)),
  ]);
  check("The text reads the current title", subjects.assessments.get(kept)?.title === "Renamed");
  check("An exam with no session reads the branch's timezone", subjects.assessments.get(kept)?.session === null && Boolean(subjects.branches.get(center.id)?.timeZone));
  check("A homework reads its session's frozen timezone", subjects.assessments.get(zonedHomework.id)?.session?.timezone === "Asia/Dubai", JSON.stringify(subjects.assessments.get(zonedHomework.id)?.session ?? null));
  check("The subjects never carry a question or a correct mark", !JSON.stringify([...subjects.assessments.values()]).includes("isCorrect"));

  await checkPhoneCodeNotices();
  checkAssessmentNoticeTexts();
}

// ── 16–20. Y18 (D-Y18): the school year's end ───────────────────────────────

const SLUG_Y18 = `${STEM}-y18`;
const Y18_SYSTEM = `${STEM} Y18 System`;

/**
 * The year-end prompt against real rows: computed on read and one notice per
 * system and year; hidden (never deleted) once decided; Move changes only the
 * account grade and is refused while classes of the current grade run (an
 * ended class doesn't block); Stay records and changes nothing; a grade the
 * student sets themselves answers the year (CHANGED); no year end, or the
 * last grade, asks nothing; the payload's one non-id key. AA4 (D-AA4-8),
 * OLD -> NEW (listed): "system = the account grade's system" -> "system =
 * User.educationSystemId"; the next grade is the next of the one shared list.
 */
async function checkYearEnd() {
  console.log("\n16. Y18 — the year-end prompt, computed on read");
  const now = new Date();
  const today = schoolToday(now);
  const [month, dayOfMonth] = [Number(today.slice(5, 7)), Number(today.slice(8, 10))];
  // Today's own day: the year end is reached from the day itself.
  const system = await prisma.catalogEducationSystem.create({
    data: { nameAr: `${Y18_SYSTEM} ar`, nameEn: Y18_SYSTEM, yearEndMonth: month, yearEndDay: dayOfMonth === 29 && month === 2 ? 28 : dayOfMonth },
  });
  // AA4: one list of grades — these sit after every real one, the third last of all.
  const grade = (n: number) =>
    prisma.catalogGrade.create({ data: { nameAr: `${Y18_SYSTEM} ${n} ar`, nameEn: `${Y18_SYSTEM} ${n}`, sortOrder: 100_000 + n } });
  const [g1, g2, g3] = [await grade(1), await grade(2), await grade(3)];
  const yearKey = currentYearKey({ month: system.yearEndMonth!, day: system.yearEndDay! }, now)!;
  check("The year end is reached on its own day (this Cairo year's key)", yearKey === Number(today.slice(0, 4)), String(yearKey));

  const center = await makeCenter(SLUG_Y18);
  const teacher = await makeUser("y18-teacher", true);
  const mover = await prisma.user.create({ data: { firstName: "N", lastName: "mover", email: `${STEM}-y18-mover@kayedu.test`, locale: "en", gradeId: g1.id, educationSystemId: system.id } });
  const stayer = await prisma.user.create({ data: { firstName: "N", lastName: "stayer", email: `${STEM}-y18-stayer@kayedu.test`, locale: "en", gradeId: g1.id, educationSystemId: system.id } });
  const newcomer = await makeUser("y18-newcomer");
  const last = await prisma.user.create({ data: { firstName: "N", lastName: "last", email: `${STEM}-y18-last@kayedu.test`, locale: "en", gradeId: g3.id, educationSystemId: system.id } });

  const profile = await prisma.studentProfile.create({
    data: { centerId: center.id, userId: mover.id, studentCode: "y18-mover", firstName: "S", lastName: "mover", gradeId: g1.id },
  });
  const running = await makeClass(center.id, teacher.id, { gradeId: g1.id });
  const ended = await makeClass(center.id, teacher.id, { gradeId: g1.id, startDate: day(-90).date, endDate: day(-1).date });
  const otherGrade = await makeClass(center.id, teacher.id, { gradeId: g2.id });
  for (const classGroupId of [running.id, ended.id, otherGrade.id]) {
    await prisma.enrollment.create({ data: { centerId: center.id, studentProfileId: profile.id, classGroupId, status: "ACTIVE" } });
  }

  const prompt = await pendingYearPrompt(prisma, mover.id, now);
  check(
    "A student whose account grade has a next grade is owed the prompt: this system, this year, grade 1 → grade 2",
    prompt?.systemId === system.id && prompt.yearKey === yearKey && prompt.fromGrade.id === g1.id && prompt.toGrade.id === g2.id,
  );
  check("The last grade of the list is never asked", (await pendingYearPrompt(prisma, last.id, now)) === null);
  check("No account grade, no prompt", (await pendingYearPrompt(prisma, newcomer.id, now)) === null);
  const noSystem = await prisma.user.create({ data: { firstName: "N", lastName: "nosystem", email: `${STEM}-y18-nosystem@kayedu.test`, locale: "en", gradeId: g1.id } });
  check("AA4: a grade but no education system on the account, no prompt — the grade no longer says which year end applies", (await pendingYearPrompt(prisma, noSystem.id, now)) === null);

  await syncYearEndNotice(prisma, mover.id, now);
  await syncYearEndNotice(prisma, mover.id, now);
  await Promise.all([syncYearEndNotice(prisma, mover.id, now), syncYearEndNotice(prisma, mover.id, now)]);
  const notices = await rowsFor(mover.id, "GRADE_YEAR_END");
  check("One notice per system and year, however often (and concurrently) it is read", notices.length === 1, String(notices.length));
  check(
    "The notice holds the system's id and the four-digit year only, and no branch",
    notices[0]?.centerId === null && samePayload(notices[0]?.payload, { systemId: system.id, yearKey: String(yearKey) }) &&
      notices[0]?.dedupeKey === dedupeKeys.gradeYearEnd(system.id, yearKey),
  );
  const reachOf = async (userId: string): Promise<NotificationReach> => ({
    ...(await reach(userId)),
    hiddenNoticeIds: await hiddenYearEndNoticeIds(prisma, userId, await pendingYearPrompt(prisma, userId, now)),
  });
  check("While owed, the notice is in the bell", (await countUnread(prisma, mover.id, await reachOf(mover.id))) === 1);
  check("No notice for a student with nothing owed", (await syncYearEndNotice(prisma, last.id, now)) === null && (await rowsFor(last.id, "GRADE_YEAR_END")).length === 0);
  check("The deep link is Account → Study details", notificationHref("GRADE_YEAR_END", { systemId: system.id, yearKey: String(yearKey) }) === "/account?tab=study#study-details");

  console.log("\n17. Y18 — changing the account grade while classes of it run");
  const refused = await recordYearDecision(prisma, mover.id, { systemId: system.id, yearKey, decision: "MOVE" }, now);
  check(
    "Move is refused while a running class of the current grade has an ACTIVE enrolment — that class only, never the ended one or another grade's",
    !refused.ok && refused.error === "classesRunning" && refused.blockers.length === 1 && refused.blockers[0].classGroupId === running.id &&
      refused.blockers[0].centerId === center.id,
    JSON.stringify(refused),
  );
  const self = await setAccountGrade(prisma, mover.id, g3.id, now);
  check("Study details' change is refused the same way, with the same list", !self.ok && self.error === "classesRunning" && self.blockers.length === 1);
  const cleared = await setAccountGrade(prisma, mover.id, null, now);
  check("Clearing the grade is a change too, and refused", !cleared.ok && cleared.error === "classesRunning");
  check(
    "A refusal writes nothing: the grade, no decision, the prompt still owed",
    (await prisma.user.findUniqueOrThrow({ where: { id: mover.id } })).gradeId === g1.id &&
      (await prisma.studentYearDecision.count({ where: { userId: mover.id } })) === 0 &&
      (await pendingYearPrompt(prisma, mover.id, now)) !== null,
  );
  // The class ends: it no longer blocks.
  await prisma.classGroup.update({ where: { id: running.id }, data: { endDate: day(-1).date } });
  check("An ended class doesn't block", (await gradeChangeBlockers(prisma, mover.id, g1.id, now)).length === 0);
  await prisma.classGroup.update({ where: { id: running.id }, data: { endDate: day(120).date, active: false } });
  check("A deactivated class doesn't block", (await gradeChangeBlockers(prisma, mover.id, g1.id, now)).length === 0);
  await prisma.enrollment.updateMany({ where: { centerId: center.id, classGroupId: running.id }, data: { status: "REMOVED" } });
  await prisma.classGroup.update({ where: { id: running.id }, data: { active: true } });
  check("A class left (no ACTIVE enrolment) doesn't block", (await gradeChangeBlockers(prisma, mover.id, g1.id, now)).length === 0);

  console.log("\n18. Y18 — Move, Stay, and what the student set themselves");
  const stale = await recordYearDecision(prisma, mover.id, { systemId: system.id, yearKey: yearKey - 1, decision: "MOVE" }, now);
  check("A posted year that is not the owed one is notPending, and writes nothing", !stale.ok && stale.error === "notPending");
  const moved = await recordYearDecision(prisma, mover.id, { systemId: system.id, yearKey, decision: "MOVE" }, now);
  const afterMove = await prisma.user.findUniqueOrThrow({ where: { id: mover.id } });
  const branchRecord = await prisma.studentProfile.findUniqueOrThrow({ where: { id: profile.id } });
  check("Move sets the account grade to the next grade", moved.ok && moved.decision === "MOVED" && afterMove.gradeId === g2.id);
  check("Move leaves the branch record unchanged (the two-layer rule)", branchRecord.gradeId === g1.id);
  check(
    "Move records MOVED once, for this system and year",
    (await prisma.studentYearDecision.findMany({ where: { userId: mover.id } })).map((row) => `${row.systemId}:${row.yearKey}:${row.decision}`).join() ===
      `${system.id}:${yearKey}:MOVED`,
  );
  check("After a decision nothing is owed", (await pendingYearPrompt(prisma, mover.id, now)) === null);
  check(
    "…and the notice is hidden from the bell, not deleted",
    (await countUnread(prisma, mover.id, await reachOf(mover.id))) === 0 && (await rowsFor(mover.id, "GRADE_YEAR_END")).length === 1,
  );
  const again = await recordYearDecision(prisma, mover.id, { systemId: system.id, yearKey, decision: "MOVE" }, now);
  check(
    "A second Move (another tab) is notPending and never moves twice",
    !again.ok && again.error === "notPending" && (await prisma.user.findUniqueOrThrow({ where: { id: mover.id } })).gradeId === g2.id,
  );
  check("The next sync writes no new notice this year", (await syncYearEndNotice(prisma, mover.id, now)) === null && (await rowsFor(mover.id, "GRADE_YEAR_END")).length === 1);

  const stayed = await recordYearDecision(prisma, stayer.id, { systemId: system.id, yearKey, decision: "STAY" }, now);
  check(
    "Stay records STAYED and keeps the grade; the prompt stops",
    stayed.ok && stayed.decision === "STAYED" && (await prisma.user.findUniqueOrThrow({ where: { id: stayer.id } })).gradeId === g1.id &&
      (await pendingYearPrompt(prisma, stayer.id, now)) === null,
  );
  const [concurrentA, concurrentB] = await Promise.all([
    recordYearDecision(prisma, stayer.id, { systemId: system.id, yearKey, decision: "STAY" }, now),
    recordYearDecision(prisma, stayer.id, { systemId: system.id, yearKey, decision: "MOVE" }, now),
  ]);
  check("Answering again is notPending either way", !concurrentA.ok && !concurrentB.ok && (await prisma.studentYearDecision.count({ where: { userId: stayer.id } })) === 1);

  const fresh = await setAccountGrade(prisma, newcomer.id, g1.id, now, undefined, system.id);
  check(
    "A grade the student sets themselves answers this year (CHANGED): a new sign-up is not asked about a year end before their first grade",
    fresh.ok && (await prisma.studentYearDecision.findFirst({ where: { userId: newcomer.id } }))?.decision === "CHANGED" &&
      (await pendingYearPrompt(prisma, newcomer.id, now)) === null,
  );

  console.log("\n19. Y18 — no year end, no prompt");
  await prisma.catalogEducationSystem.update({ where: { id: system.id }, data: { yearEndMonth: null, yearEndDay: null } });
  const unset = await prisma.user.create({ data: { firstName: "N", lastName: "unset", email: `${STEM}-y18-unset@kayedu.test`, locale: "en", gradeId: g1.id, educationSystemId: system.id } });
  check("A system with no year end asks nothing", (await pendingYearPrompt(prisma, unset.id, now)) === null);
  check("…and the old notice stays hidden", (await countUnread(prisma, mover.id, await reachOf(mover.id))) === 0);
  let halfRefused = false;
  try {
    await prisma.catalogEducationSystem.update({ where: { id: system.id }, data: { yearEndMonth: 6 } });
  } catch {
    halfRefused = true;
  }
  let badDayRefused = false;
  try {
    await prisma.catalogEducationSystem.update({ where: { id: system.id }, data: { yearEndMonth: 4, yearEndDay: 31 } });
  } catch {
    badDayRefused = true;
  }
  check("The database refuses a half-set year end and a day the month doesn't have", halfRefused && badDayRefused);

  console.log("\n20. Y18 — the payload and the text");
  check(
    "The payload is the system's id and a four-digit year — nothing else",
    isIdsOnlyPayload("GRADE_YEAR_END", { systemId: system.id, yearKey: "2026" }) &&
      !isIdsOnlyPayload("GRADE_YEAR_END", { systemId: system.id, yearKey: "26" }) &&
      !isIdsOnlyPayload("GRADE_YEAR_END", { systemId: system.id }) &&
      !isIdsOnlyPayload("SESSION_CANCELLED", { sessionId: system.id, yearKey: "2026" }),
  );
  let otherKindRefused = false;
  try {
    await prisma.notification.create({
      data: { userId: unset.id, kind: "SESSION_CANCELLED", centerId: center.id, payload: { sessionId: system.id, yearKey: "2026" }, dedupeKey: `${STEM}-y18-bad-1` },
    });
  } catch {
    otherKindRefused = true;
  }
  let textRefused = false;
  try {
    await prisma.notification.create({
      data: { userId: unset.id, kind: "GRADE_YEAR_END", centerId: null, payload: { systemId: system.id, yearKey: "Grade 9" }, dedupeKey: `${STEM}-y18-bad-2` },
    });
  } catch {
    textRefused = true;
  }
  check("The database CHECK refuses a yearKey on another kind, and text in place of the year", otherKindRefused && textRefused);
  for (const locale of ["en", "ar"]) {
    const kinds = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds;
    let text = "";
    try {
      text = String(new IntlMessageFormat(kinds.GRADE_YEAR_END, locale).format({ year: "2025/26", system: "SYS" }));
    } catch (error) {
      text = `ERROR ${String(error)}`;
    }
    check(`${locale} GRADE_YEAR_END names the school year and the system`, text.includes("2025/26") && text.includes("SYS"), text);
  }
  const subjects = await loadNotificationSubjects(prisma, notices);
  check("The text's system name is read at read time", subjects.educationSystems.get(system.id)?.nameEn === Y18_SYSTEM);
  const reachSource = readSource(`${ROOT}/lib/notifications/reach.ts`);
  check(
    "The year-end notice is synced on read for anyone (no cron) and re-checked on every read",
    /syncYearEndNotice\(prisma, userId, now\)/.test(reachSource) && /hiddenYearEndNoticeIds\(prisma, userId, prompt, options\)/.test(reachSource),
  );
}

// ── 21–25. Y21 (D-Y21): billing reminders, computed on read ─────────────────

const SLUG_Y21 = `${STEM}-y21`;
const Y21_PREFIX = `${STEM}-y21-`;

/**
 * The billing reminders against real rows: computed on read (no cron), one per
 * subject per period; the right audiences only — the admin (organizations and
 * premium teachers), the organization's OWNERs (never a manager, never anyone
 * else), the premium teacher themselves; hidden (never deleted) once the
 * period is paid, premium renewed, or the reader no longer an Owner or admin;
 * a premium that ended long ago rings no more; the payload's one non-id key.
 */
async function checkBillingReminders() {
  console.log("\n21. Y21 — billing reminders: who hears what (pure)");
  const now = new Date();
  const today = billingToday(now);
  const center = await makeCenter(SLUG_Y21);
  const organizationId = center.organizationId;
  const user = (tag: string, data: Partial<Prisma.UserUncheckedCreateInput> = {}) =>
    prisma.user.create({ data: { firstName: "N", lastName: tag, email: `${Y21_PREFIX}${tag}@kayedu.test`, locale: "en", ...data } });
  const admin = await user("admin", { isPlatformAdmin: true });
  const owner = await user("owner");
  const manager = await user("manager");
  const stranger = await user("stranger");
  const ending = await user("ending", { premiumUntil: premiumUntilForDay(shiftDay(today, 3)) });
  const ended = await user("ended", { premiumUntil: premiumUntilForDay(shiftDay(today, -2)) });
  const longAgo = await user("longago", { premiumUntil: premiumUntilForDay(shiftDay(today, -60)) });
  const ownerMembership = await prisma.membership.create({ data: { userId: owner.id, centerId: center.id, role: "OWNER" } });
  await prisma.membership.create({ data: { userId: manager.id, centerId: center.id, role: "MANAGER" } });

  // The Owner relation the way reach.ts reads it: a real OWNER relation at an accessible branch.
  await prisma.center.update({ where: { id: center.id }, data: { lifecycleState: "ACTIVE" } });
  const ownerOrgs = async (userId: string) =>
    [...new Set((await resolveCenterRelations(prisma, userId)).filter((relation) => !relation.support && relation.roles.includes("OWNER")).map((relation) => relation.center.organizationId))];
  const readerOf = async (account: { id: string; isPlatformAdmin: boolean; premiumUntil: Date | null }): Promise<BillingReader> => ({
    userId: account.id,
    isPlatformAdmin: account.isPlatformAdmin,
    premiumUntil: account.premiumUntil,
    ownerOrganizationIds: await ownerOrgs(account.id),
  });
  check("The Owner reads their organization; a manager and a stranger read none",
    (await ownerOrgs(owner.id)).includes(organizationId) && (await ownerOrgs(manager.id)).length === 0 && (await ownerOrgs(stranger.id)).length === 0);
  check("A plain reader is owed nothing (no read beyond their own account)",
    wantedBillingNotices(await readerOf(stranger), new Map(), [], today).length === 0 && (await syncBillingNotices(prisma, await readerOf(stranger), now)) === 0);

  // A plan due in 4 days: paid through today + 3.
  const start = shiftDay(today, -60);
  const planSet = await setOrganizationBillingPlan(prisma, {
    actorUserId: admin.id,
    organizationId,
    plan: { monthlyPrice: 100_000, cycle: "MONTHLY", customMonths: null, billingDay: 1, startDate: start, upfrontMonths: null, graceDays: 7, notes: null },
  });
  const pay = (to: string) =>
    recordOrganizationPayment(prisma, {
      actorUserId: admin.id,
      organizationId,
      payment: { amount: 100_000, periodFrom: start, periodTo: to, method: "CASH", reference: null, paidAt: today },
    });
  const first = await pay(shiftDay(today, 3));
  check("Fixture: the plan and a payment through today + 3", planSet.ok && first.ok);
  const dueDay = shiftDay(today, 4);

  console.log("\n22. Y21 — computed on read, once per period");
  const ownerReader = await readerOf(owner);
  const wrote = await syncBillingNotices(prisma, ownerReader, now);
  const ownerRows = await rowsFor(owner.id);
  check("The Owner gets one SUBSCRIPTION_DUE_SOON {organizationId, day: the due day}",
    wrote === 1 && ownerRows.length === 1 && ownerRows[0].kind === "SUBSCRIPTION_DUE_SOON" && ownerRows[0].centerId === null &&
      samePayload(ownerRows[0].payload, { organizationId, day: dueDay }) && ownerRows[0].dedupeKey === dedupeKeys.subscriptionDueSoon(organizationId, dueDay));
  check("…a second read writes nothing (deduplicated per period)", (await syncBillingNotices(prisma, ownerReader, now)) === 0 && (await rowsFor(owner.id)).length === 1);
  await syncBillingNotices(prisma, await readerOf(manager), now);
  check("A manager of the same branch gets nothing", (await rowsFor(manager.id)).length === 0);
  const adminReader = await readerOf(admin);
  await syncBillingNotices(prisma, adminReader, now);
  const adminRows = await rowsFor(admin.id);
  const adminHas = (kind: NotificationKind, payload: Record<string, string>) => adminRows.some((row) => row.kind === kind && samePayload(row.payload, payload));
  check("The admin gets BILLING_ORG_DUE_SOON for the organization", adminHas("BILLING_ORG_DUE_SOON", { organizationId, day: dueDay }));
  check("…BILLING_PREMIUM_DUE_SOON for a premium ending in 3 days (its last day) and for one that ended 2 days ago (inside the grace)",
    adminHas("BILLING_PREMIUM_DUE_SOON", { userId: ending.id, day: shiftDay(today, 3) }) && adminHas("BILLING_PREMIUM_DUE_SOON", { userId: ended.id, day: shiftDay(today, -2) }));
  check("…and nothing for a premium that ended 60 days ago", adminRows.every((row) => (row.payload as Record<string, string>).userId !== longAgo.id));
  check("The admin hears nothing as an Owner, the Owner nothing as an admin",
    adminRows.every((row) => !row.kind.startsWith("SUBSCRIPTION_")) && ownerRows.every((row) => !row.kind.startsWith("BILLING_")));
  await syncBillingNotices(prisma, await readerOf(ending), now);
  await syncBillingNotices(prisma, await readerOf(ended), now);
  await syncBillingNotices(prisma, await readerOf(longAgo), now);
  const endingRows = await rowsFor(ending.id);
  const endedRows = await rowsFor(ended.id);
  check("The premium teacher gets PREMIUM_ENDING_SOON {day: the last premium day}",
    endingRows.length === 1 && endingRows[0].kind === "PREMIUM_ENDING_SOON" && samePayload(endingRows[0].payload, { day: shiftDay(today, 3) }));
  check("…one whose premium ended gets PREMIUM_ENDED; one that ended 60 days ago gets nothing",
    endedRows.length === 1 && endedRows[0].kind === "PREMIUM_ENDED" && samePayload(endedRows[0].payload, { day: shiftDay(today, -2) }) &&
      (await rowsFor(longAgo.id)).length === 0);

  console.log("\n23. Y21 — overdue");
  if (first.ok) await voidPlatformPayment(prisma, { actorUserId: admin.id, paymentId: first.id, reason: "fixture" });
  const late = await pay(shiftDay(today, -9));
  const overdueDay = shiftDay(today, -8);
  await syncBillingNotices(prisma, ownerReader, now);
  await syncBillingNotices(prisma, adminReader, now);
  const ownerOverdue = (await rowsFor(owner.id, "SUBSCRIPTION_OVERDUE"))[0];
  check("Past the grace the Owner gets SUBSCRIPTION_OVERDUE for the new due day", late.ok && ownerOverdue !== undefined && samePayload(ownerOverdue.payload, { organizationId, day: overdueDay }));
  check("…and the admin BILLING_ORG_OVERDUE", (await rowsFor(admin.id, "BILLING_ORG_OVERDUE")).some((row) => samePayload(row.payload, { organizationId, day: overdueDay })));
  const ownerHidden = await hiddenBillingNoticeIds(prisma, ownerReader, now);
  const dueSoonRow = (await rowsFor(owner.id, "SUBSCRIPTION_DUE_SOON"))[0];
  check("The earlier due-soon notice (another period) is hidden; the overdue one shows",
    ownerHidden.includes(dueSoonRow.id) && !ownerHidden.includes(ownerOverdue?.id ?? ""));
  const visible = await countUnread(prisma, owner.id, { relationCenterIds: [center.id], hiddenNoticeIds: ownerHidden });
  check("…so the Owner's bell counts one", visible === 1, String(visible));

  console.log("\n24. Y21 — hidden once it no longer holds (never deleted)");
  const paid = await recordOrganizationPayment(prisma, {
    actorUserId: admin.id,
    organizationId,
    payment: { amount: 300_000, periodFrom: shiftDay(today, -8), periodTo: shiftDay(today, 60), method: "CASH", reference: null, paidAt: today },
  });
  const afterPay = await hiddenBillingNoticeIds(prisma, ownerReader, now);
  check("Paying the period hides every one of the Owner's reminders", paid.ok && (await rowsFor(owner.id)).every((row) => afterPay.includes(row.id)));
  check("…and syncing again writes nothing new (paid up)", (await syncBillingNotices(prisma, ownerReader, now)) === 0);
  check("…the rows are still there (hidden, not deleted)", (await rowsFor(owner.id)).length === 2);
  if (late.ok) await voidPlatformPayment(prisma, { actorUserId: admin.id, paymentId: late.id, reason: "fixture" });
  if (paid.ok) await voidPlatformPayment(prisma, { actorUserId: admin.id, paymentId: paid.id, reason: "fixture" });
  await prisma.membership.update({ where: { id: ownerMembership.id }, data: { active: false } });
  const exOwner = await readerOf(owner);
  check("An Owner no longer: their organization's reminders hide even when owed again",
    exOwner.ownerOrganizationIds.length === 0 && (await hiddenBillingNoticeIds(prisma, exOwner, now)).length === (await rowsFor(owner.id)).length);
  const notAdmin = { ...adminReader, isPlatformAdmin: false };
  const adminBilling = (await rowsFor(admin.id)).filter((row) => row.kind.startsWith("BILLING_"));
  const hiddenForNonAdmin = await hiddenBillingNoticeIds(prisma, notAdmin, now);
  check("An admin no longer: every admin billing reminder hides", adminBilling.every((row) => hiddenForNonAdmin.includes(row.id)));
  const renewed = await recordPremiumPayment(prisma, {
    actorUserId: admin.id,
    userId: ending.id,
    payment: { months: 1, amount: 50_000, method: "CASH", reference: null, paidAt: today },
    now,
  });
  const endingAfter = await prisma.user.findUniqueOrThrow({ where: { id: ending.id } });
  check("Renewing premium hides \"Premium ends on…\" (its day is no longer the last day)",
    renewed.ok && (await hiddenBillingNoticeIds(prisma, await readerOf(endingAfter), now)).includes(endingRows[0].id));

  console.log("\n25. Y21 — the payload and the text");
  check("A billing payload is an id and a calendar day — nothing else",
    isIdsOnlyPayload("SUBSCRIPTION_DUE_SOON", { organizationId, day: today }) &&
      isIdsOnlyPayload("PREMIUM_ENDED", { day: today }) &&
      !isIdsOnlyPayload("SUBSCRIPTION_DUE_SOON", { organizationId, day: "next Tuesday" }) &&
      !isIdsOnlyPayload("SUBSCRIPTION_DUE_SOON", { organizationId }) &&
      !isIdsOnlyPayload("SESSION_CANCELLED", { sessionId: organizationId, day: today }));
  const refused = async (data: Prisma.NotificationUncheckedCreateInput) => {
    try {
      await prisma.notification.create({ data });
      return false;
    } catch {
      return true;
    }
  };
  check("The database CHECK refuses a day on another kind, and text in place of the day",
    (await refused({ userId: stranger.id, kind: "SESSION_CANCELLED", centerId: center.id, payload: { sessionId: organizationId, day: today }, dedupeKey: `${Y21_PREFIX}bad-1` })) &&
      (await refused({ userId: stranger.id, kind: "PREMIUM_ENDED", centerId: null, payload: { day: "soon" }, dedupeKey: `${Y21_PREFIX}bad-2` })));
  check("Each billing kind links where its reader acts (admin billing pages, the dashboard, Account → Premium)",
    notificationHref("BILLING_ORG_OVERDUE", { organizationId, day: today }) === `/admin/billing/organizations/${organizationId}` &&
      notificationHref("BILLING_PREMIUM_DUE_SOON", { userId: ending.id, day: today }) === `/admin/billing/teachers/${ending.id}` &&
      notificationHref("SUBSCRIPTION_OVERDUE", { organizationId, day: today }) === "/dashboard" &&
      notificationHref("PREMIUM_ENDED", { day: today }) === "/account?tab=premium#premium");
  const values: Record<string, Record<string, string>> = {
    BILLING_ORG_DUE_SOON: { organization: "ORG", date: "DATE", when: "future" },
    BILLING_ORG_OVERDUE: { organization: "ORG", date: "DATE", when: "past" },
    BILLING_PREMIUM_DUE_SOON: { teacher: "TCH", date: "DATE", when: "past" },
    BILLING_PREMIUM_OVERDUE: { teacher: "TCH", date: "DATE", when: "past" },
    SUBSCRIPTION_DUE_SOON: { organization: "ORG", date: "DATE", when: "future" },
    SUBSCRIPTION_OVERDUE: { organization: "ORG", date: "DATE", when: "past" },
    PREMIUM_ENDING_SOON: { date: "DATE" },
    PREMIUM_ENDED: { date: "DATE" },
  };
  for (const locale of ["en", "ar"]) {
    const kinds = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds;
    for (const [kind, args] of Object.entries(values)) {
      let text = "";
      try {
        text = String(new IntlMessageFormat(kinds[kind], locale).format(args));
      } catch (error) {
        text = `ERROR ${String(error)}`;
      }
      check(`${locale} ${kind} names its subject and the day`, text.includes("DATE") && (!args.organization || text.includes("ORG")) && (!args.teacher || text.includes("TCH")), text);
    }
  }
  const reachSource = readSource(`${ROOT}/lib/notifications/reach.ts`);
  check("Billing reminders are synced on read and re-checked on every read (no cron); an Owner is a real OWNER relation, never support mode",
    /syncBillingNotices\(prisma, reader, now\)/.test(reachSource) && /hiddenBillingNoticeIds\(prisma, reader, now, options\)/.test(reachSource) &&
      /!relation\.support && relation\.roles\.includes\("OWNER"\)/.test(reachSource));
}

async function cleanupBilling() {
  const orgs = await prisma.organization.findMany({ where: { name: SLUG_Y21 }, select: { id: true } });
  const users = await prisma.user.findMany({ where: { email: { startsWith: Y21_PREFIX } }, select: { id: true } });
  const orgIds = orgs.map((row) => row.id);
  const userIds = users.map((row) => row.id);
  const payments = await prisma.platformPayment.findMany({ where: { OR: [{ organizationId: { in: orgIds } }, { teacherUserId: { in: userIds } }] }, select: { id: true } });
  await deleteAuditRows(prisma, {
    OR: [
      { entityType: "PlatformPayment", entityId: { in: payments.map((row) => row.id) } },
      { entityType: "Organization", entityId: { in: orgIds } },
      { entityType: "User", entityId: { in: userIds } },
    ],
  });
  await deletePlatformPayments(prisma, { id: { in: payments.map((row) => row.id) } });
  await prisma.organizationBilling.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.center.deleteMany({ where: { slug: SLUG_Y21 } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: Y21_PREFIX } } });
}

// ── 26–30. Y22 (D-Y22): KayEdu announcements ────────────────────────────────

const SLUG_Y22 = `${STEM}-y22`;
const SLUG_Y22_OTHER = `${STEM}-y22-other`;
const Y22_PREFIX = `${STEM}-y22-`;

async function checkAnnouncements() {
  console.log("\n26. Y22 — publishing: admin only, the text rules, ids-only audit, no fan-out");
  const now = new Date();
  const published = new Date(now.getTime() - 60 * MINUTE_MS);
  const before = new Date(now.getTime() - 2 * HOUR_MS);
  const user = (tag: string, data: Partial<Prisma.UserUncheckedCreateInput> = {}) =>
    prisma.user.create({ data: { firstName: "N", lastName: tag, email: `${Y22_PREFIX}${tag}@kayedu.test`, locale: "en", createdAt: before, ...data } });
  const branch = await makeCenter(SLUG_Y22);
  const other = await makeCenter(SLUG_Y22_OTHER);
  await prisma.center.updateMany({ where: { id: { in: [branch.id, other.id] } }, data: { lifecycleState: "ACTIVE" } });
  const admin = await user("admin", { isPlatformAdmin: true });
  const owner = await user("owner");
  const manager = await user("manager");
  const teacher = await user("teacher");
  const student = await user("student");
  const parent = await user("parent");
  const stranger = await user("stranger");
  const otherOwner = await user("other-owner");
  const wsTeacher = await user("ws-teacher");
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, centerId: branch.id, role: "OWNER" },
      { userId: manager.id, centerId: branch.id, role: "MANAGER" },
      { userId: teacher.id, centerId: branch.id, role: "TEACHER" },
      { userId: otherOwner.id, centerId: other.id, role: "OWNER" },
    ],
  });
  await prisma.studentProfile.create({ data: { userId: student.id, centerId: branch.id, studentCode: "Y22-N-1", firstName: "N", lastName: "student", active: true } });
  await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: student.id, status: "ACTIVE", source: "STUDENT_INVITE" } });
  await prisma.$transaction((tx) =>
    createPersonalWorkspace(tx, { owner: { id: wsTeacher.id, firstName: "N", lastName: "ws-teacher", email: wsTeacher.email, phone: null }, name: `${STEM} y22 workspace` }),
  );

  const text = { titleAr: null, bodyAr: null, titleEn: "Y22 secret title", bodyEn: "Y22 body" };
  const refusedForOwner = await publishAnnouncement(prisma, { actorUserId: owner.id, announcement: { ...text, audience: "EVERYONE", organizationId: null } });
  const listForOwner = await listAnnouncements(prisma, { actorUserId: owner.id });
  check("An Owner (not a platform admin) is refused publishing and the list (forbidden)",
    !refusedForOwner.ok && refusedForOwner.error === "forbidden" && !listForOwner.ok);
  const noLanguage = await publishAnnouncement(prisma, { actorUserId: admin.id, announcement: { titleAr: " ", bodyAr: null, titleEn: null, bodyEn: null, audience: "EVERYONE", organizationId: null } });
  const halfLanguage = await publishAnnouncement(prisma, { actorUserId: admin.id, announcement: { titleAr: "عنوان", bodyAr: null, titleEn: null, bodyEn: null, audience: "EVERYONE", organizationId: null } });
  const noOrganization = await publishAnnouncement(prisma, { actorUserId: admin.id, announcement: { ...text, audience: "ORGANIZATION", organizationId: null } });
  check("No language → missingLanguage; a title without its body → incompleteLanguage; ORGANIZATION without one → organizationNotFound",
    !noLanguage.ok && noLanguage.error === "missingLanguage" && !halfLanguage.ok && halfLanguage.error === "incompleteLanguage" &&
      !noOrganization.ok && noOrganization.error === "organizationNotFound");
  let databaseRefused = false;
  try {
    await prisma.platformAnnouncement.create({ data: { titleAr: "عنوان", audience: "EVERYONE", publishedById: admin.id } });
  } catch {
    databaseRefused = true;
  }
  check("The database CHECK refuses a title without its body", databaseRefused);

  const publish = async (audience: Parameters<typeof publishAnnouncement>[1]["announcement"]["audience"], organizationId: string | null = null, both = false) => {
    const result = await publishAnnouncement(prisma, {
      actorUserId: admin.id,
      now: published,
      announcement: { ...text, ...(both ? { titleAr: "عنوان سري", bodyAr: "نص" } : {}), audience, organizationId },
    });
    if (!result.ok) throw new Error(`fixture announcement ${audience}: ${result.error}`);
    return result.id;
  };
  const ids = {
    OWNERS: await publish("OWNERS"),
    STAFF: await publish("STAFF"),
    TEACHERS: await publish("TEACHERS"),
    STUDENTS: await publish("STUDENTS", null, true),
    PARENTS: await publish("PARENTS"),
    EVERYONE: await publish("EVERYONE"),
    ORGANIZATION: await publish("ORGANIZATION", branch.organizationId),
  };
  const fixtureIds = Object.values(ids);
  const audit = await prisma.auditLog.findMany({ where: { action: "platform.announcement.publish", entityType: "PlatformAnnouncement", entityId: { in: fixtureIds } } });
  check("Each publish writes one platform.announcement.publish row: centre-less, the audience and languages — never the title or body",
    audit.length === fixtureIds.length &&
      audit.every((row) => row.centerId === null && row.actorUserId === admin.id && !JSON.stringify(row.after).includes("Y22") && !JSON.stringify(row.after).includes("سري")),
    JSON.stringify(audit.map((row) => row.after)));
  const fanOut = await prisma.notification.count({ where: { kind: "PLATFORM_ANNOUNCEMENT", user: { email: { startsWith: Y22_PREFIX } } } });
  check("Publishing writes no notice to anyone — no fan-out (rule 12)", fanOut === 0);
  const publishSource = readSource(`${ROOT}/lib/db/announcements.ts`);
  const publishBody = publishSource.slice(publishSource.indexOf("export function publishAnnouncement("), publishSource.indexOf("export function unpublishAnnouncement("));
  check("publishAnnouncement calls no notify() (statics)", publishBody.length > 0 && !/\bnotify\(/.test(publishBody));

  console.log("\n27. Y22 — computed on read: each announcement reaches exactly its audience, once");
  const late = await user("late", { createdAt: now });
  const ours = async (userId: string) =>
    (await rowsFor(userId, "PLATFORM_ANNOUNCEMENT"))
      .map((row) => (row.payload as Record<string, string>).announcementId)
      .filter((id) => fixtureIds.includes(id))
      .sort();
  const want = (...audiences: (keyof typeof ids)[]) => audiences.map((audience) => ids[audience]).sort();
  const expected: [string, { id: string; createdAt: Date }, string[]][] = [
    ["An Owner", owner, want("OWNERS", "STAFF", "EVERYONE", "ORGANIZATION")],
    ["A manager", manager, want("STAFF", "EVERYONE", "ORGANIZATION")],
    ["A branch teacher", teacher, want("TEACHERS", "EVERYONE", "ORGANIZATION")],
    ["A student", student, want("STUDENTS", "EVERYONE", "ORGANIZATION")],
    ["A parent", parent, want("PARENTS", "EVERYONE")],
    ["An account with no relation", stranger, want("EVERYONE")],
    ["Another organization's Owner", otherOwner, want("OWNERS", "STAFF", "EVERYONE")],
    ["A teacher with only a PERSONAL workspace", wsTeacher, want("TEACHERS", "EVERYONE")],
    ["The platform admin", admin, want("EVERYONE")],
    ["An account created after they were published", late, []],
  ];
  for (const [label, account, wanted] of expected) {
    await syncAnnouncementNotices(prisma, { userId: account.id, createdAt: account.createdAt }, now);
    const got = await ours(account.id);
    check(`${label} gets exactly ${wanted.length} announcement notice(s)`, JSON.stringify(got) === JSON.stringify(wanted), JSON.stringify({ got, wanted }));
  }
  const again = await syncAnnouncementNotices(prisma, { userId: owner.id, createdAt: owner.createdAt }, now);
  check("A second read writes nothing (deduplicated per announcement)", again === 0 && (await ours(owner.id)).length === 4);
  const studentRows = (await rowsFor(student.id, "PLATFORM_ANNOUNCEMENT")).filter((row) => fixtureIds.includes((row.payload as Record<string, string>).announcementId));
  check("A notice is {announcementId} only, centre-less, keyed by the announcement",
    studentRows.every((row) => row.centerId === null && isIdsOnlyPayload(row.kind, row.payload) &&
      row.dedupeKey === dedupeKeys.platformAnnouncement((row.payload as Record<string, string>).announcementId)));
  const pureReader = await announcementReader(prisma, wsTeacher.id);
  check("The audience rule: a workspace teacher is a teacher, not an Owner or staff, and belongs to no organization",
    pureReader !== null && pureReader.teacher && !pureReader.owner && !pureReader.staff && pureReader.organizationIds.length === 0);

  console.log("\n28. Y22 — a student's bell has the students' announcement; an Owner's does not");
  const fullAnnouncementReach = async (userId: string): Promise<NotificationReach> => ({
    ...(await reach(userId)),
    hiddenNoticeIds: await hiddenAnnouncementNoticeIds(prisma, userId),
  });
  const visibleIds = async (userId: string) =>
    (await listNotifications(prisma, userId, await fullAnnouncementReach(userId), { skip: 0, take: 100 })).rows
      .filter((row) => row.kind === "PLATFORM_ANNOUNCEMENT")
      .map((row) => (row.payload as Record<string, string>).announcementId);
  const studentSees = await visibleIds(student.id);
  const ownerSees = await visibleIds(owner.id);
  check("The students' announcement is in the student's bell (unread) and not in the Owner's",
    studentSees.includes(ids.STUDENTS) && !ownerSees.includes(ids.STUDENTS) &&
      (await countUnread(prisma, student.id, await fullAnnouncementReach(student.id))) >= 3);

  console.log("\n29. Y22 — unpublish hides unread notices; a read one stays");
  const ownerEveryone = (await rowsFor(owner.id, "PLATFORM_ANNOUNCEMENT")).find((row) => (row.payload as Record<string, string>).announcementId === ids.EVERYONE)!;
  await markNotificationRead(prisma, owner.id, await fullAnnouncementReach(owner.id), ownerEveryone.id);
  const refusedUnpublish = await unpublishAnnouncement(prisma, { actorUserId: owner.id, announcementId: ids.EVERYONE });
  check("An Owner may not unpublish (forbidden)", !refusedUnpublish.ok && refusedUnpublish.error === "forbidden");
  const unpublished = await unpublishAnnouncement(prisma, { actorUserId: admin.id, announcementId: ids.EVERYONE });
  const twice = await unpublishAnnouncement(prisma, { actorUserId: admin.id, announcementId: ids.EVERYONE });
  check("The admin unpublishes once; a second time is refused (alreadyUnpublished)", unpublished.ok && !twice.ok && twice.error === "alreadyUnpublished");
  check("The Owner already read it: it stays in their bell", (await visibleIds(owner.id)).includes(ids.EVERYONE));
  check("The student had not: it is gone from their bell — hidden, not deleted",
    !(await visibleIds(student.id)).includes(ids.EVERYONE) && (await ours(student.id)).includes(ids.EVERYONE));
  const lateParent = await user("late-parent", { createdAt: before });
  await prisma.familyLink.create({ data: { parentUserId: lateParent.id, studentUserId: student.id, status: "ACTIVE", source: "STUDENT_INVITE" } });
  await syncAnnouncementNotices(prisma, { userId: lateParent.id, createdAt: lateParent.createdAt }, now);
  check("A first read after the unpublish is never given it", JSON.stringify(await ours(lateParent.id)) === JSON.stringify(want("PARENTS")));
  const unpublishRow = await prisma.auditLog.findFirst({ where: { action: "platform.announcement.unpublish", entityId: ids.EVERYONE } });
  check("Unpublishing writes one platform.announcement.unpublish row, ids only", unpublishRow !== null && unpublishRow.centerId === null && !JSON.stringify(unpublishRow.after).includes("Y22"));
  await prisma.membership.updateMany({ where: { userId: teacher.id, centerId: branch.id }, data: { active: false } });
  check("Someone who leaves the audience loses an unread notice of it (the teachers' one, membership deactivated)",
    !(await visibleIds(teacher.id)).includes(ids.TEACHERS));
  let editRefused = false;
  try {
    await prisma.platformAnnouncement.update({ where: { id: ids.STUDENTS }, data: { titleEn: "Changed" } });
  } catch {
    editRefused = true;
  }
  check("The database refuses an edit to an announcement (only the unpublish may change it)", editRefused);

  console.log("\n30. Y22 — the text: rendered from the row, in the reader's language");
  const subjects = await loadNotificationSubjects(prisma, studentRows);
  const both = subjects.announcements.get(ids.STUDENTS);
  check("The notice names its announcement (both languages loaded at read time)", both?.titleEn === text.titleEn && both?.titleAr === "عنوان سري");
  check("A reader sees their language when it is there, else the other one",
    both !== undefined && announcementTextFor("ar", both).title === "عنوان سري" && announcementTextFor("en", both).title === text.titleEn &&
      announcementTextFor("ar", { ...text }).title === text.titleEn);
  for (const locale of ["en", "ar"]) {
    const kinds = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds;
    let rendered = "";
    try {
      rendered = String(new IntlMessageFormat(kinds.PLATFORM_ANNOUNCEMENT, locale).format({ title: "TITLE" }));
    } catch (error) {
      rendered = `ERROR ${String(error)}`;
    }
    check(`${locale} PLATFORM_ANNOUNCEMENT names its title`, rendered.includes("TITLE"), rendered);
  }
  const reachSource = readSource(`${ROOT}/lib/notifications/reach.ts`);
  check("Announcements are synced on read and re-checked on every read (no cron, no fan-out)",
    /syncAnnouncementNotices\(prisma, \{ userId, createdAt: account\.createdAt \}, now\)/.test(reachSource) && /hiddenAnnouncementNoticeIds\(prisma, userId\)/.test(reachSource));
  const actions = readSource(`${ROOT}/app/[locale]/(admin)/admin/announcements/actions.ts`);
  const exports = [...actions.matchAll(/export async function (\w+)\([\s\S]*?\{([\s\S]*?)\n\}/g)];
  check("Both announcement actions start with requirePlatformAdmin()",
    exports.length === 2 && exports.every(([, , body]) => /^\s*const admin = await requirePlatformAdmin\(\);/.test(body)));
  const rls = await prisma.$queryRaw<{ relname: string; on: boolean }[]>`
    SELECT c.relname, c.relrowsecurity AS on FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname IN ('PlatformAnnouncement', 'AdminNote')`;
  check("RLS is on for PlatformAnnouncement and AdminNote", rls.length === 2 && rls.every((row) => row.on));
}

async function cleanupAnnouncements() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: Y22_PREFIX } }, select: { id: true } });
  const userIds = users.map((row) => row.id);
  const announcements = await prisma.platformAnnouncement.findMany({ where: { publishedById: { in: userIds } }, select: { id: true } });
  await deleteAuditRows(prisma, { entityType: "PlatformAnnouncement", entityId: { in: announcements.map((row) => row.id) } });
  await prisma.platformAnnouncement.deleteMany({ where: { id: { in: announcements.map((row) => row.id) } } });
  const orgs = await prisma.organization.findMany({
    where: { OR: [{ name: { in: [SLUG_Y22, SLUG_Y22_OTHER] } }, { ownerUserId: { in: userIds } }] },
    select: { id: true },
  });
  await prisma.center.deleteMany({ where: { organizationId: { in: orgs.map((row) => row.id) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((row) => row.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

async function cleanupYearEnd() {
  await prisma.center.deleteMany({ where: { slug: SLUG_Y18 } });
  // Decisions cascade with their user and their system; users go first (they point at the grades).
  await prisma.user.deleteMany({ where: { email: { startsWith: `${STEM}-y18-` } } });
  await prisma.catalogGrade.deleteMany({ where: { nameEn: { startsWith: Y18_SYSTEM } } });
  await prisma.catalogEducationSystem.deleteMany({ where: { nameEn: Y18_SYSTEM } });
}

async function main() {
  await cleanup();
  checkStatic();

  console.log("\nDatabase-backed checks");
  const centerA = await makeCenter(SLUG_A);
  const centerB = await makeCenter(SLUG_B);
  const manager = await makeUser("manager");
  const teacher = await makeUser("teacher", true);
  const student = await makeUser("student"); // the one who is notified
  const booker = await makeUser("booker"); // books a session, never enrolled
  const outsider = await makeUser("outsider"); // no relation to anything here

  const classA = await makeClass(centerA.id, teacher.id, { sessionBookingMode: "APPROVAL" });
  const classDeclined = await makeClass(centerA.id, teacher.id);
  const classRollback = await makeClass(centerA.id, teacher.id);
  const classB = await makeClass(centerB.id, teacher.id);

  // ── 1. Enrolment request approved / declined ──────────────────────────────
  console.log("\n1. Producers");
  const approveMe = await prisma.reservation.create({
    data: { centerId: centerA.id, classGroupId: classA.id, studentId: student.id },
  });
  const approved = await prisma.$transaction((tx) => confirmReservation(tx, centerA.id, approveMe.id, manager.id));
  const approvedRows = await rowsFor(student.id, "ENROLLMENT_APPROVED");
  check("Approving a request confirms it", approved.ok, JSON.stringify(approved));
  check(
    "…and writes one ENROLLMENT_APPROVED notice for the student, about this branch, naming the request and class",
    approvedRows.length === 1 &&
      approvedRows[0].centerId === centerA.id &&
      samePayload(approvedRows[0].payload, { reservationId: approveMe.id, classGroupId: classA.id }),
    JSON.stringify(approvedRows),
  );

  const declineMe = await prisma.reservation.create({
    data: { centerId: centerA.id, classGroupId: classDeclined.id, studentId: student.id },
  });
  const declined = await rejectReservation(prisma, centerA.id, declineMe.id, manager.id);
  check("Declining a request rejects it", declined.ok, JSON.stringify(declined));
  check(
    "…and writes one ENROLLMENT_DECLINED notice for the student",
    (await rowsFor(student.id, "ENROLLMENT_DECLINED")).length === 1,
  );

  // A request at the other branch, declined — the student holds no profile there.
  const declineAtB = await prisma.reservation.create({
    data: { centerId: centerB.id, classGroupId: classB.id, studentId: student.id },
  });
  await rejectReservation(prisma, centerB.id, declineAtB.id, manager.id);

  // ── Bookings (F6) approved / declined ─────────────────────────────────────
  const bookedSession = await makeSession(centerA.id, classA.id, teacher.id, 10, "10:00");
  const bookingYes = await prisma.sessionBooking.create({
    data: { centerId: centerA.id, sessionId: bookedSession.id, studentId: booker.id },
  });
  const bookingOk = await prisma.$transaction((tx) => confirmBooking(tx, centerA.id, bookingYes.id, manager.id));
  check("Approving a booking confirms it", bookingOk.ok, JSON.stringify(bookingOk));
  const bookingRows = await rowsFor(booker.id, "BOOKING_APPROVED");
  check(
    "…and writes one BOOKING_APPROVED notice for the booker, naming the booking and its session",
    bookingRows.length === 1 &&
      samePayload(bookingRows[0].payload, { bookingId: bookingYes.id, sessionId: bookedSession.id }),
    JSON.stringify(bookingRows),
  );
  const otherSession = await makeSession(centerA.id, classA.id, teacher.id, 11, "10:00");
  const bookingNo = await prisma.sessionBooking.create({
    data: { centerId: centerA.id, sessionId: otherSession.id, studentId: booker.id },
  });
  const bookingRejected = await prisma.$transaction((tx) => rejectBooking(tx, centerA.id, bookingNo.id, manager.id));
  check("Declining a booking rejects it", bookingRejected.ok, JSON.stringify(bookingRejected));
  check("…and writes one BOOKING_DECLINED notice for the booker", (await rowsFor(booker.id, "BOOKING_DECLINED")).length === 1);

  // ── D-BUG2-9: a joining option was switched off — closed for now, not declined ──
  const closeMe = await prisma.reservation.create({ data: { centerId: centerA.id, classGroupId: classDeclined.id, studentId: booker.id } });
  const closeBooking = await prisma.sessionBooking.create({ data: { centerId: centerA.id, sessionId: otherSession.id, studentId: student.id } });
  await rejectReservation(prisma, centerA.id, closeMe.id, manager.id, { via: "joiningOption" });
  await prisma.$transaction((tx) => rejectBooking(tx, centerA.id, closeBooking.id, manager.id, { via: "joiningOption" }));
  const closedRows = [...(await rowsFor(booker.id, "ENROLLMENT_DECLINED")), ...(await rowsFor(student.id, "BOOKING_DECLINED"))];
  const declinedRows = [...(await rowsFor(student.id, "ENROLLMENT_DECLINED")), ...(await rowsFor(booker.id, "BOOKING_DECLINED"))];
  check(
    "A request closed by an option writes one notice, ids only, that is told apart from a decline",
    closedRows.length === 2 && closedRows.every((row) => isClosedNotice(row) && isIdsOnlyPayload(row.kind, row.payload)) && declinedRows.length === 3 && !declinedRows.some(isClosedNotice),
    JSON.stringify([closedRows, declinedRows].map((rows) => rows.map((row) => row.dedupeKey))),
  );
  for (const locale of ["en", "ar"]) {
    const texts = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { enrolmentClosed: string; bookingClosed: string } }).Notifications;
    const values = { className: "CLASS", branch: "BRANCH", date: "DATE", time: "TIME" };
    const [enrolment, booking] = [texts.enrolmentClosed, texts.bookingClosed].map((text) => String(new IntlMessageFormat(text, locale).format(values)));
    const [closedWords, refusedWords] = locale === "en" ? [/closed for now/, /declin|refus|reject|\d day/i] : [/مغلقة حاليًا/, /رفض|رُفض|مرفوض|أيام/];
    check(
      `…it says new requests are closed for now, names the class, branch and session, and never says it was refused (${locale})`,
      ["CLASS", "BRANCH"].every((part) => enrolment.includes(part)) && Object.values(values).every((part) => booking.includes(part)) && [enrolment, booking].every((text) => closedWords.test(text) && !refusedWords.test(text)),
      `${enrolment} / ${booking}`,
    );
  }
  check(
    "…and the inbox reads those words by the notice's own key",
    /const closed = isClosedNotice\(row\);/.test(readSource(`${ROOT}/lib/notifications/present.ts`)) && /closed \? t\("enrolmentClosed"/.test(readSource(`${ROOT}/lib/notifications/present.ts`)) && /closed \? t\("bookingClosed"/.test(readSource(`${ROOT}/lib/notifications/present.ts`)),
  );

  // ── Session cancelled: enrolled student + confirmed booker, nobody else ────
  const cancelled = await cancelSession(prisma, centerA.id, bookedSession.id);
  check("Cancelling the session succeeds", cancelled.ok, JSON.stringify(cancelled));
  const cancelRows = await prisma.notification.findMany({
    where: { kind: "SESSION_CANCELLED", payload: { equals: { sessionId: bookedSession.id } } },
  });
  check(
    "…and notifies exactly the ACTIVE enrolled student and the confirmed booker",
    cancelRows.length === 2 && new Set(cancelRows.map((row) => row.userId)).size === 2 &&
      cancelRows.every((row) => [student.id, booker.id].includes(row.userId)),
    JSON.stringify(cancelRows.map((row) => row.userId)),
  );
  check("…and nobody unrelated is notified", (await rowsFor(outsider.id)).length === 0);

  // ── Session rescheduled: old and new ──────────────────────────────────────
  const moveMe = await makeSession(centerA.id, classA.id, teacher.id, 12, "12:00");
  await prisma.sessionBooking.create({
    data: { centerId: centerA.id, sessionId: moveMe.id, studentId: booker.id, status: "CONFIRMED", resolvedAt: new Date() },
  });
  const target = day(31);
  const moved = await rescheduleSession(
    prisma,
    centerA.id,
    moveMe.id,
    { date: target.date, startTime: "15:00", endTime: "16:00" },
    "WARN",
    "en",
    { confirmConflicts: false },
  );
  check("Rescheduling the session succeeds", moved.ok, JSON.stringify(moved));
  const movedRows = await prisma.notification.findMany({
    where: { kind: "SESSION_RESCHEDULED", payload: { path: ["sessionId"], equals: moveMe.id } },
  });
  check(
    "…and notifies the enrolled student and the confirmed booker, with the old and the new session",
    moved.ok &&
      movedRows.length === 2 &&
      movedRows.every(
        (row) =>
          [student.id, booker.id].includes(row.userId) &&
          samePayload(row.payload, { sessionId: moveMe.id, newSessionId: moved.session.id }),
      ),
    JSON.stringify(movedRows),
  );
  if (moved.ok) {
    const subjects = await loadNotificationSubjects(prisma, movedRows);
    const from = subjects.sessions.get(moveMe.id);
    const to = subjects.sessions.get(moved.session.id);
    check(
      "The text's names load at read time: the old slot and the new slot, from the ids",
      from?.startTime === "12:00" && to?.startTime === "15:00" && to.date.getTime() === target.date.getTime() &&
        subjects.branches.get(centerA.id)?.name === SLUG_A,
      JSON.stringify({ from, to }),
    );
  }

  // ── AA6: the same session at new hours ───────────────────────────────────
  for (const locale of ["en", "ar"]) {
    const text = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { sessionHoursChanged: string } }).Notifications.sessionHoursChanged;
    const shown = String(new IntlMessageFormat(text, locale).format({ className: "CLASS", branch: "BRANCH", date: "DATE", time: "TIME" }));
    check(
      `AA6: a session's new hours are told with its class, branch, date and time as they are now (${locale})`,
      ["CLASS", "BRANCH", "DATE", "TIME"].every((part) => shown.includes(part)),
      shown,
    );
  }
  check(
    "AA6: the notice names the same session twice, and that is what the inbox reads it by",
    isIdsOnlyPayload("SESSION_RESCHEDULED", { sessionId: moveMe.id, newSessionId: moveMe.id }) &&
      /payload\.sessionId === payload\.newSessionId/.test(readSource(`${ROOT}/lib/notifications/present.ts`)),
  );

  // ── Branch pause: its cancellations notify too (through cancelSession) ────
  const pausedSession = await makeSession(centerA.id, classA.id, teacher.id, 20, "09:00");
  const pause = await createBranchPause(prisma, {
    centerId: centerA.id,
    startDate: day(20).key,
    endDate: day(21).key,
    reason: null,
    actorUserId: manager.id,
  });
  check("A branch pause over a session's day is created", pause.ok, JSON.stringify(pause));
  check(
    "…and the session it cancels notifies the enrolled student",
    (await prisma.notification.count({
      where: { userId: student.id, kind: "SESSION_CANCELLED", payload: { equals: { sessionId: pausedSession.id } } },
    })) === 1,
  );

  // ── 2. Same transaction: a rolled-back event leaves no notice ─────────────
  console.log("\n2. Inside the event's transaction");
  const rollbackRequest = await prisma.reservation.create({
    data: { centerId: centerA.id, classGroupId: classRollback.id, studentId: booker.id },
  });
  const before = await prisma.notification.count();
  check(
    "An approval rolled back leaves no notice and the request PENDING",
    (await rolledBack((tx) => confirmReservation(tx, centerA.id, rollbackRequest.id, manager.id))) &&
      (await prisma.notification.count()) === before &&
      (await prisma.reservation.findUniqueOrThrow({ where: { id: rollbackRequest.id } })).status === "PENDING",
  );
  check(
    "A decline rolled back leaves no notice and the request PENDING",
    (await rolledBack((tx) => rejectReservation(tx, centerA.id, rollbackRequest.id, manager.id))) &&
      (await prisma.notification.count()) === before &&
      (await prisma.reservation.findUniqueOrThrow({ where: { id: rollbackRequest.id } })).status === "PENDING",
  );
  const rollbackBookingSession = await makeSession(centerA.id, classA.id, teacher.id, 13, "10:00");
  const rollbackBooking = await prisma.sessionBooking.create({
    data: { centerId: centerA.id, sessionId: rollbackBookingSession.id, studentId: outsider.id },
  });
  check(
    "A booking approval rolled back leaves no notice",
    (await rolledBack((tx) => confirmBooking(tx, centerA.id, rollbackBooking.id, manager.id))) &&
      (await prisma.notification.count()) === before,
  );
  const rollbackSession = await makeSession(centerA.id, classA.id, teacher.id, 14, "10:00");
  check(
    "A cancellation rolled back leaves no notice and the session SCHEDULED",
    (await rolledBack((tx) => cancelSession(tx, centerA.id, rollbackSession.id))) &&
      (await prisma.notification.count()) === before &&
      (await prisma.session.findUniqueOrThrow({ where: { id: rollbackSession.id } })).status === "SCHEDULED",
  );

  // ── 3. Dedupe ─────────────────────────────────────────────────────────────
  console.log("\n3. Dedupe");
  const approvedRequest = await prisma.reservation.findUniqueOrThrow({ where: { id: approveMe.id } });
  await prisma.$transaction((tx) => notifyReservationResolved(tx, approvedRequest, "approved"));
  await prisma.$transaction((tx) => notifySessionCancelled(tx, centerA.id, bookedSession.id));
  check("Producing the same approval twice keeps one row", (await rowsFor(student.id, "ENROLLMENT_APPROVED")).length === 1);
  check(
    "Producing the same cancellation twice keeps one row per recipient",
    (await prisma.notification.count({
      where: { kind: "SESSION_CANCELLED", payload: { equals: { sessionId: bookedSession.id } } },
    })) === 2,
  );
  const again = await prisma.$transaction((tx) => confirmReservation(tx, centerA.id, approveMe.id, manager.id));
  check(
    "Approving an already-approved request is refused and writes nothing",
    !again.ok && (await rowsFor(student.id, "ENROLLMENT_APPROVED")).length === 1,
    JSON.stringify(again),
  );

  // ── 4. Own notices only ───────────────────────────────────────────────────
  console.log("\n4. Own notices only");
  const studentReach = await reach(student.id);
  const outsiderReach = await reach(outsider.id);
  const studentList = await listNotifications(prisma, student.id, studentReach, { skip: 0, take: 50 });
  check(
    "The student's inbox lists only their own notices",
    studentList.rows.length > 0 && studentList.rows.every((row) => row.userId === student.id),
  );
  const outsiderList = await listNotifications(prisma, outsider.id, outsiderReach, { skip: 0, take: 50 });
  check("Another person's inbox lists none of them", outsiderList.total === 0 && (await countUnread(prisma, outsider.id, outsiderReach)) === 0);
  const someoneElses = studentList.rows[0];
  check(
    "Another person opening the student's notice by id gets nothing, and it stays unread",
    (await markNotificationRead(prisma, outsider.id, outsiderReach, someoneElses.id)) === null &&
      (await prisma.notification.findUniqueOrThrow({ where: { id: someoneElses.id } })).readAt === null,
  );
  await markAllNotificationsRead(prisma, outsider.id, outsiderReach);
  check(
    "Another person's \"mark all as read\" leaves the student's notices unread",
    (await countUnread(prisma, student.id, studentReach)) === studentList.total,
  );
  const opened = await markNotificationRead(prisma, student.id, studentReach, someoneElses.id);
  check(
    "The student opening their own notice marks it read, once",
    opened?.readAt instanceof Date && (await countUnread(prisma, student.id, studentReach)) === studentList.total - 1,
  );

  // ── 5. Access re-check ────────────────────────────────────────────────────
  console.log("\n5. Access re-check — hidden, never deleted");
  const stored = await prisma.notification.count({ where: { userId: student.id } });
  const visibleKinds = async () =>
    (await listNotifications(prisma, student.id, await reach(student.id), { skip: 0, take: 50 })).rows.map(
      (row) => `${row.kind}@${row.centerId === centerA.id ? "A" : "B"}`,
    );
  const all = await visibleKinds();
  check(
    "With full access the student sees every notice, the declined request at a branch they never joined included",
    all.length === stored && all.includes("ENROLLMENT_DECLINED@B") && all.includes("SESSION_CANCELLED@A"),
    JSON.stringify(all),
  );

  const profile = await prisma.studentProfile.findFirstOrThrow({ where: { userId: student.id, centerId: centerA.id } });
  await prisma.studentProfile.update({ where: { id: profile.id }, data: { active: false } });
  const noProfile = await visibleKinds();
  check(
    "A deactivated profile hides the branch's session notices; the student's own request answers stay",
    !noProfile.some((entry) => entry.startsWith("SESSION_")) && noProfile.includes("ENROLLMENT_APPROVED@A"),
    JSON.stringify(noProfile),
  );
  await prisma.studentProfile.update({ where: { id: profile.id }, data: { active: true } });

  await prisma.center.update({ where: { id: centerA.id }, data: { lifecycleState: "SUSPENDED" } });
  const suspended = await visibleKinds();
  check(
    "A suspended branch hides every notice about it; another branch's stay",
    suspended.every((entry) => entry.endsWith("@B")) && suspended.length > 0,
    JSON.stringify(suspended),
  );
  await prisma.center.update({ where: { id: centerA.id }, data: { lifecycleState: "ACTIVE" } });

  const deletedAt = new Date();
  await prisma.center.update({
    where: { id: centerA.id },
    data: { deletedAt, deletedBy: manager.id, restorableUntil: new Date(deletedAt.getTime() + 30 * 86_400_000) },
  });
  const deleted = await visibleKinds();
  check("A deleted branch hides every notice about it", deleted.every((entry) => entry.endsWith("@B")), JSON.stringify(deleted));
  check(
    "A hidden notice cannot be opened",
    (await markNotificationRead(prisma, student.id, await reach(student.id), cancelRows[0].id)) === null,
  );
  await prisma.center.update({ where: { id: centerA.id }, data: { deletedAt: null, deletedBy: null, restorableUntil: null } });
  check("Nothing was deleted: every row is still stored", (await prisma.notification.count({ where: { userId: student.id } })) === stored);
  check("Restoring access shows them all again", (await visibleKinds()).length === stored);

  // ── 5b. Delete (AA1, D-AA1): dismissed, never removed ─────────────────────
  console.log("\n5b. Delete = dismiss");
  const full = await reach(student.id);
  const inboxBefore = await listNotifications(prisma, student.id, full, { skip: 0, take: 50 });
  const victim = inboxBefore.rows.find((row) => row.readAt === null) ?? inboxBefore.rows[0];
  check(
    "Another person cannot delete the student's notice",
    !(await dismissNotification(prisma, outsider.id, await reach(outsider.id), victim.id)) &&
      (await prisma.notification.findUniqueOrThrow({ where: { id: victim.id } })).dismissedAt === null,
  );
  const unreadBefore = await countUnread(prisma, student.id, full);
  const deletedOne = await dismissNotification(prisma, student.id, full, victim.id);
  const afterOne = await listNotifications(prisma, student.id, full, { skip: 0, take: 50 });
  check(
    "Delete hides the notice from the inbox and the bell's count; the row stays, dismissed",
    deletedOne &&
      afterOne.total === inboxBefore.total - 1 &&
      !afterOne.rows.some((row) => row.id === victim.id) &&
      (await countUnread(prisma, student.id, full)) === unreadBefore - (victim.readAt === null ? 1 : 0) &&
      (await prisma.notification.findUniqueOrThrow({ where: { id: victim.id } })).dismissedAt instanceof Date,
  );
  check("A deleted notice cannot be opened, nor deleted twice",
    (await markNotificationRead(prisma, student.id, full, victim.id)) === null && !(await dismissNotification(prisma, student.id, full, victim.id)));
  const reinserted = await prisma.$transaction((tx) =>
    notify(tx, [
      {
        userId: student.id,
        kind: victim.kind,
        centerId: victim.centerId,
        payload: victim.payload as Record<string, string>,
        dedupeKey: victim.dedupeKey,
      },
    ]),
  );
  check(
    "A deleted notice blocks a re-insert of the same one (a notice computed on read never comes back)",
    reinserted === 0 && (await listNotifications(prisma, student.id, full, { skip: 0, take: 50 })).total === inboxBefore.total - 1,
  );
  const unreadLeft = afterOne.rows.filter((row) => row.readAt === null).length;
  const readLeft = afterOne.rows.length - unreadLeft;
  check(
    "\"Delete all read\" clears the read ones only",
    (await countRead(prisma, student.id, full)) === readLeft &&
      (await dismissReadNotifications(prisma, student.id, full)) === readLeft &&
      (await listNotifications(prisma, student.id, full, { skip: 0, take: 50 })).total === unreadLeft &&
      (await countRead(prisma, student.id, full)) === 0,
  );
  // AA1: a branch's old "signed up and was linked" notice is hidden on read, never deleted.
  const branchLinked = await prisma.notification.create({
    data: {
      userId: manager.id,
      kind: "ACCOUNT_LINKED_BRANCH",
      centerId: centerA.id,
      payload: { userId: student.id },
      dedupeKey: dedupeKeys.accountLinkedBranch(student.id, new Date(1)),
    },
  });
  const managerReach = await reach(manager.id);
  check(
    "An existing ACCOUNT_LINKED_BRANCH row is not visible to a manager who reaches the branch, and cannot be opened",
    !(await listNotifications(prisma, manager.id, managerReach, { skip: 0, take: 50 })).rows.some((row) => row.id === branchLinked.id) &&
      (await markNotificationRead(prisma, manager.id, managerReach, branchLinked.id)) === null &&
      (await prisma.notification.count({ where: { id: branchLinked.id } })) === 1,
  );

  // ── 6. Ids only ───────────────────────────────────────────────────────────
  console.log("\n6. Payload holds ids only");
  const gateRows = await prisma.notification.findMany({ where: { centerId: { in: [centerA.id, centerB.id] } } });
  check(
    "Every notice's payload is exactly its kind's ids, each a uuid",
    gateRows.length > 0 &&
      gateRows.every(
        (row) =>
          isIdsOnlyPayload(row.kind, row.payload) &&
          Object.values(row.payload as Record<string, string>).every((value) => UUID.test(value)),
      ),
  );
  check(
    "No payload carries a person's name or email",
    gateRows.every((row) => !/kayedu\.test|"N"|student|booker/.test(JSON.stringify(row.payload))),
  );
  let writerRefused = false;
  try {
    await prisma.$transaction((tx) =>
      notify(tx, [
        { userId: student.id, kind: "SESSION_CANCELLED", centerId: centerA.id, payload: { sessionId: "Ahmed Ali" }, dedupeKey: `${STEM}-bad-1` },
      ]),
    );
  } catch (error) {
    writerRefused = error instanceof NotificationPayloadError;
  }
  check("The writer refuses a payload that is not ids", writerRefused);
  let databaseRefused = false;
  try {
    await prisma.notification.create({
      data: { userId: student.id, kind: "SESSION_CANCELLED", centerId: centerA.id, payload: { name: "Ahmed" }, dedupeKey: `${STEM}-bad-2` },
    });
  } catch {
    databaseRefused = true;
  }
  check("The database CHECK refuses a name in a payload", databaseRefused);
  // A hand-written list, not a count: adding a kind must be a deliberate edit there too (Y18: one shared constant).
  check(
    `Every kind declares its ids (the catalogue is exactly the ${EXPECTED_NOTIFICATION_KINDS.length} expected kinds)`,
    [...NOTIFICATION_KIND_LIST].sort().join() === EXPECTED_NOTIFICATION_KINDS.join(),
    NOTIFICATION_KIND_LIST.join(),
  );

  // ── 7. RLS ────────────────────────────────────────────────────────────────
  console.log("\n7. Row-level security");
  const [rls] = await prisma.$queryRaw<{ on: boolean }[]>`
    SELECT c.relrowsecurity AS on FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'Notification'`;
  const [policies] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM pg_policies WHERE schemaname = 'public' AND tablename = 'Notification'`;
  check("RLS is on for Notification", rls?.on === true);
  check("Notification carries zero policies (deny-all to the Data API)", Number(policies?.count ?? -1) === 0);

  await checkAssessmentNotices();
  await checkYearEnd();
  await checkBillingReminders();
  await checkAnnouncements();
  await parentNoticeCases(prisma, check);
  checkAccountLinkNotices();
}

/**
 * Z13 (D-Z13): the link notice — the person's ("Your account is linked to
 * <branch>'s record", the branch as the row's centerId, an empty payload).
 * Its writer is `lib/db/account-link.ts`; `check:security` SEC-01 proves it is
 * written on a link. AA1 (D-AA1, old → new): the branch's own notice
 * (ACCOUNT_LINKED_BRANCH) has no writer any more and is hidden on read; the
 * kind stays for the rows already there. Database-free.
 */
function checkAccountLinkNotices(): void {
  console.log("\nZ13. Account link notices");
  const someone = "11111111-2222-4333-8444-555555555555";
  check(
    "ACCOUNT_LINKED carries no payload ids and is the reader's own (self)",
    NOTIFICATION_KINDS.ACCOUNT_LINKED.audience === "self" &&
      isIdsOnlyPayload("ACCOUNT_LINKED", {}) &&
      !isIdsOnlyPayload("ACCOUNT_LINKED", { name: "Mona" }),
  );
  check(
    "ACCOUNT_LINKED_BRANCH carries the person's id only and is seen while the reader reaches the branch (relation)",
    NOTIFICATION_KINDS.ACCOUNT_LINKED_BRANCH.audience === "relation" &&
      isIdsOnlyPayload("ACCOUNT_LINKED_BRANCH", { userId: someone }) &&
      !isIdsOnlyPayload("ACCOUNT_LINKED_BRANCH", { userId: someone, phone: "+201012345678" }),
  );
  check(
    "Each link is its own notice (a relink after an unlink is new)",
    dedupeKeys.accountLinked(someone, new Date(1)) !== dedupeKeys.accountLinked(someone, new Date(2)) &&
      dedupeKeys.accountLinkedBranch(someone, new Date(1)) !== dedupeKeys.accountLinkedBranch(someone, new Date(2)),
  );
  for (const locale of ["en", "ar"]) {
    const kinds = (JSON.parse(readSource(`${ROOT}/messages/${locale}.json`)) as { Notifications: { kinds: Record<string, string> } }).Notifications.kinds;
    let person = "";
    let branch = "";
    try {
      person = String(new IntlMessageFormat(kinds.ACCOUNT_LINKED, locale).format({ branch: "BRANCH" }));
      branch = String(new IntlMessageFormat(kinds.ACCOUNT_LINKED_BRANCH, locale).format({ name: "NAME", branch: "BRANCH" }));
    } catch (error) {
      person = `ERROR ${String(error)}`;
    }
    check(`${locale} ACCOUNT_LINKED names the branch; ACCOUNT_LINKED_BRANCH names the person and the branch`, person.includes("BRANCH") && branch.includes("NAME") && branch.includes("BRANCH"), `${person} | ${branch}`);
  }
  const writer = readSource(`${ROOT}/lib/db/account-link.ts`);
  check(
    "The link notice is written by the link's own transaction (notify(tx, …)), to the linked person only — no branch notice (AA1)",
    /await notify\(tx, inputs\)/.test(writer) && !/kind: "ACCOUNT_LINKED_BRANCH"/.test(writer) && !/role: "(?:OWNER|MANAGER|RECEPTIONIST)"/.test(writer),
  );
  check(
    "ACCOUNT_LINKED_BRANCH is a hidden kind: visibleWhere leaves it and every dismissed row out",
    HIDDEN_NOTICE_KINDS.join() === "ACCOUNT_LINKED_BRANCH" &&
      (() => {
        const where = visibleWhere("u", { relationCenterIds: ["c"] });
        return where.dismissedAt === null && JSON.stringify(where.kind) === JSON.stringify({ notIn: ["ACCOUNT_LINKED_BRANCH"] });
      })(),
  );
  for (const file of ["lib/db/access-notices.ts", "lib/supabase/proxy.ts", "app/api/access-notices/route.ts"]) {
    check(`${file} never toasts a notice the person deleted`, /kind: "ACCESS_CHANGED"[^}]*dismissedAt: null|dismissedAt: null[^}]*kind: "ACCESS_CHANGED"/.test(readSource(`${ROOT}/${file}`).replace(/\{ gt: [^}]*\}/g, "GT")));
  }
  const toast = readSource(`${ROOT}/components/ui/toast.tsx`);
  check(
    "Toasts close by themselves: success and info after 6s, an error after 10s",
    /TOAST_TIMEOUT[^=]*= \{ success: 6000, info: 6000, error: 10_000 \}/.test(toast) && /timeout: TOAST_TIMEOUT\[kind\]/.test(toast),
  );
}

main()
  .catch((error) => {
    console.error(error);
    failures += 1;
  })
  .finally(async () => {
    await cleanup().catch((error) => console.error("cleanup failed", error));
    await prisma.$disconnect();
    console.log(failures === 0 ? "\nAll notification checks passed." : `\n${failures} notification check(s) failed.`);
    process.exitCode = failures === 0 ? 0 : 1;
  });
