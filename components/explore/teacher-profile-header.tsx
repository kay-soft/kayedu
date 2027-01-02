import type { ReactNode } from "react";
import { BookOpen } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { ResultsRegion } from "@/components/shared/results-region";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ROUTES } from "@/lib/routes";

/**
 * A teacher profile's "About" card (Y16, D-Y16; docs/04 §11.47), shared by
 * Explore and Discover — the page header carries the photo, the account's own
 * name and the rating average (no count). Here: the bio, and what they teach —
 * the subjects and grades of their open classes, in each branch's own names,
 * once each. Never a phone, an email or a student. Nothing to show → nothing.
 */
export async function TeacherProfileAbout({
  bio,
  subjects,
  grades,
}: {
  bio: string | null;
  subjects: string[];
  grades: string[];
}) {
  if (!bio && subjects.length === 0 && grades.length === 0) return null;
  const t = await getTranslations("TeacherPublicProfile");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("about")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {bio ? (
          <p dir="auto" className="whitespace-pre-line break-words text-sm text-text-secondary">
            {bio}
          </p>
        ) : null}
        <Chips label={t("teaches")} items={subjects} />
        <Chips label={t("grades")} items={grades} />
      </CardContent>
    </Card>
  );
}

/** BUG4 (note 23): the teacher is there and nothing of theirs is open now. */
export async function TeacherProfileEmpty() {
  const t = await getTranslations("TeacherPublicProfile");
  return <EmptyState icon={<BookOpen />} title={t("empty")} description={t("emptyHint")} />;
}

/** UP2 — one of a teacher's two lists; nothing to show → nothing. */
export function TeacherProfileList({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-lg font-semibold text-text-primary">
        {title}
      </h2>
      <ResultsRegion>{children}</ResultsRegion>
    </section>
  );
}

/** BUG4 (note 23): only its own teacher sees the page now, and why. */
export async function TeacherProfilePreviewNote({ why }: { why: "hidden" | "notListed" }) {
  const t = await getTranslations("TeacherPublicProfile.preview");
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <FormMessage tone="warning" className="min-w-0 flex-1">
        {t(why)}
      </FormMessage>
      <LinkButton href={ROUTES.teacherProfile} variant="outline" className="w-full sm:w-auto">
        {t("edit")}
      </LinkButton>
    </div>
  );
}

function Chips({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-text-muted">{label}</span>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li key={item} className="rounded-full border border-border px-2.5 py-0.5 text-xs text-text-secondary">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Distinct, non-empty labels in first-seen order (two branches may name a subject alike). */
export function distinctLabels(labels: (string | null | undefined)[]): string[] {
  return [...new Set(labels.filter((label): label is string => Boolean(label && label.trim())))];
}
