/**
 * **The subject a new class or session of a teacher starts with** (AA4, T35;
 * BUG3, note 16): the one this branch keeps on the teacher's record, else the
 * one in the teacher's own account. It only fills an empty field — it never
 * limits what they can teach, and the form offers it only where the branch does.
 */
export function teacherDefaultSubject(teacher: {
  defaultSubjectId: string | null;
  user: { defaultSubjectId: string | null };
}): string | null {
  return teacher.defaultSubjectId ?? teacher.user.defaultSubjectId;
}
