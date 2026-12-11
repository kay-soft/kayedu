import { getLocale, getTranslations } from "next-intl/server";
import { StickyNote } from "lucide-react";

import { AdminNoteForm } from "@/components/admin/admin-note-form";
import { EmptyState } from "@/components/shared/empty-state";
import { SectionHeader } from "@/components/shared/section-header";
import { Card, CardContent } from "@/components/ui/card";
import type { AdminNoteRow } from "@/lib/db/admin-notes";
import { formatDateTime } from "@/lib/format";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";

/**
 * **Internal notes** (Y22, D-Y22) on an organization's or a person's admin
 * page: the add form, then every note newest first with its author and time.
 * Rendered only on `/admin/*` pages, from `listAdminNotes` (platform admin
 * re-checked) — never on a branch or portal screen.
 */
export async function AdminNotesSection({
  subject,
  subjectId,
  rows,
}: {
  subject: "organization" | "user";
  subjectId: string;
  rows: readonly AdminNoteRow[];
}) {
  const [t, locale] = await Promise.all([getTranslations("AdminNotes"), getLocale()]);
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t("title")} description={t(`description.${subject}`)} />
      <Card>
        <CardContent className="flex flex-col gap-4">
          <AdminNoteForm subject={subject} subjectId={subjectId} />
          {rows.length === 0 ? (
            <EmptyState compact icon={<StickyNote />} tone="info" title={t("empty")} />
          ) : (
            <ul className="flex flex-col divide-y divide-border border-t border-border">
              {rows.map((note) => (
                <li key={note.id} className="flex flex-col gap-1 py-3">
                  <p dir="auto" className="text-sm whitespace-pre-line break-words text-text-primary">
                    {note.body}
                  </p>
                  <p className="text-xs text-text-muted">
                    {t("byline", { author: displayName(note.author, locale), when: formatDateTime(note.createdAt, locale, DEFAULT_TIMEZONE) })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
