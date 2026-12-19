import { MessageSquareText } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { StudentNoteForm } from "@/components/shared/student-note-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import type { StudentNoteState } from "@/lib/validation/session-notes";

/**
 * AA12 (T36, D-AA12-1): the "Note for students" card on a session page — the
 * form while the session has not started (`lock` null, from `studentNoteLock`),
 * the note as read-only text after. Shown to whoever may write it on that page;
 * the action decides again on the server.
 */
export async function StudentNoteCard({
  note,
  lock,
  startsAt,
  timeZone,
  action,
  hidden,
  canWrite = true,
}: {
  note: string | null;
  lock: "started" | "notEditable" | null;
  /** The session's start, for "You can edit it until …". */
  startsAt: Date;
  timeZone: string;
  action: (state: StudentNoteState, formData: FormData) => Promise<StudentNoteState>;
  hidden: Record<string, string>;
  /** False: read-only for this viewer even before the start. */
  canWrite?: boolean;
}) {
  const t = await getTranslations("StudentNote");
  const locale = await getLocale();
  const editable = canWrite && lock === null;

  return (
    <Card data-student-note-card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>
          {editable
            ? t("hintOpen", { time: formatDateTime(startsAt, locale, timeZone) })
            : lock === "started"
              ? t("hintStarted")
              : lock === "notEditable"
                ? t("hintClosed")
                : t("hintReadOnly")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {editable ? (
          <StudentNoteForm action={action} hidden={hidden} note={note ?? ""} />
        ) : note ? (
          <p dir="auto" className="flex items-start gap-2 whitespace-pre-line break-words text-sm text-text-primary">
            <MessageSquareText className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
            <span>{note}</span>
          </p>
        ) : (
          <p className="text-sm text-text-muted">{t("none")}</p>
        )}
      </CardContent>
    </Card>
  );
}
