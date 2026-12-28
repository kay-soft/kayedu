import { useTranslations } from "next-intl";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/lib/i18n/navigation";

/**
 * "New exam", for an exam session (BUG7, D-BUG7-3): the teacher's exam sessions
 * with no online exam yet, above the classes. Renders nothing when there is none.
 */
export function ExamSessionPicks({ picks }: { picks: { id: string; name: string; when: string; place: string | null; href: string }[] }) {
  const t = useTranslations("TeacherAssessments.examSession");
  if (picks.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("pickTitle")}</CardTitle>
        <CardDescription>{t("onlyCheckedIn")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-3">
          {picks.map((pick) => (
            <li key={pick.id}>
              <Link
                href={pick.href}
                className="flex min-h-11 flex-col gap-1 rounded-xl border border-border p-4 transition-ui hover:border-border-strong hover:shadow-card-hover"
                data-pick-exam-session
              >
                <span className="text-sm font-semibold text-text-primary">
                  {pick.name} {pick.place ? <span className="font-normal text-text-secondary" dir="auto">{pick.place}</span> : null}
                </span>
                <span className="text-xs text-text-muted">{pick.when}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
