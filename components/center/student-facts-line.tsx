import { useTranslations } from "next-intl";

import { PrivateContactNote, PrivateStudentBadge } from "@/components/center/private-student";
import { Ltr } from "@/components/shared/ltr";
import { Badge } from "@/components/ui/badge";
import type { StudentFacts } from "@/lib/student-facts";
import { cn } from "@/lib/utils";

/**
 * AA9 (T1, docs/04 §14.5): grade · education system · phone · "KayEdu account:
 * Linked / Not linked" — the desk's lookup, the student's page header and the
 * teacher's student page. A value the record does not have is left out, never
 * shown as a dash; the account line is always there. The phone is an isolated
 * LTR run (docs/04 §7). Wraps at 375px; nothing scrolls sideways.
 *
 * ADD6: a teacher's private student says whose they are first, and who contacts
 * them where the phone would be.
 */
export function StudentFactsLine({ facts, className }: { facts: StudentFacts; className?: string }) {
  const t = useTranslations("StudentFacts");
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-text-secondary", className)}>
      {facts.privateOf ? <PrivateStudentBadge teachers={facts.privateOf} /> : null}
      {facts.grade ? (
        <span>
          <span className="sr-only">{t("grade")}: </span>
          {facts.grade}
        </span>
      ) : null}
      {facts.system ? (
        <span>
          <span className="sr-only">{t("system")}: </span>
          {facts.system}
        </span>
      ) : null}
      {facts.privateOf ? <PrivateContactNote teachers={facts.privateOf} /> : null}
      {facts.phone ? (
        <span>
          <span className="sr-only">{t("phone")}: </span>
          <Ltr className="tabular-nums">{facts.phone}</Ltr>
        </span>
      ) : null}
      <span className="inline-flex items-center gap-1.5">
        <span>{t("account")}</span>
        <Badge variant={facts.linked ? "success" : "neutral"}>{facts.linked ? t("linked") : t("notLinked")}</Badge>
      </span>
    </div>
  );
}
