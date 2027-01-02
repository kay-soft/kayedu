import type { ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { CardBranchName, type ClassCardBadge } from "@/components/explore/class-card";
import { PausedNote } from "@/components/explore/paused-note";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import { Badge } from "@/components/ui/badge";
import { readableOn } from "@/lib/brand-color";
import { formatDayOfMonth, formatFullDate, formatMoney, formatTimeRange } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import type { OptionalSessionKind } from "@/lib/session-kinds";
import { subjectAccentColor } from "@/lib/subject-accent";
import { cn } from "@/lib/utils";

export type RevisionCardProps = {
  /** The revision's page — the whole card is this link (the Y15 card rule). */
  href: string;
  /** BUG7 — a revision or an exam: the picture says which, and an exam has its badge. */
  kind: OptionalSessionKind;
  /** A one-time revision's title, else its subject · grade (the branch's own names). */
  name: string;
  subjectName: string | null;
  gradeName: string | null;
  branchName: string;
  /** UP2 — the branch's page; none on that page itself. */
  branchHref?: string | null;
  teacherName: string;
  /** The teacher's profile (or, on Explore when hidden, their page at this branch). */
  teacherHref?: string | null;
  /** `Session.date` — a UTC-midnight day marker. */
  date: Date;
  startTime: string;
  endTime: string;
  /** Piastres. */
  price: number;
  /** The seat status (Open / Few left / Full) — never a number. */
  badge: ClassCardBadge;
  /** Book / the student's own booking / a guest's sign-in link. */
  action?: ReactNode;
  pausedUntil?: Date | null;
};

/**
 * A revision or exam session card (Y16, D-Y16; BUG7; docs/04 §11.47): one size in the class card
 * grid (`ClassCardGrid`), bordered, the whole card a link like the class card
 * (Y15) — the teacher link and the action sit above the stretched link. Its
 * 16:9 frame shows the **day** (the subject's accent colour, the day of the
 * month large) instead of a picture: a revision is one date, not a schedule.
 */
export async function RevisionCard({
  href,
  kind,
  name,
  subjectName,
  gradeName,
  branchName,
  branchHref,
  teacherName,
  teacherHref,
  date,
  startTime,
  endTime,
  price,
  badge,
  action,
  pausedUntil,
}: RevisionCardProps) {
  const locale = await getLocale();
  const t = await getTranslations("Revisions.card");
  const accent = subjectAccentColor(subjectName ?? name);

  return (
    <article
      data-revision-card
      className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card transition-ui hover-lift hover:border-border-strong"
    >
      <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-surface-subtle">
        <div
          aria-hidden
          className="flex size-full flex-col items-center justify-center gap-1 transition-ui motion-safe:group-hover:scale-[1.03]"
          style={{ backgroundColor: accent, color: readableOn(accent) }}
        >
          <span className="text-4xl font-bold tabular-nums">{formatDayOfMonth(date, locale)}</span>
          <span className="text-xs font-medium uppercase">{t(kind === "EXAM" ? "exam" : "revision")}</span>
        </div>
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ backgroundColor: accent }} />
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link
              href={href}
              data-card-link
              className={cn(
                "block break-words text-sm font-semibold text-text-primary outline-none group-hover:text-brand",
                "after:absolute after:inset-0 after:z-0 after:rounded-xl after:content-['']",
                "focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
              )}
            >
              {name}
            </Link>
            <CardBranchName name={branchName} href={branchHref} />
            {kind === "EXAM" ? <SessionKindBadge kind="exam" className="mt-1" /> : null}
            {pausedUntil ? <PausedNote until={pausedUntil} /> : null}
          </div>
          <Badge variant={badge.variant} className="shrink-0">
            {badge.label}
          </Badge>
        </div>

        <p className="flex items-start gap-2 text-sm text-text-secondary">
          <CalendarDays className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden />
          <span className="min-w-0">
            <span className="block">{formatFullDate(date, locale)}</span>
            <span dir="ltr" className="block tabular-nums">
              {formatTimeRange(startTime, endTime, locale)}
            </span>
          </span>
        </p>

        <div className="relative z-10 flex min-w-0 items-center gap-2 text-sm">
          <span className="text-text-muted">{t("teacher")}</span>
          {teacherHref ? (
            <Link
              href={teacherHref}
              className="inline-flex min-h-11 min-w-0 items-center truncate font-medium text-text-primary underline-offset-4 hover:underline focus-ring md:min-h-0"
            >
              {teacherName}
            </Link>
          ) : (
            <span className="min-w-0 truncate font-medium text-text-primary">{teacherName}</span>
          )}
        </div>

        {subjectName || gradeName ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-text-muted">
            {subjectName ? (
              <span className="max-w-full truncate rounded-full border border-border px-2 py-0.5">{subjectName}</span>
            ) : null}
            {gradeName ? (
              <span className="max-w-full truncate rounded-full border border-border px-2 py-0.5">{gradeName}</span>
            ) : null}
          </div>
        ) : null}

        <p className="mt-auto text-sm font-semibold text-text-primary">
          {t("price", { price: formatMoney(price, locale) })}
        </p>

        {action ? <div className="relative z-10">{action}</div> : null}
      </div>
    </article>
  );
}
