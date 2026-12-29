import type { ReactNode } from "react";
import { ClipboardList, Hourglass, NotebookPen, UserX } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { AnchorButton, LinkButton } from "@/components/shared/link-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BeforeSession } from "@/lib/db/notebook-homework";
import { formatNumber, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { displayName, type PersonNameFields } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";

/**
 * ADD1 (D-ADD1-7) — **Before this session**: what the teacher should know on
 * the way in. Only the lines that have something; with none there is no card.
 */
export async function BeforeSessionCard({ before }: { before: BeforeSession }) {
  const t = await getTranslations("BeforeSession");
  const locale = await getLocale();
  const names = (people: PersonNameFields[]) =>
    people
      .map((person) => displayName(person, locale))
      .sort((a, b) => a.localeCompare(b))
      .join(locale === "ar" ? "، " : ", ");
  const count = (value: number) => ({ count: value, countText: formatNumber(value, locale) });
  const { homework, online, absent, essays } = before;

  return (
    <Card data-before-session>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y divide-border">
          {homework ? (
            <Line
              icon={<NotebookPen />}
              title={t("homework")}
              action={
                homework.listed > 0 ? (
                  // The same page, a few cards down.
                  <AnchorButton href="#homework-check" className="w-full sm:w-fit">
                    {t("check")}
                  </AnchorButton>
                ) : null
              }
            >
              <span dir="auto" className="whitespace-pre-line">
                {homework.text}
              </span>
            </Line>
          ) : null}
          {online ? (
            <Line icon={<ClipboardList />} title={t("online", { ...count(online.missing.length), title: online.title })}>
              <bdi>{names(online.missing)}</bdi>
            </Line>
          ) : null}
          {absent.length > 0 ? (
            <Line icon={<UserX />} title={t("absent", count(absent.length))}>
              <bdi>{names(absent)}</bdi>
            </Line>
          ) : null}
          {essays > 0 ? (
            <Line
              icon={<Hourglass />}
              title={t("essays", count(essays))}
              action={
                <LinkButton href={ROUTES.teacherAssessments} className="w-full sm:w-fit">
                  {t("mark")}
                </LinkButton>
              }
            />
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}

function Line({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 items-start gap-3 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-text-muted">
        {icon}
        <div className="min-w-0">
          <p className="text-sm font-medium break-words text-text-primary">{title}</p>
          {children ? <p className="mt-1 text-sm break-words text-text-secondary">{children}</p> : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </li>
  );
}

export type PrepareRow = {
  id: string;
  href: string;
  name: string;
  /** Named only when the teacher has more than one place in view. */
  place: string | null;
  startTime: string;
  endTime: string;
  before: BeforeSession;
};

/** The same, short, on the Dashboard: today's class sessions that have something waiting. */
export async function PrepareToday({ rows }: { rows: PrepareRow[] }) {
  if (rows.length === 0) return null;
  const t = await getTranslations("BeforeSession");
  const locale = await getLocale();
  const count = (value: number) => ({ count: value, countText: formatNumber(value, locale) });
  const lines = ({ homework, online, absent, essays }: BeforeSession) => [
    ...(homework && homework.counts.checked < homework.listed ? [t("toCheck")] : []),
    ...(online ? [t("onlineShort", count(online.missing.length))] : []),
    ...(absent.length > 0 ? [t("absent", count(absent.length))] : []),
    ...(essays > 0 ? [t("essays", count(essays))] : []),
  ];
  const shown = rows.map((row) => ({ ...row, lines: lines(row.before) })).filter((row) => row.lines.length > 0);
  if (shown.length === 0) return null;

  return (
    <Card data-prepare-today>
      <CardHeader>
        <CardTitle>{t("todayTitle")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y divide-border">
          {shown.map((row) => (
            <li key={row.id}>
              <Link href={row.href} className="flex min-h-11 flex-col gap-1 rounded-lg py-3 focus-ring hover:bg-surface-hover">
                <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-text-primary">
                  <span className="tabular-nums">{formatTimeRange(row.startTime, row.endTime, locale)}</span>
                  <bdi className="min-w-0 break-words">{row.name}</bdi>
                  {row.place ? <bdi className="text-xs font-normal text-text-muted">{row.place}</bdi> : null}
                </span>
                <span className="text-sm text-text-secondary">{row.lines.join(" · ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
