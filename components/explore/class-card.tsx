import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { PausedNote } from "@/components/explore/paused-note";
import { readableOn } from "@/lib/brand-color";
import { formatMoney, formatRating, formatTimeRange } from "@/lib/format";
import { nameInitial } from "@/lib/initials";
import { subjectAccentColor } from "@/lib/subject-accent";
import { cn } from "@/lib/utils";

export type ClassCardBadge = {
  variant: "success" | "warning" | "neutral" | "info";
  label: string;
};

export type ClassCardProps = {
  /**
   * The class page. Y15 (D-Y15): the **whole card** is this link — one
   * stretched link on the subject name; the action slot sits above it and
   * still works on its own. Omitted where there is no class page (the
   * teacher's own list): the card is then not a link at all.
   */
  href?: string;
  subjectName: string | null;
  branchName: string;
  /** UP2 — the branch's page; none on that page itself. A link above the card's own, like the teacher's. */
  branchHref?: string | null;
  teacherName: string;
  /**
   * Y16 (D-Y16) — the teacher's profile (or their page at this branch when the
   * profile is hidden). A link above the stretched card link, so it works on its own.
   */
  teacherHref?: string | null;
  /**
   * U9 — the card's picture: the class cover, else the teacher's photo at this
   * branch (both come through the signing routes, never a storage key), else
   * null — the generated look. Y15: always drawn in the same 16:9 frame.
   */
  imageUrl?: string | null;
  /** Average out of 5, or null — never a count (docs/04 §10, §11.5). */
  teacherRating: number | null;
  /** The branch's own name for the grade (lib/catalog.ts, the active locale). */
  gradeName: string | null;
  /** Y15 — the branch's own name for the grade's education system, when it has one. */
  systemName?: string | null;
  schedules: { dayOfWeek: number; startTime: string; endTime: string }[];
  /** Piastres per session. */
  price: number;
  badge: ClassCardBadge;
  /** The card's action slot (docs/04 §10): enrol / request / a status badge. */
  action: ReactNode;
  /** U5 — the branch is paused until this day (enrolment stays open). */
  pausedUntil?: Date | null;
};

/**
 * The class card (docs/04-design-system.md §10), shared by the public Explore
 * pages and the signed-in student Discover (F5) — one card, not a fork: each
 * caller decides the badge and the action, the card draws the rest.
 *
 * Y15 (D-Y15): a bordered card of one size in its grid (`ClassCardGrid`), the
 * picture in a fixed 16:9 frame at its top, the whole card a link, and on
 * hover the picture zooms to 1.03 over 150ms while the card lifts with a
 * shadow — both motions only when the person has not asked for reduced motion.
 */
export async function ClassCard({
  href,
  subjectName,
  branchName,
  branchHref,
  teacherName,
  teacherHref,
  imageUrl,
  teacherRating,
  gradeName,
  systemName,
  schedules,
  price,
  badge,
  action,
  pausedUntil,
}: ClassCardProps) {
  const locale = await getLocale();
  const t = await getTranslations("Explore.card");
  const tClasses = await getTranslations("Classes");
  const dayNames = tClasses.raw("dayNames") as string[];
  const accent = subjectAccentColor(subjectName);
  const title = subjectName ?? tClasses("columns.untitled");

  return (
    <article
      data-class-card
      className={cn(
        "group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card transition-ui",
        // Z16 (docs/04 §17.2): an openable card leans toward the pointer.
        href && "hover-lift hover:border-border-strong",
      )}
    >
      {/* The frame: the same 16:9 box on every card, cover / teacher photo / generated look. */}
      <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-surface-subtle">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- private-media signing route, not optimisable by next/image
          <img
            src={imageUrl}
            alt=""
            loading="lazy"
            className="size-full object-cover object-top transition-ui motion-safe:group-hover:scale-[1.03]"
          />
        ) : (
          <div
            aria-hidden
            className="flex size-full items-center justify-center transition-ui motion-safe:group-hover:scale-[1.03]"
            style={{ backgroundColor: accent, color: readableOn(accent) }}
          >
            <span className="flex size-16 items-center justify-center rounded-full bg-current/15 text-3xl font-bold">
              {nameInitial(title)}
            </span>
          </div>
        )}
        {/* The subject accent stays as a thin line under the frame. */}
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ backgroundColor: accent }} />
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {href ? (
              <Link
                href={href}
                data-card-link
                className={cn(
                  "block break-words text-sm font-semibold text-text-primary outline-none group-hover:text-brand",
                  // The stretched link: its box covers the whole card.
                  "after:absolute after:inset-0 after:z-0 after:rounded-xl after:content-['']",
                  "focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
                )}
              >
                {title}
              </Link>
            ) : (
              <p className="break-words text-sm font-semibold text-text-primary">{title}</p>
            )}
            <CardBranchName name={branchName} href={branchHref} />
            {pausedUntil ? <PausedNote until={pausedUntil} /> : null}
          </div>
          <Badge variant={badge.variant} className="shrink-0">
            {badge.label}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
            style={{ backgroundColor: accent, color: readableOn(accent) }}
          >
            {nameInitial(teacherName)}
          </span>
          {teacherHref ? (
            <Link
              href={teacherHref}
              className="relative z-10 inline-flex min-h-11 min-w-0 items-center truncate text-sm text-text-secondary underline-offset-4 hover:text-text-primary hover:underline focus-ring md:min-h-0"
            >
              {teacherName}
            </Link>
          ) : (
            <span className="min-w-0 truncate text-sm text-text-secondary">{teacherName}</span>
          )}
          {teacherRating !== null ? (
            <span className="ms-auto shrink-0 text-xs font-medium text-text-muted">
              {t("rating", { value: formatRating(teacherRating, locale) })}
            </span>
          ) : null}
        </div>

        {gradeName || systemName ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-text-muted">
            {gradeName ? (
              <span className="max-w-full truncate rounded-full border border-border px-2 py-0.5">{gradeName}</span>
            ) : null}
            {systemName ? (
              <span className="max-w-full truncate rounded-full border border-border px-2 py-0.5">{systemName}</span>
            ) : null}
          </div>
        ) : null}

        <p className="line-clamp-2 text-xs text-text-muted">
          {schedules.length > 0
            ? schedules
                .map((slot) => `${dayNames[slot.dayOfWeek]} ${formatTimeRange(slot.startTime, slot.endTime, locale)}`)
                .join(" · ")
            : t("noSchedule")}
        </p>

        <p className="mt-auto text-sm font-semibold text-text-primary">
          {t("perSession", { price: formatMoney(price, locale) })}
        </p>

        {/* Above the stretched link: its buttons and links act on their own. */}
        <div className="relative z-10">{action}</div>
      </div>
    </article>
  );
}

/** UP2 (D-UP2-5) — a card's branch: a link of its own wherever it is not the page being read. */
export function CardBranchName({ name, href }: { name: string; href?: string | null }) {
  if (!href) return <p className="break-words text-xs text-text-muted">{name}</p>;
  return (
    <p className="text-xs">
      <Link
        href={href}
        className="relative z-10 inline-flex min-h-11 max-w-full items-center rounded-sm break-words text-text-muted underline-offset-4 focus-ring hover:text-text-primary hover:underline md:min-h-0"
      >
        {name}
      </Link>
    </p>
  );
}

/**
 * The card grid (Y15, D-Y15): one column at 375px, two from `md`, three from
 * `lg`, four from `xl`; every row the same height, so every card is one size.
 */
export function ClassCardGrid({ children }: { children: ReactNode }) {
  return (
    <div className="stagger-in grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5 4xl:grid-cols-6">{children}</div>
  );
}
