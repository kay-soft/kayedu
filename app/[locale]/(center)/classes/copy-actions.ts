"use server";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { mapWithConcurrency } from "@/lib/concurrency";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { describeConflicts } from "@/lib/db/slot-conflicts";
import { copyClassToTerm, previewClassCopy, resolveCopyPeriod } from "@/lib/db/term-classes";
import { formatDayRange } from "@/lib/format";
import { localDisplayName } from "@/lib/person-name";
import { classDisplayName } from "@/lib/session-label";
import {
  classCopyPreviewSchema,
  classCopySchema,
  type ClassCopyPreviewState,
  type ClassCopyState,
  type CopyClassesListState,
} from "@/lib/validation/class-copy";
import { localeSchema } from "@/lib/validation/auth";

/**
 * "Copy to next term" on the Classes page (AA5, T13, D-AA5-3). All three need
 * `class.manage`, like every other class write, and re-scope every id to the
 * active branch. The copy is **one class per call** — one transaction each in
 * `lib/db/term-classes.ts` — so a class that fails never takes the others with
 * it, and a long list never outlives one request.
 */

/** Clashes listed per class in the preview; the rest are counted. */
const SHOWN_CONFLICTS = 6;
const PREVIEW_CONCURRENCY = 4;

async function classScope(): Promise<TenantContext | null> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx) || !ctxCan(ctx, "class.manage")) return null;
  return ctx;
}

/** The branch's classes for the picker, read when the dialog opens. */
export async function listCopyClassesAction(rawLocale: string): Promise<CopyClassesListState> {
  const ctx = await classScope();
  if (!ctx) return { error: "forbidden" };
  const parsed = localeSchema.safeParse(rawLocale);
  const locale = parsed.success ? parsed.data : "en";
  const db = scoped(ctx);
  const [classes, teachers, terms] = await Promise.all([
    db.classGroups.listForTermCopy(),
    db.teachers.list(),
    db.terms.list(),
  ]);
  const teacherName = new Map(teachers.map((row) => [row.userId, localDisplayName(row, row.user, locale)]));
  const termName = new Map(terms.map((term) => [term.id, term.name]));
  return {
    classes: classes.map((row) => ({
      id: row.id,
      label: classDisplayName(locale, row, "—"),
      teacherId: row.teacherId,
      teacherName: teacherName.get(row.teacherId) ?? "—",
      gradeId: row.gradeId,
      educationSystemId: row.educationSystemId,
      termId: row.termId,
      termName: row.termId ? (termName.get(row.termId) ?? null) : null,
      period: formatDayRange(row.startDate, row.endDate, locale),
      students: row._count.enrollments,
      active: row.active,
    })),
  };
}

/** What each chosen class would become. Writes nothing. */
export async function previewClassCopyAction(input: unknown): Promise<ClassCopyPreviewState> {
  const ctx = await classScope();
  if (!ctx) return { error: "forbidden" };
  const parsed = classCopyPreviewSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues.some((issue) => issue.message === "periodRequired") ? "periodRequired" : "failed" };
  const { locale, target, classGroupIds } = parsed.data;
  const centerId = ctx.center.id;

  const resolved = await resolveCopyPeriod(prisma, centerId, target);
  if (!resolved.ok) return { error: resolved.error };
  const rows = await mapWithConcurrency([...new Set(classGroupIds)], PREVIEW_CONCURRENCY, async (classGroupId) => {
    const preview = await previewClassCopy(prisma, centerId, classGroupId, resolved.period, { locale });
    return {
      classGroupId,
      refusal: preview.refusal,
      sessions: preview.sessions,
      students: preview.students,
      seats: preview.seats,
      conflicts: await describeConflicts(prisma, centerId, preview.conflicts.slice(0, SHOWN_CONFLICTS), locale),
      moreConflicts: Math.max(0, preview.conflicts.length - SHOWN_CONFLICTS),
    };
  });
  return { period: formatDayRange(resolved.period.startDate, resolved.period.endDate, locale), rows };
}

/** Copies one class. The dialog calls it once per class, then refreshes the page itself — once, not after each. */
export async function copyClassAction(input: unknown): Promise<ClassCopyState> {
  const ctx = await classScope();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = classCopySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "failed" };
  const { locale, target, classGroupId, moveStudents, confirmConflicts } = parsed.data;

  const result = await copyClassToTerm(
    prisma,
    ctx.center.id,
    { classGroupId, target, moveStudents },
    { confirmConflicts, actorUserId: ctx.user.id, locale },
  );
  if (!result.ok) return { ok: false, error: "conflicts" in result ? "conflicts" : result.error };

  const left =
    result.skipped.length > 0
      ? await scoped(ctx).students.list({ id: { in: result.skipped.map((row) => row.studentProfileId) } })
      : [];
  const nameById = new Map(left.map((row) => [row.id, localDisplayName(row, row.user, locale)]));
  return {
    ok: true,
    classGroupId: result.classGroupId,
    sessions: result.report.created,
    enrolled: result.enrolled,
    skipped: result.skipped.map((row) => ({ name: nameById.get(row.studentProfileId) ?? "—", reason: row.reason })),
  };
}
