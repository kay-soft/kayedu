import { getTranslations } from "next-intl/server";

import { DetailCard } from "@/components/shared/detail-layout";

/**
 * BUG5 (note 28, D-BUG5-8) — both notes of a session, for the branch's staff to
 * read: the **note for students** (what they and their parents see) and the
 * **note for the branch**, which never leaves it. Only the session's teacher
 * writes them (and their co-teacher assistant, the first one).
 */
export async function SessionNotesCard({ forStudents, forBranch }: { forStudents: string | null; forBranch: string | null }) {
  const t = await getTranslations("Sessions.notes");
  return (
    <DetailCard title={t("title")} description={t("description")}>
      <NoteText label={t("students")} hint={t("studentsHint")} text={forStudents} none={t("none")} />
      <NoteText label={t("branch")} hint={t("branchHint")} text={forBranch} none={t("none")} />
    </DetailCard>
  );
}

function NoteText({ label, hint, text, none }: { label: string; hint: string; text: string | null; none: string }) {
  const note = text?.trim();
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h3 className="text-sm font-medium text-text-primary">{label}</h3>
      <p className="text-xs text-text-muted">{hint}</p>
      {note ? (
        <p dir="auto" className="rounded-lg bg-surface-subtle px-3 py-2 text-sm break-words whitespace-pre-line text-text-primary">
          {note}
        </p>
      ) : (
        <p className="text-sm text-text-muted">{none}</p>
      )}
    </section>
  );
}
