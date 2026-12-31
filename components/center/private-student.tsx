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

/** Two active students of one grade with one name, at least one of them private (decision 4). */
export function SameNameBadge({ className }: { className?: string }) {
  const t = useTranslations("PrivateStudent");
  return (
    <Badge variant="warning" className={className} title={t("sameNameHint")}>
      {t("sameName")}
    </Badge>
  );
}
