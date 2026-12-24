import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { CalendarDays, GraduationCap } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { StatCard } from "@/components/shared/stat-card";
import { StatGrid } from "@/components/shared/stat-grid";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDay, formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import type { MyClassDetail, MyClassItem, MyClassSession } from "@/lib/my-classes";
import type { WeeklySlotRow } from "@/lib/scheduling";

/**
 * My classes (Y17, D-Y17, docs/04 §11.48) — the student's list and class page,
 * and the parent's read-only mirror. Presentational server components: the
 * caller passes what to link to and, for the student only, the Leave button.
 */

export function classTitle(item: Pick<MyClassItem, "subjectName" | "gradeName">, untitled: string): string {
  return [item.subjectName, item.gradeName].filter(Boolean).join(" · ") || untitled;
}

async function slotLines(slots: WeeklySlotRow[], locale: string): Promise<string[]> {
  const tClasses = await getTranslations("Classes");
  const dayNames = tClasses.raw("dayNames") as string[];
  return slots.map((slot) => `${dayNames[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`);
}

function sessionLine(session: MyClassSession, locale: string): string {
  return `${formatDay(session.date, locale)} · ${formatTimeRange(session.startTime, session.endTime, locale)}`;
}

/** Where a class is: the branch, or "Private class" with the teacher's name (W8b). */
async function PlaceLine({ item }: { item: MyClassItem }) {
  const t = await getTranslations("StudentClasses");
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
      {item.privateClass ? (
        <>
          <Badge variant="neutral">{t("privateClass")}</Badge>
          <span dir="auto">{item.centerName}</span>
        </>
      ) : (
        <span dir="auto">{item.centerName}</span>
      )}
      <span dir="auto">{t("teacherLine", { name: item.teacherName })}</span>
    </p>
  );
}

/**
 * The list (D-Y17 item 1): one card per class — its name (a link to its page),
 * branch or private class, teacher, weekly schedule and next session, with
 * Open and, for the student, Leave class. One column on a phone, two from
 * `md`, three from `xl`.
 */
export async function MyClassCards({
  items,
  classHref,
  renderAction,
  emptyTitle,
  emptyHint,
  emptyAction,
}: {
  items: MyClassItem[];
  classHref: (item: MyClassItem) => string;
  /** The student's Leave class; the parent passes none. */
  renderAction?: (item: MyClassItem) => ReactNode;
  emptyTitle: string;
  emptyHint: string;
  emptyAction?: ReactNode;
}) {
  const t = await getTranslations("StudentClasses");
  const locale = await getLocale();

  if (items.length === 0) {
    return (
      <Card>
        <CardContent>
          <EmptyState icon={<GraduationCap />} title={emptyTitle} description={emptyHint} action={emptyAction} />
        </CardContent>
      </Card>
    );
  }

  return (
    <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-4 4xl:grid-cols-5">
      {await Promise.all(
        items.map(async (item) => {
          const href = classHref(item);
          const title = classTitle(item, t("untitled"));
          return (
            <li key={`${item.centerId}:${item.classGroupId}`} className="flex">
              <Card className="flex w-full flex-col">
                <CardHeader className="gap-1">
                  <CardTitle className="text-base">
                    <Link
                      href={href}
                      className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <span dir="auto">{title}</span>
                    </Link>
                  </CardTitle>
                  <PlaceLine item={item} />
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <div className="flex flex-col gap-0.5">
                    <p className="text-xs font-medium text-text-muted">{t("schedule")}</p>
                    <ul className="flex flex-col gap-0.5 text-sm text-text-primary">
                      {(await slotLines(item.slots, locale)).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <p className="text-xs font-medium text-text-muted">{t("nextSession")}</p>
                    <p className="text-sm text-text-primary">
                      {item.nextSession ? sessionLine(item.nextSession, locale) : t("noNextSession")}
                    </p>
                  </div>
                  <div className="mt-auto grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 pt-1">
                    <LinkButton href={href} variant="outline" className="w-full">
                      {t("open")}
                    </LinkButton>
                    {renderAction ? renderAction(item) : null}
                  </div>
                </CardContent>
              </Card>
            </li>
          );
        }),
      )}
    </ul>
  );
}

/** The class page's facts: where, who, the weekly schedule and the period, then the attendance counts. */
export async function MyClassOverview({ detail }: { detail: MyClassDetail }) {
  const t = await getTranslations("StudentClasses");
  const locale = await getLocale();
  const lines = await slotLines(detail.slots, locale);
  const { present, late, absent } = detail.attendance;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-text-muted">{t("schedule")}</p>
            <ul className="flex flex-col gap-0.5 text-sm text-text-primary">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-0.5">
            <p className="text-xs font-medium text-text-muted">{t("period")}</p>
            <p className="text-sm text-text-primary">
              {t("periodValue", { from: formatDay(detail.startDate, locale), to: formatDay(detail.endDate, locale) })}
            </p>
          </div>
        </CardContent>
      </Card>
      <section aria-label={t("attendanceTitle")} className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-text-primary">{t("attendanceTitle")}</h2>
        <StatGrid count={3} dense>
          <StatCard compact label={t("present")} value={formatNumber(present, locale)} zero={present === 0} />
          <StatCard compact label={t("late")} value={formatNumber(late, locale)} zero={late === 0} />
          <StatCard compact label={t("absent")} value={formatNumber(absent, locale)} zero={absent === 0} />
        </StatGrid>
      </section>
    </div>
  );
}

/** "Upcoming sessions" — the next 3, each a link to its existing page (the schedule on that day). */
export async function MyClassSessionsCard({
  sessions,
  sessionHref,
}: {
  sessions: MyClassSession[];
  sessionHref: (session: MyClassSession) => string;
}) {
  const t = await getTranslations("StudentClasses");
  const locale = await getLocale();
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{t("upcomingSessions")}</CardTitle>
        <CardDescription>{t("upcomingSessionsHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {sessions.length === 0 ? (
          <EmptyState compact icon={<CalendarDays />} title={t("noSessions")} />
        ) : (
          // One column in the class page's third, side by side when the card has the page's width (UI1).
          <ul className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
            {sessions.map((session) => (
              <li key={session.id}>
                <MyClassRowLink href={sessionHref(session)}>
                  <span className="font-medium text-text-primary">{formatDay(session.date, locale)}</span>
                  <span className="text-sm text-text-secondary">
                    {formatTimeRange(session.startTime, session.endTime, locale)}
                  </span>
                </MyClassRowLink>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** One linked row in a class-page column: a 44px-tall target with a focus ring. */
export function MyClassRowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="flex min-h-11 flex-col gap-0.5 rounded-xl border border-border p-3 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      {children}
    </Link>
  );
}
