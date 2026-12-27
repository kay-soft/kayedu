import type { ScopedDb } from "@/lib/db/scoped";

/**
 * A grade, an education system or a subject a form supplied, re-resolved inside this
 * branch: it must be one the branch offers. One the platform has deactivated
 * cannot be newly assigned (R8) — only kept, when it is the student's current
 * one. The Students form, the class page and the session page's new-student
 * form (BUG3) share the rule.
 */
type Choice = { ok: true; id: string | null } | { ok: false };

export async function resolveGrade(db: ScopedDb, gradeId: string | null, currentGradeId: string | null = null): Promise<Choice> {
  if (gradeId === null) return { ok: true, id: null };
  const grade = await db.grades.findById(gradeId);
  if (!grade) return { ok: false };
  if (!grade.catalogActive && gradeId !== currentGradeId) return { ok: false };
  return { ok: true, id: gradeId };
}

/** The same rule for a teacher's default subject (BUG3, note 16). */
export async function resolveSubject(db: ScopedDb, subjectId: string | null, currentId: string | null = null): Promise<Choice> {
  if (subjectId === null) return { ok: true, id: null };
  const subject = await db.subjects.findById(subjectId);
  if (!subject || (!subject.catalogActive && subjectId !== currentId)) return { ok: false };
  return { ok: true, id: subjectId };
}

/** The same rule for the student's education system (AA4). */
export async function resolveSystem(db: ScopedDb, educationSystemId: string | null, currentId: string | null = null): Promise<Choice> {
  if (educationSystemId === null) return { ok: true, id: null };
  const system = await db.educationSystems.findById(educationSystemId);
  if (!system || (!system.catalogActive && educationSystemId !== currentId)) return { ok: false };
  return { ok: true, id: educationSystemId };
}
