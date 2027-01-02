import { useTranslations } from "next-intl";

import { hasHistory, type StudentHistory, type StudentLeavingPlan, type TeacherHistory } from "@/lib/validation/student-leaving";

/**
 * UP2 (D-UP2-2, D-UP2-3, docs/04 §14.6): what a Deactivate or a Delete will do,
 * in words, before it is pressed. The numbers and names come from the server
 * (`leavingPlan`, `teacherHistory`); these only say them, on the row's window,
 * on the person's page and for many at once.
 */

function NamedList({ names }: { names: readonly string[] }) {
  return (
    <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto overscroll-contain ps-5 text-text-primary">
      {names.map((name, index) => (
        <li key={index} className="list-disc break-words">
          {name}
        </li>
      ))}
    </ul>
  );
}

/** "Sara will be taken out of 3 classes and 2 upcoming sessions", with their names. */
export function StudentLeavingLines({ name, plan }: { name: string; plan: StudentLeavingPlan }) {
  const t = useTranslations("Leaving");
  const leaves = plan.classes.length + plan.sessions.length > 0;
  return (
    <div className="flex flex-col gap-2 text-sm text-text-secondary">
      <p className="font-medium text-text-primary">
        {leaves ? t("leaves", { name, classes: plan.classes.length, sessions: plan.sessions.length }) : t("leavesNothing", { name })}
      </p>
      {plan.classes.length > 0 ? <NamedList names={plan.classes} /> : null}
      {plan.sessions.length > 0 ? <NamedList names={plan.sessions} /> : null}
      {plan.requests > 0 ? <p>{t("requests", { count: plan.requests })}</p> : null}
      <p>{t("kept")}</p>
      {leaves ? <p>{t("notBack")}</p> : null}
    </div>
  );
}

/** "12 attendance records, 9 payments and homework or exams". */
export function useStudentHistoryText(): (history: StudentHistory) => string {
  const t = useTranslations("Leaving.history");
  return (history) => {
    const parts = (["attendance", "payments", "workbooks", "bookings"] as const).flatMap((kind) => (history[kind] > 0 ? [t(kind, { count: history[kind] })] : []));
    if (history.work) parts.push(t("work"));
    if (history.other || parts.length === 0) parts.push(t("other"));
    return joined(parts, t("and"), t("comma"));
  };
}

export function useTeacherHistoryText(): (held: TeacherHistory) => string {
  const t = useTranslations("Leaving.history");
  return (held) => {
    const parts = (["classes", "sessions", "settlements", "workbooks"] as const).flatMap((kind) =>
      held[kind] > 0 ? [t(kind === "workbooks" ? "teacherWorkbooks" : kind, { count: held[kind] })] : [],
    );
    if (held.work) parts.push(t("teacherWork"));
    return joined(parts, t("and"), t("comma"));
  };
}

function joined(parts: string[], and: string, comma: string): string {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(comma)}${and}${parts.at(-1)}`;
}

/** The person's page: what its one destructive button will do, said before it. */
export function StudentDeleteWords({ name, plan }: { name: string; plan: StudentLeavingPlan }) {
  const t = useTranslations("Leaving");
  const historyText = useStudentHistoryText();
  if (!hasHistory(plan.history)) return <p>{t("deletedForGood", { name })}</p>;
  const history = historyText(plan.history);
  if (!plan.active) return <p>{t("alreadyOff", { name, history })}</p>;
  return (
    <div className="flex flex-col gap-3">
      <p>{t("onlyDeactivated", { name, history })}</p>
      <StudentLeavingLines name={name} plan={plan} />
    </div>
  );
}

export function TeacherDeleteWords({ name, held, active }: { name: string; held: TeacherHistory | null; active: boolean }) {
  const t = useTranslations("Leaving");
  const historyText = useTeacherHistoryText();
  if (!held) return <p>{t("deletedForGood", { name })}</p>;
  const history = historyText(held);
  return <p>{active ? t("teacherOnlyDeactivated", { name, history }) : t("alreadyOff", { name, history })}</p>;
}
