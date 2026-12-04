import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { BookOpen, Building2, CalendarDays, GraduationCap, UserRound, Wallet } from "lucide-react";

import type { ClassCardBadge } from "@/components/explore/class-card";
import { PausedNote } from "@/components/explore/paused-note";
import { BrandAvatar } from "@/components/shared/brand-avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatFullDate, formatMoney, formatRating, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";

export type RevisionDetailProps = {
  branch: { name: string; href?: string; logoUrl: string | null; themeColor: string; pausedUntil?: Date | null };
  teacher: { name: string; href?: string | null; rating: number | null };
  subjectName: string | null;
  gradeName: string | null;
  /** `Session.date` — a UTC-midnight day marker. */
  date: Date;
  startTime: string;
  endTime: string;
  /** Piastres. */
  price: number;
  bookingMode: "OFF" | "INSTANT" | "APPROVAL";
  badge: ClassCardBadge;
  /** Book / the student's booking / a guest's sign-in link. */
  action: ReactNode;
};

/**
 * The body of a revision page (Y16, D-Y16; docs/04 §11.47) — shared by Explore
 * and Discover like `ClassDetail`: the facts on the start side (branch,
 * teacher, subject, grade, the day and time) and, beside them from `lg`,
 * the price, the seat status (never a number), how booking works and the
 * action. Stacks at 375px.
 */
export async function RevisionDetail({
  branch,
  teacher,
  subjectName,
  gradeName,
  date,
  startTime,
  endTime,
  price,
  bookingMode,
  badge,
  action,
}: RevisionDetailProps) {
  const locale = await getLocale();
  const t = await getTranslations("Revisions.detail");
  const tCard = await getTranslations("Explore.card");
  const linkClass = "rounded-sm font-medium text-text-primary focus-ring hover:text-brand hover:underline";

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>{t("detailsTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact icon={<CalendarDays className="size-4" aria-hidden />} label={t("when")} wide>
              <span className="block font-medium">{formatFullDate(date, locale)}</span>
              <span dir="ltr" className="block tabular-nums text-text-secondary">
                {formatTimeRange(startTime, endTime, locale)}
              </span>
            </Fact>
            <Fact icon={<Building2 className="size-4" aria-hidden />} label={t("branch")}>
              <span className="flex items-center gap-2">
                <BrandAvatar name={branch.name} logoUrl={branch.logoUrl} themeColor={branch.themeColor} size="sm" />
                {branch.href ? (
                  <Link href={branch.href} className={linkClass}>
                    {branch.name}
                  </Link>
                ) : (
                  <span className="font-medium">{branch.name}</span>
                )}
              </span>
              {branch.pausedUntil ? <PausedNote until={branch.pausedUntil} className="mt-1" /> : null}
            </Fact>
            <Fact icon={<UserRound className="size-4" aria-hidden />} label={t("teacher")}>
              <span className="flex flex-wrap items-center gap-x-2">
                {teacher.href ? (
                  <Link href={teacher.href} className={linkClass}>
                    {teacher.name}
                  </Link>
                ) : (
                  <span className="font-medium">{teacher.name}</span>
                )}
                {teacher.rating !== null ? (
                  <span className="text-sm text-text-muted">
                    {tCard("rating", { value: formatRating(teacher.rating, locale) })}
                  </span>
                ) : null}
              </span>
            </Fact>
            {subjectName ? (
              <Fact icon={<BookOpen className="size-4" aria-hidden />} label={t("subject")}>
                {subjectName}
              </Fact>
            ) : null}
            {gradeName ? (
              <Fact icon={<GraduationCap className="size-4" aria-hidden />} label={t("grade")}>
                {gradeName}
              </Fact>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>{t("bookTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm text-text-secondary">
              <Wallet className="size-4" aria-hidden />
              {t("price")}
            </span>
            <span className="text-lg font-semibold text-text-primary">{formatMoney(price, locale)}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-text-secondary">{t("seats")}</span>
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </div>
          <p className="text-sm text-text-muted">{t(`mode.${bookingMode}`)}</p>
          {action}
        </CardContent>
      </Card>
    </div>
  );
}

function Fact({ icon, label, wide, children }: { icon: ReactNode; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "flex flex-col gap-1 sm:col-span-2" : "flex flex-col gap-1"}>
      <dt className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
        {icon}
        {label}
      </dt>
      <dd className="text-sm text-text-primary">{children}</dd>
    </div>
  );
}
