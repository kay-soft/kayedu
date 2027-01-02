/**
 * Bright Path's exams and homework: open, closed and to come, results shown and
 * hidden, essays waiting for a mark, a draft, an exam on an exam session, and
 * what was required to enter (ADD5). Every one is made, published, taken and
 * marked by the app's own writers, at the moment it would have happened.
 */
import type { Prisma } from "@prisma/client";

import { assessmentDefaults, type AssessmentDraft, type AssessmentSettings, type DraftQuestion } from "../../../lib/assessments.ts";
import { resolveAssessmentStudent, saveAnswer, startAttempt, submitAttempt } from "../../../lib/db/assessment-attempts.ts";
import { gradeAttempt } from "../../../lib/db/assessment-grading.ts";
import { createAssessment, publishAssessment, setExamSession, type AssessmentTeacher } from "../../../lib/db/assessments.ts";
import { addDays, dateKey } from "../../../lib/scheduling.ts";
import { hashString, pool } from "../helpers.ts";
import { EXAM_AHEAD } from "./ahead.ts";
import { DAY, HOUR, MINUTE, at, daysAgo, demoId, inPieces, must, pastAudit, type Demo, type DemoCentre } from "./context.ts";
import { classOf, ensureSession } from "./events.ts";
import { DEMO_ACCOUNTS, type DemoTeacherKey } from "./plan.ts";

const pick = (text: string, right: string, ...wrong: string[]): DraftQuestion => ({ kind: "MULTIPLE_CHOICE", text, points: 2, options: [right, ...wrong].map((option, index) => ({ text: option, isCorrect: index === 0 })) });
const essay = (text: string): DraftQuestion => ({ kind: "ESSAY", text, points: 5, options: [] });

export const QUESTIONS = {
  electricity: [
    pick("Three resistors of 6 Ω are connected in parallel. What is their total resistance?", "2 Ω", "18 Ω", "6 Ω", "3 Ω"),
    pick("Which device measures the current in a circuit?", "Ammeter", "Voltmeter", "Ohmmeter", "Barometer"),
    pick("A lamp takes 0.5 A from a 220 V supply. What is its power?", "110 W", "440 W", "220 W", "55 W"),
    pick("What happens to the resistance of a metal wire when it gets hotter?", "It increases", "It decreases", "It stays the same", "It becomes zero"),
    pick("Which material is a good insulator?", "Rubber", "Copper", "Silver", "Aluminium"),
  ],
  motion: [
    pick("A car goes from rest to 20 m/s in 5 s. What is its acceleration?", "4 m/s²", "100 m/s²", "15 m/s²", "0.25 m/s²"),
    pick("Which quantity is a vector?", "Displacement", "Distance", "Speed", "Time"),
    pick("What does the slope of a distance–time graph give?", "Speed", "Acceleration", "Force", "Mass"),
    pick("A body moves with constant velocity. What is the net force on it?", "Zero", "Equal to its weight", "It increases", "It decreases"),
  ],
  waves: [
    pick("Which of these waves needs a material to travel through?", "Sound", "Light", "Radio", "X-rays"),
    pick("A wave has a frequency of 5 Hz and a wavelength of 3 m. What is its speed?", "15 m/s", "1.7 m/s", "8 m/s", "0.6 m/s"),
    pick("What is the number of waves in one second called?", "Frequency", "Amplitude", "Period", "Wavelength"),
    essay("Explain why we see lightning before we hear the thunder."),
  ],
  chemistry: [
    pick("What is the pH of a neutral solution at 25 °C?", "7", "1", "14", "0"),
    pick("Which gas is given off when zinc reacts with dilute hydrochloric acid?", "Hydrogen", "Oxygen", "Chlorine", "Carbon dioxide"),
    pick("What is the chemical symbol of sodium?", "Na", "So", "S", "N"),
    pick("How many moles are in 36 g of water?", "2", "18", "1", "4"),
  ],
  organic: [
    pick("What is the general formula of the alkanes?", "CnH2n+2", "CnH2n", "CnH2n−2", "CnHn"),
    pick("Which test shows an alkene?", "It removes the colour of bromine water", "It turns limewater milky", "It relights a glowing splint", "It turns litmus blue"),
    essay("Describe how you would separate a mixture of oil and water, and why it works."),
  ],
  algebra: [
    pick("Solve 3x − 7 = 11.", "6", "18", "4/3", "−6"),
    pick("What is the slope of the line y = −2x + 5?", "−2", "5", "2", "−5"),
    pick("Factor x² − 9.", "(x − 3)(x + 3)", "(x − 9)(x + 1)", "(x − 3)²", "x(x − 9)"),
  ],
  grammar: [
    pick("Which word is the subject in “The student wrote the lesson”?", "The student", "wrote", "the lesson", "the"),
    pick("Which of these is a verb?", "Read", "Book", "Beautiful", "Quickly"),
    pick("What is the plural of “child”?", "Children", "Childs", "Childes", "Child"),
  ],
} satisfies Record<string, DraftQuestion[]>;

const ESSAYS = [
  "Light travels much faster than sound, so the light reaches us at once and the sound of the thunder comes some seconds after it.",
  "Because the speed of light is about 300,000 km in a second, and sound goes only 340 m in a second in air.",
  "The sound is slower. If we count the seconds we can know how far the storm is.",
  "I think it is because the light starts first and the sound starts later.",
];
const SEPARATE = "I use a separating funnel. The oil does not dissolve in the water and it is less dense, so it stays on top, and I let the water out from the bottom.";

export type Plan = {
  branch: DemoCentre["def"]["key"] | "workspace";
  classKey: string;
  type: "EXAM" | "HOMEWORK";
  title: string;
  questions: DraftQuestion[];
  /** When it was made; it opens a little after. */
  made: Date;
  opens: Date;
  closes: Date;
  settings?: Partial<AssessmentSettings>;
  instructions?: string;
  draft?: true;
  /** How many of the class's accounts took it. */
  taken?: number;
  /** Of them, how many were marked by hand. */
  marked?: number;
  /** student.demo leaves it for the visitor to open. */
  leftForAccount?: true;
};

const centreOf = (demo: Demo, plan: Plan): DemoCentre => (plan.branch === "workspace" ? demo.workspace! : demo[plan.branch]);

const teacherOf = async (demo: Demo, centre: DemoCentre, key: DemoTeacherKey): Promise<AssessmentTeacher> => {
  const userId = centre.teacherIds[key];
  const membership = await demo.prisma.membership.findFirstOrThrow({ where: { centerId: centre.id, userId, role: "TEACHER" }, select: { id: true } });
  return { centerId: centre.id, membershipId: membership.id, userId };
};

function draftOf(plan: Plan): AssessmentDraft {
  return {
    ...assessmentDefaults(plan.type), ...plan.settings, title: plan.title, instructions: plan.instructions ?? null, questions: plan.questions,
    windowStart: plan.type === "EXAM" ? plan.opens : null, windowEnd: plan.type === "EXAM" ? plan.closes : null, deadline: plan.type === "HOMEWORK" ? plan.closes : null,
  };
}

const evening = (demo: Demo, days: number, time = "18:00") => at(daysAgo(demo, days), time);

/** The lesson that asks for its homework at the door: today's, still to come. */
export async function requiredToday(demo: Demo) {
  const centre = demo.maadi;
  const lesson = await demo.prisma.session.findFirstOrThrow({
    where: { centerId: centre.id, date: demo.today, isManual: true, kind: "REGULAR", classGroupId: { not: null }, title: null, teacherId: centre.teacherIds.karim },
    orderBy: { startTime: "desc" },
    select: { id: true, classGroupId: true, startTime: true },
  });
  return { id: lesson.id, startTime: lesson.startTime, classKey: centre.classes.find((row) => row.id === lesson.classGroupId)!.def.key };
}

async function plans(demo: Demo): Promise<Plan[]> {
  const { anchor } = demo;
  const lesson = await requiredToday(demo);
  // It closes after the class's last lesson and before this one, so this one asks for it (ADD5).
  const before = await demo.prisma.session.findFirst({
    where: { centerId: demo.maadi.id, classGroupId: classOf(demo.maadi, lesson.classKey).id, kind: "REGULAR", date: demo.today, startTime: { lt: lesson.startTime }, status: { not: "CANCELLED" }, rescheduledToId: null },
    orderBy: { startTime: "desc" }, select: { startTime: true },
  });
  const requiredCloses = new Date(Math.max(anchor.getTime() - 2 * HOUR, before ? at(demo.today, before.startTime, 1).getTime() : 0));
  const shown = { showScore: true, showCorrectAnswers: true };
  return [
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Electricity: unit exam", questions: QUESTIONS.electricity, made: evening(demo, 38), opens: evening(demo, 36), closes: evening(demo, 34), settings: shown, taken: 16 },
    { branch: "maadi", classKey: "m-phys12", type: "HOMEWORK", title: "Homework 4: resistors", questions: QUESTIONS.electricity.slice(0, 4), made: evening(demo, 19), opens: evening(demo, 19), closes: evening(demo, 15), taken: 13 },
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Motion: monthly exam", questions: QUESTIONS.motion, made: evening(demo, 8), opens: evening(demo, 7), closes: evening(demo, 5), settings: { showScore: false, showCorrectAnswers: false }, taken: 14 },
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Waves: exam with an essay", questions: QUESTIONS.waves, made: evening(demo, 6), opens: evening(demo, 4), closes: evening(demo, 2), settings: shown, taken: 12, marked: 5 },
    { branch: "maadi", classKey: "m-phys12", type: "HOMEWORK", title: "Homework 6: motion graphs", questions: QUESTIONS.motion, made: new Date(anchor.getTime() - 20 * HOUR), opens: anchor, closes: new Date(anchor.getTime() + 2 * DAY), instructions: "Draw the graph on paper first.", taken: 6, leftForAccount: true },
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Quick test: circuits", questions: QUESTIONS.electricity.slice(1), made: new Date(anchor.getTime() - 9 * HOUR), opens: new Date(anchor.getTime() - 8 * HOUR), closes: new Date(anchor.getTime() + DAY), settings: { ...shown, durationMinutes: 20 }, taken: 5, leftForAccount: true },
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Final revision exam", questions: [...QUESTIONS.motion, ...QUESTIONS.electricity], made: new Date(anchor.getTime() - 5 * HOUR), opens: at(addDays(demo.today, 5), "18:00"), closes: at(addDays(demo.today, 6), "22:00") },
    { branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Magnetism (still writing it)", questions: QUESTIONS.waves.slice(0, 2), made: new Date(anchor.getTime() - 4 * HOUR), opens: at(addDays(demo.today, 12), "18:00"), closes: at(addDays(demo.today, 13), "18:00"), draft: true },
    { branch: "maadi", classKey: "m-phys11", type: "HOMEWORK", title: "Homework 3: speed and time", questions: QUESTIONS.motion, made: evening(demo, 26), opens: evening(demo, 26), closes: evening(demo, 22), taken: 12 },
    { branch: "maadi", classKey: "m-phys11", type: "EXAM", title: "Motion: unit exam", questions: QUESTIONS.motion, made: evening(demo, 18), opens: evening(demo, 17), closes: evening(demo, 15), settings: shown, taken: 11 },
    { branch: "maadi", classKey: "m-phys-ig10", type: "HOMEWORK", title: "IG Physics: circuits at home", questions: QUESTIONS.electricity.slice(0, 3), made: evening(demo, 23), opens: evening(demo, 23), closes: evening(demo, 19), taken: 8 },
    { branch: "maadi", classKey: "m-phys-ig10", type: "EXAM", title: "IG Physics: waves and sound", questions: QUESTIONS.waves.slice(0, 3), made: evening(demo, 13), opens: evening(demo, 12), closes: evening(demo, 10), settings: shown, taken: 9 },
    { branch: "maadi", classKey: lesson.classKey, type: "HOMEWORK", title: "Homework 5: before the next lesson", questions: QUESTIONS.electricity.slice(0, 3), made: new Date(anchor.getTime() - 3 * DAY), opens: anchor, closes: requiredCloses, settings: { requiredToEnter: true }, taken: 9 },
    { branch: "maadi", classKey: "m-chem12", type: "HOMEWORK", title: "Acids and bases", questions: QUESTIONS.chemistry, made: evening(demo, 17), opens: evening(demo, 17), closes: evening(demo, 13), taken: 10 },
    { branch: "maadi", classKey: "m-chem12", type: "EXAM", title: "Organic chemistry, part one", questions: QUESTIONS.organic, made: evening(demo, 5), opens: evening(demo, 4), closes: evening(demo, 2, "21:00"), settings: shown, taken: 8, marked: 3 },
    { branch: "maadi", classKey: "m-chem12", type: "HOMEWORK", title: "Moles and masses", questions: QUESTIONS.chemistry.slice(1), made: new Date(anchor.getTime() - 22 * HOUR), opens: anchor, closes: new Date(anchor.getTime() + 3 * DAY), taken: 4, leftForAccount: true },
    { branch: "maadi", classKey: "m-math-us11", type: "HOMEWORK", title: "Lines and equations", questions: QUESTIONS.algebra, made: evening(demo, 32), opens: evening(demo, 32), closes: evening(demo, 28), taken: 4 },
    { branch: "maadi", classKey: "m-arab11", type: "HOMEWORK", title: "Grammar check", questions: QUESTIONS.grammar, made: evening(demo, 12), opens: evening(demo, 12), closes: evening(demo, 8), taken: 7 },
    { branch: "heliopolis", classKey: "h-eng-ig10", type: "EXAM", title: "English: parts of speech", questions: QUESTIONS.grammar, made: evening(demo, 21), opens: evening(demo, 20), closes: evening(demo, 18), settings: shown, taken: 6 },
    { branch: "heliopolis", classKey: "h-phys12", type: "EXAM", title: "Electricity: unit exam", questions: QUESTIONS.electricity, made: evening(demo, 30), opens: evening(demo, 29), closes: evening(demo, 27), settings: shown, taken: 11 },
    { branch: "heliopolis", classKey: "h-phys12", type: "HOMEWORK", title: "Homework 6: motion graphs", questions: QUESTIONS.motion, made: new Date(anchor.getTime() - 21 * HOUR), opens: anchor, closes: new Date(anchor.getTime() + 2 * DAY), taken: 5 },
  ];
}

/** One student's answers, inside the time it was open. Better students get more right. */
async function take(demo: Demo, plan: Plan, assessmentId: string, userId: string, startedAt: Date, habit: string): Promise<void> {
  const { prisma } = demo;
  const centerId = centreOf(demo, plan).id;
  const student = must("a student who can take it", { ok: true, student: await resolveAssessmentStudent(prisma, centerId, userId) }).student;
  if (!student) return;
  const known = await prisma.assessmentAttempt.findUnique({ where: { assessmentId_studentProfileId: { assessmentId, studentProfileId: student.studentProfileId } }, select: { submittedAt: true } });
  if (known?.submittedAt) return;
  const { attemptId } = must(`start ${plan.title}`, await startAttempt(prisma, student, assessmentId, startedAt));
  const questions = await prisma.assessmentQuestion.findMany({ where: { centerId, assessmentId }, orderBy: { position: "asc" }, include: { options: true } });
  const good = habit === "star" ? 95 : habit === "weak" ? 45 : 74;
  for (const [index, question] of questions.entries()) {
    const now = new Date(startedAt.getTime() + (index + 1) * 90_000);
    const luck = hashString(`${plan.title}:${userId}:${index}`);
    const answer =
      question.kind === "ESSAY"
        ? { questionId: question.id, text: plan.classKey.includes("chem") ? SEPARATE : ESSAYS[luck % ESSAYS.length] }
        : { questionId: question.id, optionId: (luck % 100 < good ? question.options.find((option) => option.isCorrect)! : question.options.filter((option) => !option.isCorrect)[luck % 3]).id };
    must("answer", await saveAnswer(prisma, student, attemptId, answer, now));
  }
  must("submit", await submitAttempt(prisma, student, attemptId, new Date(startedAt.getTime() + (questions.length + 1) * 90_000)));
}

/** One of them, from its first line to the last mark. */
export async function one(demo: Demo, plan: Plan): Promise<string> {
  const { prisma } = demo;
  const centre = centreOf(demo, plan);
  const row = classOf(centre, plan.classKey);
  const teacher = await teacherOf(demo, centre, row.def.teacher);
  const actor = { userId: teacher.userId };
  let known = await prisma.assessment.findFirst({ where: { centerId: centre.id, classGroupId: row.id, title: plan.title }, select: { id: true, status: true } });
  if (!known) {
    // A homework belongs to the lesson it was given in: one that is over, so never today's, however late the seed runs.
    const lesson =
      plan.type === "HOMEWORK"
        ? await prisma.session.findFirstOrThrow({ where: { centerId: centre.id, classGroupId: row.id, kind: "REGULAR", teacherId: teacher.userId, status: { not: "CANCELLED" }, date: { lte: plan.made, lt: demo.today } }, orderBy: [{ date: "desc" }, { startTime: "desc" }], select: { id: true } })
        : null;
    const input = lesson ? { type: "HOMEWORK" as const, sessionId: lesson.id, draft: draftOf(plan) } : { type: "EXAM" as const, classGroupId: row.id, draft: draftOf(plan) };
    known = { id: must(plan.title, await createAssessment(prisma, actor, teacher, input, plan.made)).id, status: "DRAFT" };
  }
  const id = known.id;
  if (plan.draft) return id;
  if (known.status === "DRAFT") must(`publish ${plan.title}`, await publishAssessment(prisma, actor, teacher, id, new Date(plan.made.getTime() + 2 * MINUTE)));
  if (!plan.taken || (await prisma.assessmentAttempt.count({ where: { centerId: centre.id, assessmentId: id, submittedAt: { not: null } } })) >= plan.taken) return id;

  const enrolled = await prisma.enrollment.findMany({
    where: { centerId: centre.id, classGroupId: row.id, status: "ACTIVE", activeSince: { lt: plan.made }, studentProfile: { user: { authId: { not: null } } } },
    select: { studentProfile: { select: { id: true, userId: true } } }, orderBy: { id: "asc" },
  });
  const story = new Map(centre.students.map((student) => [student.profileId, student]));
  // The people of the tour first; whoever left the center took none of the last ones.
  const salma = demo.people[DEMO_ACCOUNTS.studentPrivate.key];
  const first = (item: { id: string; userId: string }) => (item.userId === salma ? 0 : ["student", "malak", "ziad", "farida"].indexOf(story.get(item.id)?.key ?? ""));
  const people = enrolled
    .map((item) => item.studentProfile)
    .filter((item) => !(plan.leftForAccount && story.get(item.id)?.key === "student") && !["gone", "slipping"].includes(story.get(item.id)?.habit ?? "steady"))
    .sort((a, b) => (first(a) < 0 ? 9 : first(a)) - (first(b) < 0 ? 9 : first(b)))
    .slice(0, plan.taken);
  const from = Math.max(plan.made.getTime() + 5 * MINUTE, plan.type === "EXAM" ? plan.opens.getTime() + 3 * MINUTE : 0);
  const until = Math.min(plan.closes.getTime(), demo.anchor.getTime()) - 25 * MINUTE;
  await pool(people, 4, (person, index) => take(demo, plan, id, person.userId, new Date(from + ((until - from) * (index + 0.5)) / people.length), story.get(person.id)?.habit ?? "steady"));

  if (plan.marked) {
    const attempts = await prisma.assessmentAttempt.findMany({ where: { centerId: centre.id, assessmentId: id }, orderBy: { startedAt: "asc" }, take: plan.marked, select: { id: true, gradingStatus: true, answers: { where: { question: { kind: "ESSAY" } }, select: { questionId: true } } } });
    const words = ["Clear and complete. Well done.", "Good. Add the numbers next time.", "Right idea; say why the sound is slower."];
    for (const [index, attempt] of attempts.entries()) {
      if (attempt.gradingStatus === "GRADED") continue;
      must(
        "mark",
        await gradeAttempt(prisma, actor, teacher, { assessmentId: id, attemptId: attempt.id, marks: attempt.answers.map(({ questionId }) => ({ questionId, points: 5 - (index % 3), feedback: words[index % 3] })), finish: true }, new Date(Math.min(plan.closes.getTime() + 15 * HOUR + index * 6 * MINUTE, demo.anchor.getTime()))),
      );
    }
  }
  return id;
}

/**
 * The last lesson but one of a class asked for its homework (ADD5): who came and
 * had done it, who was let in anyway, and who was not let in. The lesson is past
 * and written in bulk, so what the door answered is written beside it.
 */
async function requiredBefore(demo: Demo): Promise<void> {
  const { prisma, maadi: centre } = demo;
  const row = classOf(centre, "m-phys11");
  const lesson = await prisma.session.findFirstOrThrow({ where: { centerId: centre.id, classGroupId: row.id, kind: "REGULAR", status: "COMPLETED", date: { lte: daysAgo(demo, 5) } }, orderBy: { date: "desc" }, select: { id: true, date: true, startTime: true } });
  const closes = at(lesson.date, "10:00");
  const id = await one(demo, { branch: "maadi", classKey: "m-phys11", type: "HOMEWORK", title: "Homework 7: do it before you come", questions: QUESTIONS.motion.slice(0, 3), made: new Date(closes.getTime() - 3 * DAY), opens: closes, closes, settings: { requiredToEnter: true }, taken: 8 });
  if ((await prisma.sessionEntryDecision.count({ where: { centerId: centre.id, sessionId: lesson.id } })) > 0) return;
  const done = new Set((await prisma.assessmentAttempt.findMany({ where: { centerId: centre.id, assessmentId: id }, select: { studentProfileId: true } })).map((item) => item.studentProfileId));
  const rolls = await prisma.sessionAttendee.findMany({ where: { centerId: centre.id, sessionId: lesson.id, studentProfileId: { not: null } }, orderBy: { id: "asc" }, select: { id: true, studentProfileId: true, attendanceStatus: true, recordedAt: true } });
  const missing = rolls.filter((item) => !done.has(item.studentProfileId!));
  const refused = missing.filter((item) => item.attendanceStatus === "ABSENT").slice(0, 2);
  const decisions: Prisma.SessionEntryDecisionCreateManyInput[] = [
    ...missing.filter((item) => item.attendanceStatus !== "ABSENT").map((item) => ({ outcome: "ALLOWED" as const, decidedAt: item.recordedAt, cameInAt: item.recordedAt, studentProfileId: item.studentProfileId! })),
    ...refused.map((item, index) => ({ outcome: "REFUSED" as const, decidedAt: at(lesson.date, lesson.startTime, index * 3), cameInAt: null, studentProfileId: item.studentProfileId! })),
  ].map((item) => ({ id: demoId("entry", lesson.id, item.studentProfileId), centerId: centre.id, sessionId: lesson.id, about: "HOMEWORK" as const, decidedBy: centre.receptionistId, ...item }));
  await prisma.$transaction(async (tx) => {
    await inPieces(decisions, (data) => tx.sessionEntryDecision.createMany({ data, skipDuplicates: true }));
    await tx.sessionAttendee.updateMany({ where: { centerId: centre.id, id: { in: refused.map((item) => item.id) } }, data: { notLetIn: "HOMEWORK" } });
    await tx.auditLog.createMany({
      data: decisions.map((item) => pastAudit(item.decidedAt as Date, { centerId: centre.id, actorUserId: centre.receptionistId, action: item.outcome === "ALLOWED" ? "attendance.entry.allowed" : "attendance.entry.refused", entityType: "Session", entityId: lesson.id, after: { studentProfileId: item.studentProfileId, about: "HOMEWORK" } })),
    });
  });
}

/** The exam session of next week has its exam ready: it opens for whoever is checked in (BUG7). */
async function onExamSession(demo: Demo): Promise<void> {
  const { prisma, maadi: centre } = demo;
  const extra = EXAM_AHEAD(demo);
  const sessionId = await ensureSession(demo, centre, extra);
  if ((await prisma.assessment.count({ where: { centerId: centre.id, examSessionId: sessionId } })) > 0) return;
  const teacher = await teacherOf(demo, centre, "karim");
  const actor = { userId: teacher.userId };
  const made = new Date(demo.anchor.getTime() - 7 * HOUR);
  const draft = draftOf({ branch: "maadi", classKey: "m-phys12", type: "EXAM", title: "Mock exam in the hall", questions: [...QUESTIONS.electricity, ...QUESTIONS.motion], made, opens: at(extra.day, "14:10"), closes: at(extra.day, "15:50"), settings: { durationMinutes: 90, showScore: true } });
  const { id } = must("exam in the hall", await createAssessment(prisma, actor, teacher, { type: "EXAM", classGroupId: classOf(centre, "m-phys12").id, draft }, made));
  must("exam on its session", await setExamSession(prisma, actor, teacher, id, sessionId, made));
  must("publish", await publishAssessment(prisma, actor, teacher, id, new Date(made.getTime() + 5 * MINUTE)));
}

export async function seedLearning(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — exams and homework");
  const list = await plans(demo);
  // Two of one class one after the other; classes side by side.
  const byClass = [...new Set(list.map((plan) => plan.classKey))].map((key) => list.filter((plan) => plan.classKey === key));
  await pool(byClass, 3, async (group) => {
    for (const plan of group) await one(demo, plan);
  });
  await requiredBefore(demo);
  await onExamSession(demo);
  const attempts = await demo.prisma.assessmentAttempt.count({ where: { centerId: { in: [demo.maadi.id, demo.heliopolis.id] } } });
  demo.line(`  ${list.length + 2} exams and homework, ${attempts} taken; today's lesson that asks for its homework: ${dateKey(demo.today)} ${(await requiredToday(demo)).startTime}`);
}
