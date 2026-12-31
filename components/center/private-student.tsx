import { ShieldUser } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * ADD6 (D-ADD6-4, docs/04 §31.4): what the branch sees of a teacher's private
 * student. **Whose they are**, beside the name; **who contacts them**, where a
 * phone would be; and **Same name**, on two students who may be one person. The
 * teachers' names come from `lib/db/private-label.ts`; without one (their account is
 * gone) the words stand without a name.
 */

function useTeachers(teachers: readonly string[]) {
  const locale = useLocale();
  return { names: new Intl.ListFormat(locale, { type: "conjunction" }).format(teachers), count: teachers.length };
}

/** "Private student of Ahmed Ali". */
export function PrivateStudentBadge({ teachers, className }: { teachers: readonly string[]; className?: string }) {
  const t = useTranslations("PrivateStudent");
  return (
    <Badge variant="brand" className={cn("max-w-full whitespace-normal", className)} data-private-student>
      <ShieldUser aria-hidden />
      <span className="min-w-0 break-words">{t("of", useTeachers(teachers))}</span>
    </Badge>
  );
}

/** "Ahmed Ali contacts this student." — where the branch would find a phone. */
export function PrivateContactNote({ teachers, className }: { teachers: readonly string[]; className?: string }) {
  const t = useTranslations("PrivateStudent");
  return <span className={cn("break-words", className)}>{t("contact", useTeachers(teachers))}</span>;
}

/**
 * ADD7 (D-ADD7-12): on a list of whom to call or tell, the private students stand apart
 * from the branch's own, under one line for each teacher (or pair): "12 are private
 * students of Ahmed Ali. Only this teacher contacts them."
 */
export function PrivateApartNote({ of, className }: { of: readonly (readonly string[])[]; className?: string }) {
  const t = useTranslations("PrivateStudent");
  const locale = useLocale();
  const groups = new Map<string, { teachers: readonly string[]; count: number }>();
  for (const teachers of of) {
    const key = teachers.join("|");
    groups.set(key, { teachers, count: (groups.get(key)?.count ?? 0) + 1 });
  }
  if (groups.size === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1 rounded-lg bg-surface-subtle p-3 text-sm text-text-secondary", className)} data-private-apart>
      {[...groups].map(([key, group]) => (
        <p key={key} className="flex items-start gap-2">
          <ShieldUser className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {t("apart", {
              count: group.count,
              names: new Intl.ListFormat(locale, { type: "conjunction" }).format(group.teachers),
              teachers: group.teachers.length,
            })}
          </span>
        </p>
      ))}
    </div>
  );
}

/** Two active students of one grade with one name, at least one of them private (decision 4). */
export function SameNameBadge({ className }: { className?: string }) {
  const t = useTranslations("PrivateStudent");
  return (
    <Badge variant="warning" className={className} title={t("sameNameHint")}>
      {t("sameName")}
    </Badge>
  );
}
