import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";
import { createTranslator } from "use-intl/core";

import { isPremium, isYearlyPremium, premiumEndDay, premiumUntilForDay } from "../../lib/auth/premium.ts";
import { addMonthsToDay, billingToday, shiftDay } from "../../lib/billing.ts";
import {
  CONTACT_PAYMENTS,
  CONTACT_REACH,
  MAILTO_MAX,
  contactErrors,
  contactMessage,
  copiedMessage,
  emailAppLink,
  gmailLink,
  type ContactDetails,
  type ContactWords,
} from "../../lib/contact.ts";
import { readAssessmentResults } from "../../lib/db/assessment-results.ts";
import { gradeAttempt } from "../../lib/db/assessment-grading.ts";
import { readStudentAssessment, saveAnswer, startAttempt, submitAttempt, type AssessmentStudent } from "../../lib/db/assessment-attempts.ts";
import {
  createAssessment,
  deleteAssessment,
  extendAssessment,
  findTeacherAssessment,
  publishAssessment,
  saveAssessmentDraft,
  unpublishAssessment,
  type AssessmentTeacher,
} from "../../lib/db/assessments.ts";
import { forbiddenAuditKey } from "../../lib/db/audit-row.ts";
import { recordPremiumPayment } from "../../lib/db/billing.ts";
import { extendPremium, grantPremium, revokePremium } from "../../lib/db/premium.ts";
import type { AssessmentDraft } from "../../lib/assessments.ts";
import { CONTACT_EMAIL, LEGAL } from "../../lib/legal.ts";
import { FREE_MONTHS, PLAN_PACKAGES, PREMIUM_WORKSPACES, premiumMonthlyValue, premiumPackagePrice } from "../../lib/plans.ts";
import { ROUTES } from "../../lib/routes.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG6 — plans, contact, premium exams, workspace limits.** Which gate runs
 * what: `check:admin` `premiumPlanCases` (notes 39, 41); `check:assessments`
 * `premiumExamCases` (note 40, through the pages' own Server Actions);
 * `check:permissions` `premiumExamSourceCases`; `check:public`
 * `plansAndContactCases` and `check:account` `contactLinkCases` (note 39). The
 * 26th and the 101st workspace are in `check:workspaces` §9.
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = join(import.meta.dirname, "..", "..");
const DAY = 86_400_000;
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path));

// ── Yearly premium, and the packages a payment may be (check:admin) ──────────

const MIGRATION = "prisma/migrations/20270103090000_bug6_premium_plan/migration.sql";

/** `run` starts every account's email, so the gate's own cleanup finds them. */
export async function premiumPlanCases(prisma: PrismaClient, check: Check, input: { adminId: string; run: string; now: Date }): Promise<void> {
  console.log("\nBUG6 — a yearly plan, and the packages a premium payment may be (notes 39, 41)");
  const { adminId, run, now } = input;
  const today = billingToday(now);
  const ids: string[] = [];
  const account = async (tag: string) => {
    const user = await prisma.user.create({ data: { firstName: "Plan", lastName: tag, email: `${run}-bug6-${tag}@kayedu.test`, locale: "en" } });
    ids.push(user.id);
    return user.id;
  };
  const premiumOf = (id: string) => prisma.user.findUniqueOrThrow({ where: { id }, select: { premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true } });
  const pay = (userId: string, months: number, amount = premiumPackagePrice(months) ?? 100) =>
    recordPremiumPayment(prisma, { actorUserId: adminId, userId, payment: { months, amount, method: "CASH", reference: null, paidAt: today }, now });
  const audits = (id: string, action: string) => prisma.auditLog.findMany({ where: { entityId: id, action }, orderBy: { createdAt: "asc" } });

  try {
    // Pure: which premium is yearly now.
    const at = (ms: number) => new Date(now.getTime() + ms);
    const yearlyWith = (premiumUntil: Date | null, premiumYearlyUntil: Date | null, premiumFrom: Date | null = null) => isYearlyPremium({ premiumFrom, premiumUntil, premiumYearlyUntil }, now);
    check("BUG6: yearly = premium now and its yearly part not ended; at its end, with no premium, or before the start it is not",
      yearlyWith(at(DAY), at(1)) && !yearlyWith(at(DAY), now) && !yearlyWith(at(DAY), null) && !yearlyWith(now, at(DAY)) && !yearlyWith(null, at(DAY)) && !yearlyWith(at(9 * DAY), at(9 * DAY), at(DAY)));
    check("BUG6: the dashboard counts a yearly account at a twelfth of its package (EGP 125), any other at EGP 180", premiumMonthlyValue(true) === 12_500 && premiumMonthlyValue(false) === 18_000);

    // Only the packages' months.
    const odd = await account("months");
    const refused = [];
    for (const months of [0, 2, 3, 5, 7, 11, 13, 24]) refused.push(await pay(odd, months, 18_000));
    check("BUG6: a premium payment is 1, 6 or 12 months; any other number is refused and nothing is written",
      refused.every((result) => !result.ok && result.error === "invalidMonths") && (await prisma.platformPayment.count({ where: { teacherUserId: odd } })) === 0 && (await premiumOf(odd)).premiumUntil === null,
      JSON.stringify(refused.map((result) => (result.ok ? "ok" : result.error))));

    // The filled price can still be changed.
    const monthly = await account("monthly");
    const agreed = await pay(monthly, 6, 70_000);
    const paid = agreed.ok ? await prisma.platformPayment.findUniqueOrThrow({ where: { id: agreed.id } }) : null;
    check("BUG6: the amount is what was really paid, not the package's price", paid?.amount === 70_000 && paid.periodTo.toISOString().slice(0, 10) === shiftDay(addMonthsToDay(today, 6), -1));
    check("BUG6: a 6-month payment is premium and not yearly", isPremium(await premiumOf(monthly), now) && (await premiumOf(monthly)).premiumYearlyUntil === null);

    // 12 months = yearly, and a month added later takes nothing away.
    const yearly = await account("yearly");
    const twelve = await pay(yearly, 12);
    const afterTwelve = await premiumOf(yearly);
    check("BUG6: a 12-month payment is a yearly plan to the premium's own end",
      twelve.ok && isYearlyPremium(afterTwelve, now) && afterTwelve.premiumYearlyUntil?.getTime() === afterTwelve.premiumUntil?.getTime() &&
        premiumEndDay(afterTwelve.premiumUntil!) === shiftDay(addMonthsToDay(today, 12), -1));
    const plusOne = await pay(yearly, 1);
    const afterPlus = await premiumOf(yearly);
    check("BUG6: one more month moves the premium's end and leaves the yearly part as it was",
      plusOne.ok && afterPlus.premiumUntil!.getTime() > afterTwelve.premiumUntil!.getTime() && afterPlus.premiumYearlyUntil?.getTime() === afterTwelve.premiumYearlyUntil?.getTime());
    check("BUG6: …so after the paid year it is premium and no longer yearly", isPremium(afterPlus, afterTwelve.premiumUntil!) && !isYearlyPremium(afterPlus, afterTwelve.premiumUntil!));

    // The admin's own mark.
    const marked = await account("marked");
    const endDay = shiftDay(today, 40);
    const granted = await grantPremium(prisma, { actorUserId: adminId, userId: marked, endDay, yearly: true, now });
    check("BUG6: an admin can mark a grant yearly", granted.ok && isYearlyPremium(await premiumOf(marked), now));
    const grantRow = (await audits(marked, "platform.premium.grant"))[0];
    const until = premiumUntilForDay(endDay).toISOString();
    check("BUG6: the audit row says so, ids and times only",
      (grantRow?.after as Record<string, unknown>)?.premiumYearlyUntil === until && forbiddenAuditKey(grantRow?.after) === null);
    const sentences = code("lib/audit-sentence.ts");
    check("BUG6: the Audit trail says the yearly end, on a grant and on an extension",
      /function premiumStart\([\s\S]*?line\(w, "premiumYearlyUntil"/.test(sentences) && ["grant", "extend"].every((kind) => new RegExp(`"platform\\.premium\\.${kind}": \\{[^}]*lines: premiumStart`).test(sentences)));
    const revoked = await revokePremium(prisma, { actorUserId: adminId, userId: marked, now });
    check("BUG6: a revoke ends the yearly plan with the premium", revoked.ok && sameJson(await premiumOf(marked), { premiumFrom: null, premiumUntil: null, premiumYearlyUntil: null }));
    const again = await grantPremium(prisma, { actorUserId: adminId, userId: marked, endDay, now });
    check("BUG6: a grant that is not marked is not yearly", again.ok && !isYearlyPremium(await premiumOf(marked), now));
    const sameDay = await extendPremium(prisma, { actorUserId: adminId, userId: marked, endDay, now });
    check("BUG6: the same end day changes nothing (notLater)…", !sameDay.ok && sameDay.error === "notLater");
    const markLater = await extendPremium(prisma, { actorUserId: adminId, userId: marked, endDay, yearly: true, now });
    check("BUG6: …unless it marks the running premium yearly", markLater.ok && isYearlyPremium(await premiumOf(marked), now) && (await premiumOf(marked)).premiumUntil?.toISOString() === until);
    const markTwice = await extendPremium(prisma, { actorUserId: adminId, userId: marked, endDay, yearly: true, now });
    check("BUG6: marking it twice changes nothing", !markTwice.ok && markTwice.error === "notLater" && (await audits(marked, "platform.premium.extend")).length === 1);
    const byTeacher = await grantPremium(prisma, { actorUserId: yearly, userId: odd, endDay, yearly: true, now });
    check("BUG6: only a platform admin can", !byTeacher.ok && byTeacher.error === "forbidden" && (await premiumOf(odd)).premiumYearlyUntil === null);

    // The migration's backfill, on rows shaped like the ones it met.
    const old = { twelve: await account("old-twelve"), six: await account("old-six"), voided: await account("old-voided"), lapsed: await account("old-lapsed"), added: await account("old-added") };
    const row = async (teacherUserId: string, months: number, from: string, extra: { voided?: boolean } = {}) =>
      prisma.platformPayment.create({
        data: {
          teacherUserId, amount: 100, method: "CASH", recordedById: adminId,
          paidAt: new Date(`${from}T00:00:00.000Z`), periodFrom: new Date(`${from}T00:00:00.000Z`), periodTo: new Date(`${shiftDay(addMonthsToDay(from, months), -1)}T00:00:00.000Z`),
          ...(extra.voided ? { voidedAt: now, voidedById: adminId, voidReason: "test" } : {}),
        },
      });
    const from = shiftDay(today, -60);
    const ends = shiftDay(addMonthsToDay(from, 12), -1);
    const premiumTo = (id: string, day: string) => prisma.user.update({ where: { id }, data: { premiumUntil: premiumUntilForDay(day), premiumYearlyUntil: null } });
    await row(old.twelve, 12, from); await premiumTo(old.twelve, ends);
    await row(old.six, 6, from); await premiumTo(old.six, shiftDay(addMonthsToDay(from, 6), -1));
    await row(old.voided, 12, from, { voided: true }); await premiumTo(old.voided, ends);
    const past = shiftDay(today, -500);
    await row(old.lapsed, 12, past); await premiumTo(old.lapsed, shiftDay(addMonthsToDay(past, 12), -1));
    await row(old.added, 12, from); await premiumTo(old.added, shiftDay(ends, 30));
    const backfill = readFileSync(join(ROOT, MIGRATION), "utf8").match(/^UPDATE "User"[\s\S]*?;/m)?.[0] ?? "";
    check("BUG6: the migration only adds: one column, one UPDATE of that column", /ADD COLUMN "premiumYearlyUntil"/.test(read(MIGRATION)) && !/\b(DROP|DELETE|TRUNCATE|NOT NULL)\b/.test(read(MIGRATION).replace(/^--.*$/gm, "").replace(/IS NOT NULL/g, "")) && backfill !== "");
    // Only this run's accounts: the statement is the migration's, narrowed to them.
    await prisma.$executeRawUnsafe(backfill.replace(/;$/, ` AND u."id" = ANY($1::text[]);`), Object.values(old));
    const after = async (id: string) => (await premiumOf(id)).premiumYearlyUntil?.toISOString() ?? null;
    check("BUG6: an existing premium from a 12-month payment becomes yearly, to that payment's last day",
      (await after(old.twelve)) === premiumUntilForDay(ends).toISOString() && (await after(old.added)) === premiumUntilForDay(ends).toISOString(),
      `${await after(old.twelve)} ${await after(old.added)} ${premiumUntilForDay(ends).toISOString()}`);
    check("BUG6: a 6-month one, a voided payment and an ended premium do not", (await after(old.six)) === null && (await after(old.voided)) === null && (await after(old.lapsed)) === null);

    // Statics: nothing prices premium but lib/plans.ts.
    const billing = code("app/[locale]/(admin)/admin/billing/actions.ts") + code("lib/db/billing.ts");
    check("BUG6: the database's premium price is read and written by nothing (only an old audit row still names it)",
      !/premiumMonthlyPrice/.test(billing) && sources("app").concat(sources("lib"), sources("components")).filter((file) => /premiumMonthlyPrice/.test(code(file))).join() === "lib/audit-sentence.ts");
    const dialogs = code("app/[locale]/(admin)/admin/billing/billing-dialogs.tsx");
    check("BUG6: Record premium payment offers the packages with their price filled in", /plansFor\("premium"\)|PREMIUM_PACKAGE_MONTHS/.test(dialogs) && /premiumPackagePrice\(/.test(dialogs));
  } finally {
    const payments = await prisma.platformPayment.findMany({ where: { teacherUserId: { in: ids } }, select: { id: true } });
    const { deleteAuditRows, deletePlatformPayments } = await import("./audit-maintenance.ts");
    await deleteAuditRows(prisma, { entityId: { in: [...ids, ...payments.map((payment) => payment.id)] } });
    await deletePlatformPayments(prisma, { teacherUserId: { in: ids } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}

// ── Exams and homework need premium (check:assessments) ──────────────────────

type ActionAnswer = { status?: string; error?: string };
type Action = (state: object, data: FormData) => Promise<ActionAnswer>;
type TeacherActions = { saveAssessmentAction: Action; deleteAssessmentAction: Action };
type PublishActions = { unpublishAssessmentAction: Action; extendAssessmentAction: Action };
type AssistantActions = Record<
  "assistantSaveAssessmentAction" | "assistantDeleteAssessmentAction" | "assistantUnpublishAssessmentAction" | "assistantExtendAssessmentAction" | "assistantGradeAttemptAction",
  Action
>;

export type PremiumExamWorld = {
  teacher: AssessmentTeacher;
  classId: string;
  /** A homework hangs on a session of the class. */
  sessionId: string;
  /** Two students of the class. */
  students: [AssessmentStudent, AssessmentStudent];
  /** An assistant of this teacher with every assessment permission here. */
  assistantUserId: string;
  exam: (extra?: Partial<AssessmentDraft>) => AssessmentDraft;
  homework: (deadline: Date) => AssessmentDraft;
  /** Two choices and an essay, the first option right. */
  questions: () => AssessmentDraft["questions"];
};

export async function premiumExamCases(prisma: PrismaClient, check: Check, w: PremiumExamWorld): Promise<void> {
  console.log("\nBUG6 — an exam or homework needs the teacher's premium, at a branch too (note 40)");
  const { teacher, classId, sessionId } = w;
  const centerId = teacher.centerId;
  const me = { userId: teacher.userId };
  const assistant = { userId: w.assistantUserId };
  const now = new Date();
  const HOUR = 3_600_000;
  const setPremium = (until: Date | null) => prisma.user.update({ where: { id: teacher.userId }, data: { premiumUntil: until } });
  const open = { windowStart: new Date(now.getTime() - 3 * HOUR), windowEnd: new Date(now.getTime() + 3 * HOUR), durationMinutes: 60 };
  const must = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
    if (!result.ok) throw new Error(`bug6 fixture: ${JSON.stringify(result)}`);
    return result as Extract<T, { ok: true }>;
  };
  const make = async (publish: boolean, extra: Partial<AssessmentDraft> = {}) => {
    const { id } = must(await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: classId, draft: w.exam({ ...open, ...extra }) }));
    if (publish) must(await publishAssessment(prisma, me, teacher, id, now));
    return id;
  };

  await setPremium(new Date(now.getTime() + 30 * DAY));
  const draftId = await make(false);
  const untouchedId = await make(true);
  const examId = await make(true, { questions: w.questions(), showScore: true });
  const [handedIn, working] = w.students;
  const done = must(await startAttempt(prisma, handedIn, examId, new Date(now.getTime() - 20 * 60_000)));
  must(await submitAttempt(prisma, handedIn, done.attemptId, new Date(now.getTime() - 10 * 60_000)));
  const running = must(await startAttempt(prisma, working, examId, new Date(now.getTime() - 5 * 60_000)));

  const everything = async () =>
    JSON.stringify({
      rows: await prisma.assessment.findMany({ where: { centerId, classGroupId: classId }, orderBy: { id: "asc" }, include: { questions: { include: { options: true }, orderBy: { position: "asc" } } } }),
      audits: await prisma.auditLog.count({ where: { centerId, entityType: "Assessment" } }),
    });
  const before = await everything();

  const payload = JSON.stringify({
    title: "By direct call", instructions: "", windowStart: { date: "2030-01-10", time: "10:00" }, windowEnd: { date: "2030-01-10", time: "12:00" }, deadline: { date: "", time: "" },
    durationMinutes: "30", oneSitting: false, shuffle: true, showScore: false, showCorrectAnswers: false, scoreMode: "PERCENT", essayWordLimit: "200",
    questions: [{ kind: "MULTIPLE_CHOICE", text: "Q", points: 1, options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: false }] }],
  });
  const homeworkPayload = JSON.stringify({ ...JSON.parse(payload), windowStart: { date: "", time: "" }, windowEnd: { date: "", time: "" }, deadline: { date: "2030-01-10", time: "12:00" }, durationMinutes: "" });
  const fields = (extra: Record<string, string>) => form({ locale: "en", centerId, teacherId: teacher.userId, ...extra });
  const saves = {
    "create an exam": fields({ type: "EXAM", classGroupId: classId, payload, intent: "draft" }),
    "create and publish an exam": fields({ type: "EXAM", classGroupId: classId, payload, intent: "publish" }),
    "create a homework": fields({ type: "HOMEWORK", sessionId, payload: homeworkPayload, intent: "draft" }),
    "save a draft": fields({ type: "EXAM", assessmentId: draftId, payload, intent: "draft" }),
    "publish a draft": fields({ type: "EXAM", assessmentId: draftId, payload, intent: "publish" }),
  };
  const later = { assessmentId: examId, date: "2030-01-10", time: "12:00" };
  const answerOf = async (action: Action, data: FormData): Promise<string> => {
    try {
      const answer = await action({}, data);
      return answer.error ?? `ok:${answer.status}`;
    } catch (error) {
      return `ok:${(error as Error).message}`; // It redirected: the write went through.
    }
  };

  const own = await realActions<TeacherActions>("app/[locale]/(teacher)/teacher/assessments/actions.ts");
  const publish = await realActions<PublishActions>("app/[locale]/(teacher)/teacher/assessments/publish-actions.ts");
  const theirs = await realActions<AssistantActions>("app/[locale]/(assistant)/assistant/[teacherId]/assessments/actions.ts");
  try {
    for (const [label, until] of [["premium that has ended", new Date(now.getTime() - 60_000)], ["no premium at all", null]] as const) {
      await setPremium(until);

      // The data layer: the six writers, by the teacher.
      const direct = {
        createExam: await createAssessment(prisma, me, teacher, { type: "EXAM", classGroupId: classId, draft: w.exam(open) }),
        createHomework: await createAssessment(prisma, me, teacher, { type: "HOMEWORK", sessionId, draft: w.homework(new Date(now.getTime() + 2 * DAY)) }),
        save: await saveAssessmentDraft(prisma, me, teacher, draftId, w.exam(open)),
        publish: await publishAssessment(prisma, me, teacher, draftId, now),
        unpublish: await unpublishAssessment(prisma, me, teacher, untouchedId),
        extend: await extendAssessment(prisma, me, teacher, examId, new Date(now.getTime() + 9 * HOUR), now),
        delete: await deleteAssessment(prisma, me, teacher, draftId),
      };
      const errors = Object.fromEntries(Object.entries(direct).map(([name, result]) => [name, result.ok ? "ok" : result.error]));
      check(`BUG6: with ${label}, create, save, publish, unpublish, extend and delete are all refused (premiumRequired)`, Object.values(errors).every((error) => error === "premiumRequired"), JSON.stringify(errors));

      // The same through the assistant: the writers, then the assistant's own actions.
      const through = [
        await createAssessment(prisma, assistant, teacher, { type: "EXAM", classGroupId: classId, draft: w.exam(open) }),
        await saveAssessmentDraft(prisma, assistant, teacher, draftId, w.exam(open)),
        await publishAssessment(prisma, assistant, teacher, draftId, now),
        await unpublishAssessment(prisma, assistant, teacher, untouchedId),
        await extendAssessment(prisma, assistant, teacher, examId, new Date(now.getTime() + 9 * HOUR), now),
        await deleteAssessment(prisma, assistant, teacher, draftId),
      ];
      check(`BUG6: …and by the teacher's assistant`, through.every((result) => !result.ok && (result.error === "forbidden" || result.error === "premiumRequired")), JSON.stringify(through.map((result) => (result.ok ? "ok" : result.error))));

      signIn(teacher.userId, centerId);
      const posted: Record<string, string> = {};
      for (const [name, data] of Object.entries(saves)) posted[name] = await answerOf(own.saveAssessmentAction, data);
      posted.delete = await answerOf(own.deleteAssessmentAction, fields({ assessmentId: draftId }));
      posted.unpublish = await answerOf(publish.unpublishAssessmentAction, fields({ assessmentId: untouchedId }));
      posted.extend = await answerOf(publish.extendAssessmentAction, fields(later));
      check(`BUG6: with ${label}, the page's own actions refuse a direct call (premiumRequired)`, Object.values(posted).every((error) => error === "premiumRequired"), JSON.stringify(posted));

      signIn(w.assistantUserId, centerId);
      const postedByAssistant: Record<string, string> = {};
      for (const [name, data] of Object.entries(saves)) postedByAssistant[name] = await answerOf(theirs.assistantSaveAssessmentAction, data);
      postedByAssistant.delete = await answerOf(theirs.assistantDeleteAssessmentAction, fields({ assessmentId: draftId }));
      postedByAssistant.unpublish = await answerOf(theirs.assistantUnpublishAssessmentAction, fields({ assessmentId: untouchedId }));
      postedByAssistant.extend = await answerOf(theirs.assistantExtendAssessmentAction, fields(later));
      check(`BUG6: …and the assistant's own actions too`, Object.values(postedByAssistant).every((error) => error === "forbidden"), JSON.stringify(postedByAssistant));
      check(`BUG6: with ${label}, nothing was written: every draft, published row and question is as it was, and no audit row`, (await everything()) === before);
    }

    // Nothing already made is lost.
    const draft = await findTeacherAssessment(prisma, teacher, draftId);
    check("BUG6: a draft stays and can still be read", draft?.status === "DRAFT" && draft.questions.length === 1);
    const view = await readStudentAssessment(prisma, working, examId, new Date());
    const choice = view?.taking?.questions.find((question) => question.kind === "MULTIPLE_CHOICE");
    const essay = view?.taking?.questions.find((question) => question.kind === "ESSAY");
    check("BUG6: a student in the middle of an attempt keeps it open, with its time", view?.taking !== null && view?.taking !== undefined && choice !== undefined && essay !== undefined);
    const pick = choice ? await saveAnswer(prisma, working, running.attemptId, { questionId: choice.id, optionId: choice.options[0].id }, new Date()) : null;
    const text = essay ? await saveAnswer(prisma, working, running.attemptId, { questionId: essay.id, text: "still writing" }, new Date()) : null;
    const submitted = await submitAttempt(prisma, working, running.attemptId, new Date());
    const row = await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: running.attemptId } });
    check("BUG6: …their answers save and they hand it in themselves", pick?.ok === true && text?.ok === true && submitted.ok && submitted.finalisedBy === "STUDENT" && row.submittedAt !== null && row.gradingStatus === "PENDING");
    // Published before premium ended, not started yet: it runs to its end.
    const [lateStarter] = w.students;
    const started = await startAttempt(prisma, lateStarter, untouchedId, new Date());
    check("BUG6: a published exam can still be started and finished", started.ok && (await submitAttempt(prisma, lateStarter, started.attemptId, new Date())).ok);

    const results = await readAssessmentResults(prisma, me, teacher, examId, new Date());
    check("BUG6: the teacher still reads the results", results.ok);
    const essayId = (await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId: examId, kind: "ESSAY" } })).id;
    const mark = { assessmentId: examId, attemptId: done.attemptId, marks: [{ questionId: essayId, points: 3, feedback: null }], finish: true };
    const byAssistant = await gradeAttempt(prisma, assistant, teacher, mark, new Date());
    check("BUG6: the assistant's access has ended with the premium, marking too", !byAssistant.ok && byAssistant.error === "forbidden");
    const graded = await gradeAttempt(prisma, me, teacher, mark, new Date());
    check("BUG6: …and the teacher finishes the marking", graded.ok && graded.status === "graded" && (await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: done.attemptId } })).gradingStatus === "GRADED");

    // Premium again: the draft opens, for the teacher and the assistant.
    await setPremium(new Date(now.getTime() + 30 * DAY));
    const back = await saveAssessmentDraft(prisma, me, teacher, draftId, w.exam(open));
    signIn(w.assistantUserId, centerId);
    const assistantBack = await answerOf(theirs.assistantSaveAssessmentAction, saves["save a draft"]);
    signIn(teacher.userId, centerId);
    const ownBack = await answerOf(own.saveAssessmentAction, saves["publish a draft"]);
    check("BUG6: with premium again the same draft saves and publishes, by the same calls", back.ok && assistantBack === "ok:saved" && ownBack === "ok:published", JSON.stringify({ assistantBack, ownBack }));
  } finally {
    await setPremium(new Date(now.getTime() + 30 * DAY));
    await closeRealActions();
  }
}

/** Every write goes through the one gate that asks, and the pages explain it (check:permissions, check:assistants). */
export function premiumExamSourceCases(check: Check): void {
  console.log("\nBUG6 — premium is asked in one place, and every page explains it (note 40)");
  const writers = code("lib/db/assessments.ts");
  const bodies = ["createAssessment", "saveAssessmentDraft", "publishAssessment", "unpublishAssessment", "extendAssessment", "deleteAssessment"].map((name) => {
    const start = writers.indexOf(`export async function ${name}(`);
    const next = writers.indexOf("\nexport ", start + 1);
    return start < 0 ? "" : writers.slice(start, next < 0 ? undefined : next);
  });
  check("BUG6: each of the six writers opens with writeGate", bodies.every((body) => /await writeGate\(tx, /.test(body)), String(bodies.map((body) => /writeGate\(/.test(body))));
  check("BUG6: writeGate asks the owning teacher's premium, in the write's own transaction", /async function writeGate\([\s\S]*?const premium = await requirePremium\(tx, teacher\.userId, now\);\s*return premium\.ok \? null : \{ ok: false, error: premium\.error \};\s*\n\}/.test(writers));
  const elsewhere = sources("app").concat(sources("lib")).filter((file) => file !== "lib/db/assessments.ts" && /\bassessment\.(create|update|updateMany|delete|deleteMany|upsert)\(/.test(code(file)));
  check("BUG6: no other file writes an exam or homework", elsewhere.length === 0, elsewhere.join(", "));
  check("BUG6: no student read or write asks about premium", !/premium/i.test(code("lib/db/assessment-attempts.ts")));

  const folder = "app/[locale]/(teacher)/teacher/assessments";
  const pages = [`${folder}/page.tsx`, `${folder}/new/page.tsx`, `${folder}/[id]/page.tsx`, `${folder}/linked-assessments.tsx`];
  check("BUG6: the list, the builder, an exam's page and a class's exams explain it", pages.every((file) => /<AssessmentPremiumNotice\b/.test(code(file))), pages.filter((file) => !/<AssessmentPremiumNotice\b/.test(code(file))).join(", "));
  check("BUG6: …with a link to the plans and to KayEdu", /<ContactKayEduLink\b[\s\S]{0,120}\bplans\b/.test(code("components/teacher/assessments/assessment-premium-notice.tsx")));
}

// ── Plans and contact (check:public) ─────────────────────────────────────────

const CONTACT_FILES = ["app/[locale]/(landing)/contact/page.tsx", "components/landing/contact-form.tsx", "lib/contact.ts"];

export function plansAndContactCases(check: Check): void {
  console.log("\nBUG6 — the packages, and a contact form that sends nothing to KayEdu's server (note 39)");
  check(
    "BUG6: the packages are the founder's five, in piastres",
    sameJson(PLAN_PACKAGES.map((plan) => [plan.audience, plan.months, plan.price]), [
      ["center", 1, 100_000], ["center", 6, 500_000], ["premium", 1, 18_000], ["premium", 6, 80_000], ["premium", 12, 150_000],
    ]),
  );
  check("BUG6: a center's first month is free, a teacher's is not", FREE_MONTHS.center === 1 && FREE_MONTHS.premium === 0);
  check("BUG6: premium allows 25 workspaces, a yearly plan 100", PREMIUM_WORKSPACES.standard === 25 && PREMIUM_WORKSPACES.yearly === 100);

  // A price typed twice is a price that will disagree.
  const all = [...sources("app"), ...sources("components"), ...sources("lib")].filter((file) => file !== "lib/plans.ts");
  const typed = all.filter((file) => /\b(100_000|500_000|18_000|80_000|150_000)\b/.test(code(file)) && /(plan|premium|price|package)/i.test(file));
  check("BUG6: no other file writes a package's price", typed.length === 0, typed.join(", "));
  for (const locale of ["en", "ar"] as const) {
    const texts = JSON.stringify(JSON.parse(read(`messages/${locale}.json`)));
    const hits = texts.match(/(?:EGP|ج\.م|جنيه)[\s\u00a0]*(?:1,000|5,000|180|800|1,500)\b|\b(?:1,000|5,000|180|800|1,500)[\s\u00a0]*(?:EGP|ج\.م|جنيه)/g) ?? [];
    check(`BUG6: no ${locale} text has a package's price typed in it`, hits.length === 0, hits.join(", "));
  }

  // The form: no way for it to reach the server.
  const [page, formFile, rules] = CONTACT_FILES.map(code);
  check("BUG6: the contact page is prerendered and reads no data, session, cookie or header",
    /export const dynamic = "error"/.test(page) && CONTACT_FILES.every((file) => !/@\/lib\/(db|auth|supabase|notifications)\/|next\/headers|@prisma\/client/.test(code(file))));
  check("BUG6: the form has no <form>, no action, no request and no beacon",
    ![formFile, page, rules].some((source) => /<form\b|<Form\b|\baction=|formAction|"use server"|\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|useActionState|useGuardedActionState|\brouter\.|useRouter|<iframe|<img\b/.test(source)));
  const actionFiles = sources("app").filter((file) => /^\s*["']use server["']/.test(read(file)) && /contact(Form|Message|KayEdu)|\/contact\//i.test(file + code(file)));
  check("BUG6: no Server Action takes a contact message", actionFiles.length === 0, actionFiles.join(", "));
  check("BUG6: a message is kept nowhere: no model for it", !/model\s+(Contact|Lead|Inquiry|SalesRequest)/i.test(read("prisma/schema.prisma")));

  const details: ContactDetails = {
    plan: "center-6", name: "  Mona\nFathy ", phone: "010 1234 5678", centerName: "Nour & Sons = 100%", payment: "instaPay", startDay: "2027-02-01", reach: "whatsapp", email: "mona@example.com", note: "Two branches.\nCall after 5?",
  };
  for (const locale of ["en", "ar"] as const) {
    const translate = createTranslator({ locale, messages: JSON.parse(read(`messages/${locale}.json`)), namespace: "Contact.message", onError: (error) => { throw error; } }) as unknown as ContactWords;
    const words: ContactWords = (key, values) => translate(key, values);
    const message = contactMessage(details, words, locale);
    const everything = `${message.subject}\n${message.body}`;
    check(`BUG6 (${locale}): the message carries the package, its price and every detail, and no unfilled word`,
      ["Mona Fathy", "Nour & Sons = 100%", "mona@example.com", "Two branches.\nCall after 5?", words("payments.instaPay"), words("reaches.whatsapp")].every((part) => message.body.includes(part)) &&
        /5[,٬]000|٥[,٬]٠٠٠/.test(everything) && message.subject.includes("Mona Fathy") && !message.subject.includes("\n") && !/[{}]/.test(everything),
      everything);
    const app = emailAppLink(CONTACT_EMAIL, message, words("pasteHere"));
    const appUrl = new URL(app.href);
    check(`BUG6 (${locale}): the email app's link opens to KayEdu's address with the subject${app.paste ? " and says to paste the copied message" : " and the whole message"}`,
      appUrl.protocol === "mailto:" && appUrl.pathname === CONTACT_EMAIL && appUrl.searchParams.get("subject") === message.subject &&
        appUrl.searchParams.get("body")?.replaceAll("\r\n", "\n") === (app.paste ? words("pasteHere") : message.body) && !app.href.includes("+") && app.href.length <= MAILTO_MAX);
    const gmail = new URL(gmailLink(CONTACT_EMAIL, message));
    check(`BUG6 (${locale}): the Gmail link is Gmail's own compose page with the same message`,
      gmail.origin === "https://mail.google.com" && gmail.searchParams.get("to") === CONTACT_EMAIL && gmail.searchParams.get("su") === message.subject && gmail.searchParams.get("body") === message.body);
    const copied = copiedMessage(CONTACT_EMAIL, message, words);
    check(`BUG6 (${locale}): the copied message has the address, the subject and the text`, [CONTACT_EMAIL, message.subject, message.body].every((part) => copied.includes(part)));
    const long = emailAppLink(CONTACT_EMAIL, contactMessage({ ...details, note: "م".repeat(500) }, words, locale), words("pasteHere"));
    check(`BUG6 (${locale}): a message too long for an email app's link asks to paste the copied one`, long.paste && long.href.length <= MAILTO_MAX);
    check(`BUG6 (${locale}): every way to pay and to be reached has its words`, [...CONTACT_PAYMENTS.map((key) => `payments.${key}`), ...CONTACT_REACH.map((key) => `reaches.${key}`)].every((key) => words(key).length > 1));
    const question = contactMessage({ ...details, plan: null }, words, locale);
    check(`BUG6 (${locale}): with no package it is a question, with no price, payment or center`, !/EGP|ج\.م/.test(question.body) && !question.body.includes("Nour") && question.subject !== message.subject);
  }
  check("BUG6: name and phone are needed; the center's name for a center's package only; the email when they want an email",
    sameJson(contactErrors({ ...details, name: " ", phone: "", centerName: "" }), { name: "nameRequired", phone: "phoneRequired", centerName: "centerRequired" }) &&
      sameJson(contactErrors({ ...details, plan: "premium-1", centerName: "" }), {}) &&
      sameJson(contactErrors({ ...details, phone: "123" }), { phone: "phoneInvalid" }) &&
      sameJson(contactErrors({ ...details, reach: "email", email: "" }), { email: "emailRequired" }) &&
      sameJson(contactErrors({ ...details, email: "x@y" }), { email: "emailInvalid" }));

  // The address, the links, the page.
  check("BUG6: the contact address is one constant, and the legal pages show the same one", LEGAL.company.contactEmail === CONTACT_EMAIL && CONTACT_EMAIL === "kayyalisoft@gmail.com" && all.filter((file) => code(file).includes(CONTACT_EMAIL)).join() === "lib/legal.ts");
  check("BUG6: the page shows the address as text", /CONTACT_EMAIL|contactEmail/.test(page));
  const footer = code("components/explore/public-footer.tsx");
  check("BUG6: the footer of every public page links Contact us, Terms and Privacy", ["ROUTES.contact", "ROUTES.terms", "ROUTES.privacy"].every((route) => footer.includes(route)) && /<PublicFooter\b/.test(code("components/explore/public-shell.tsx")));
  check("BUG6: What is KayEdu has the Plans section, from lib/plans.ts", /<PlanCards\b/.test(code("components/landing/landing-sections.tsx")) && ROUTES.plans.startsWith(`${ROUTES.kayedu}#`) && /plansFor\(/.test(code("components/landing/plans-section.tsx")));
  check("BUG6: each package's button opens the form with it chosen", /ROUTES\.contactAbout\(/.test(code("components/landing/plans-section.tsx")) && ROUTES.contactAbout("center-6") === "/contact?plan=center-6");
  check("BUG6: the page keeps the site's strict security policy", /"\/contact"/.test(code("lib/csp.ts")) && !/mail\.google/.test(code("lib/csp.ts")));
}

/** Every "contact KayEdu" about premium has the button that opens the form (check:account). */
export function contactLinkCases(check: Check): void {
  console.log("\nBUG6 — every premium \"contact KayEdu\" opens the contact page with premium chosen (note 39)");
  const teacher = "app/[locale]/(teacher)/teacher";
  const places = ["app/[locale]/account/extension-points.tsx", `${teacher}/assistants/page.tsx`, `${teacher}/workspaces/page.tsx`, `${teacher}/workspaces/[id]/layout.tsx`, `${teacher}/workspaces/[id]/settings/page.tsx`, "components/teacher/assessments/assessment-premium-notice.tsx"];
  const missing = places.filter((file) => !/<ContactKayEduLink\b[^>]*\bplan=\{(DEFAULT|YEARLY)_PREMIUM_PLAN\}/.test(code(file)));
  check("BUG6: Account, Assistants, Workspaces and Exams each have it", missing.length === 0, missing.join(", "));
  check("BUG6: the button is ROUTES.contactAbout, and nothing else in the app builds that address",
    /ROUTES\.contactAbout\(plan\)/.test(code("components/shared/contact-kayedu-link.tsx")) &&
      ![...sources("app"), ...sources("components")].some((file) => /["'`]\/contact\?/.test(code(file))));
  for (const locale of ["en", "ar"] as const) {
    const texts = JSON.parse(read(`messages/${locale}.json`)) as { Landing: { plans: { premium: { included: { assessments: string } } } } };
    check(`BUG6 (${locale}): the Plans section names exams and homework as premium`, /exam|امتحان/i.test(texts.Landing.plans.premium.included.assessments));
  }
}
