import type { Prisma, PrismaClient, YearDecision } from "@prisma/client";

// Relative imports on purpose: `check:account`, `check:notifications` and the
// seed run this module outside Next, so the rules they exercise are the real ones.
import { currentYearKey, yearEndOf } from "../school-year.ts";
import { centreTimeZone, todayInTimezone } from "../scheduling.ts";
import { sessionLabelSelect } from "../session-label.ts";
import { nextGrade } from "./catalog.ts";
import { PERSONAL_ONLY } from "./center-kind.ts";
import { ACCESSIBLE_CENTER, ACCESSIBLE_LIFECYCLE_STATES } from "./platform.ts";
import { scopedWhere } from "./tenant-scope.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";

/**
 * **The year-end prompt and the account-grade rule (Y18, D-Y18).**
 *
 * - `pendingYearPrompt` — whether this student is to be asked, now: their own
 *   education system (`User.educationSystemId`, AA4 — it was the account
 *   grade's) is active and has a year end, the current year key has no decision
 *   of theirs for that system, and their account grade (`User.gradeId`) has an
 *   active next grade in the shared list (`nextGrade`). An account with no
 *   system is never asked. Computed on every read, never stored (rule 12: no cron).
 * - `recordYearDecision` — "Move to <next>" (the account grade changes, on the
 *   same transaction as the decision) or "Stay in <grade>". "Remind me later"
 *   writes nothing and never reaches this module.
 * - `gradeChangeBlockers` — the classes that refuse any change of the account
 *   grade (Study details, onboarding or the dialog's Move): ACTIVE enrolments
 *   in running classes (active, not ended) whose grade is the current account
 *   grade. Ended or deactivated classes don't block.
 *
 * The account grade and the decisions are global (no `centerId`, like
 * `User.gradeId`). The enrolments are read per profile — one `centerId` and
 * that profile's id each (rule 1), unioned in memory. No branch record is ever
 * written here: branches keep their own grade and their own promotion (Y7).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type YearPromptGrade = { id: string; nameAr: string; nameEn: string };

export type YearPrompt = {
  systemId: string;
  yearKey: number;
  fromGrade: YearPromptGrade;
  toGrade: YearPromptGrade;
};

const GRADE_NAME = { id: true, nameAr: true, nameEn: true } as const;

/** The prompt this user is owed at `now`, or null (nothing to ask). */
export async function pendingYearPrompt(db: Db, userId: string, now: Date): Promise<YearPrompt | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      grade: { select: GRADE_NAME },
      educationSystem: { select: { id: true, active: true, yearEndMonth: true, yearEndDay: true } },
    },
  });
  const grade = user?.grade;
  const system = user?.educationSystem;
  if (!grade || !system || !system.active) return null;
  const yearKey = currentYearKey(yearEndOf(system), now);
  if (yearKey === null) return null;
  const decided = await db.studentYearDecision.findUnique({
    where: { userId_systemId_yearKey: { userId, systemId: system.id, yearKey } },
    select: { id: true },
  });
  if (decided) return null;
  const next = await nextGrade(db, grade.id);
  if (!next || !next.active) return null;
  return {
    systemId: system.id,
    yearKey,
    fromGrade: { id: grade.id, nameAr: grade.nameAr, nameEn: grade.nameEn },
    toGrade: { id: next.id, nameAr: next.nameAr, nameEn: next.nameEn },
  };
}

/** This year's decision for the user's own education system, if any — Account → Study details. */
export async function currentYearDecision(
  db: Db,
  userId: string,
  now: Date,
): Promise<{ systemId: string; yearKey: number; decision: YearDecision; at: Date } | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { educationSystem: { select: { id: true, yearEndMonth: true, yearEndDay: true } } },
  });
  const system = user?.educationSystem;
  if (!system) return null;
  const yearKey = currentYearKey(yearEndOf(system), now);
  if (yearKey === null) return null;
  return db.studentYearDecision.findUnique({
    where: { userId_systemId_yearKey: { userId, systemId: system.id, yearKey } },
    select: { systemId: true, yearKey: true, decision: true, at: true },
  });
}

// ── The account-grade change rule ───────────────────────────────────────────

/** One running class that blocks an account-grade change — ids and the label source; the page names it. */
export type GradeChangeBlocker = {
  centerId: string;
  centerName: string;
  centerNameEn: string | null;
  privateClass: boolean;
  classGroupId: string;
  classGroup: Prisma.ClassGroupGetPayload<{
    select: ReturnType<typeof sessionLabelSelect>["classGroup"]["select"];
  }>;
};

/**
 * The classes that refuse changing the account grade away from `gradeId`:
 * every ACTIVE enrolment of this user's own active profiles — at accessible
 * branches and live PERSONAL workspaces — in a class that is active, has not
 * ended before its centre's today, and whose grade is `gradeId`. The profile
 * list is the user's own (identity-scoped, as Account reads it); each
 * enrolment read is one `centerId` + one profile (rule 1).
 */
export async function gradeChangeBlockers(
  db: Db,
  userId: string,
  gradeId: string | null,
  now: Date,
): Promise<GradeChangeBlocker[]> {
  if (!gradeId) return [];
  const profiles = await db.studentProfile.findMany({
    where: {
      userId,
      active: true,
      center: {
        OR: [
          ACCESSIBLE_CENTER,
          { ...PERSONAL_ONLY, deletedAt: null, lifecycleState: { in: [...ACCESSIBLE_LIFECYCLE_STATES] } },
        ],
      },
    },
    select: {
      id: true,
      centerId: true,
      center: { select: { name: true, nameEn: true, kind: true, settings: { select: { timezone: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  const perProfile = await Promise.all(
    profiles.map(async (profile) => {
      const label = sessionLabelSelect(profile.centerId);
      const today = todayInTimezone(centreTimeZone(profile.center.settings), now);
      const rows = await db.enrollment.findMany({
        where: scopedWhere(profile.centerId, {
          studentProfileId: profile.id,
          status: "ACTIVE" as const,
          classGroup: { active: true, gradeId, endDate: { gte: today } },
        }),
        select: { classGroup: { select: { id: true, ...label.classGroup.select } } },
        orderBy: { enrolledAt: "asc" },
      });
      return rows.map(
        (row): GradeChangeBlocker => ({
          centerId: profile.centerId,
          centerName: profile.center.name,
          centerNameEn: profile.center.nameEn,
          privateClass: profile.center.kind === "PERSONAL",
          classGroupId: row.classGroup.id,
          classGroup: {
            subject: row.classGroup.subject,
            grade: row.classGroup.grade,
            educationSystem: row.classGroup.educationSystem,
          },
        }),
      );
    }),
  );
  return perProfile.flat();
}

// ── Writers ─────────────────────────────────────────────────────────────────

export type YearDecisionResult =
  | { ok: true; decision: YearDecision; gradeId: string }
  | { ok: false; error: "notPending" }
  | { ok: false; error: "classesRunning"; blockers: GradeChangeBlocker[] };

/**
 * The dialog's (and Study details') Move or Stay, for the prompt the user is
 * owed **now** — the posted system and year must match it, else `notPending`
 * (decided already, a grade changed since, a year rolled over). Move refuses
 * while classes of the current grade are running (`classesRunning`, with the
 * list) and then moves the account grade only if it is still the prompt's
 * grade, so two tabs never move a student twice. One transaction.
 */
export async function recordYearDecision(
  db: PrismaClient,
  userId: string,
  input: { systemId: string; yearKey: number; decision: "MOVE" | "STAY" },
  now: Date = new Date(),
): Promise<YearDecisionResult> {
  return db.$transaction(async (tx): Promise<YearDecisionResult> => {
    const prompt = await pendingYearPrompt(tx, userId, now);
    if (!prompt || prompt.systemId !== input.systemId || prompt.yearKey !== input.yearKey) {
      return { ok: false, error: "notPending" };
    }
    let gradeId = prompt.fromGrade.id;
    if (input.decision === "MOVE") {
      const blockers = await gradeChangeBlockers(tx, userId, prompt.fromGrade.id, now);
      if (blockers.length > 0) return { ok: false, error: "classesRunning", blockers };
      const moved = await tx.user.updateMany({
        where: { id: userId, gradeId: prompt.fromGrade.id },
        data: { gradeId: prompt.toGrade.id },
      });
      if (moved.count !== 1) return { ok: false, error: "notPending" };
      gradeId = prompt.toGrade.id;
    }
    const decision: YearDecision = input.decision === "MOVE" ? "MOVED" : "STAYED";
    const written = await tx.studentYearDecision.createMany({
      data: [{ userId, systemId: prompt.systemId, yearKey: prompt.yearKey, decision, at: now }],
      skipDuplicates: true,
    });
    // A concurrent decision got there first: undo this one's grade change with the transaction.
    if (written.count !== 1) throw new YearDecisionRace();
    return { ok: true, decision, gradeId };
  }, WRITE_TRANSACTION_OPTIONS).catch((error: unknown) => {
    if (error instanceof YearDecisionRace) return { ok: false, error: "notPending" } as const;
    throw error;
  });
}

class YearDecisionRace extends Error {
  constructor() {
    super("A year decision for this user, system and year was written concurrently.");
    this.name = "YearDecisionRace";
  }
}

/**
 * When the student sets their account grade or education system themselves
 * (Study details or onboarding), that answers the current year's prompt for the
 * system they are now in — recorded as CHANGED unless a decision is already
 * there. A new sign-up is therefore not asked about a year end that came before
 * their first grade. Run **after** the account is written, in the caller's
 * transaction; no grade, no system, or a system with no year end records nothing.
 */
export async function recordSelfGradeChange(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<boolean> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { gradeId: true, educationSystem: { select: { id: true, yearEndMonth: true, yearEndDay: true } } },
  });
  const system = user?.educationSystem;
  if (!user?.gradeId || !system) return false;
  const yearKey = currentYearKey(yearEndOf(system), now);
  if (yearKey === null) return false;
  const written = await tx.studentYearDecision.createMany({
    data: [{ userId, systemId: system.id, yearKey, decision: "CHANGED" as const, at: now }],
    skipDuplicates: true,
  });
  return written.count === 1;
}
