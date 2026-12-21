import { MessageSquareText } from "lucide-react";
import { getTranslations } from "next-intl/server";

/**
 * AA12 (T36, D-AA12-5): a session's note for students on a schedule row — a
 * small dot with "Has a note" (no notice is ever sent), and the note itself
 * behind it, on the row's own detail (a native disclosure: no script, a
 * 44px target). Renders nothing without a note. The note is the teacher's
 * `Session.studentNote` only — never the branch's internal note.
 */
export async function SessionNoteDetail({ note }: { note: string | null | undefined }) {
  if (!note || note.trim() === "") return null;
  const t = await getTranslations("StudentNote");
  return (
    <details className="group mt-1 text-xs" data-session-note>
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-brand md:min-h-0 md:py-1">
        <span className="size-2 shrink-0 rounded-full bg-brand" aria-hidden />
        {t("hasNote")}
      </summary>
      <p dir="auto" className="mt-1 flex items-start gap-2 whitespace-pre-line break-words rounded-lg border border-border bg-surface-subtle p-3 text-sm text-text-primary">
        <MessageSquareText className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
        <span>{note}</span>
      </p>
    </details>
  );
}
