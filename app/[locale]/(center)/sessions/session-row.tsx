"use client";

import { useTranslations } from "next-intl";

import { SESSION_COLUMNS } from "@/app/[locale]/(center)/sessions/session-columns";
import { Badge } from "@/components/ui/badge";
import { Link } from "@/lib/i18n/navigation";
import { formatDate, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import type { SessionDisplayStatus } from "@/lib/db/sessions";
import { SessionKindBadge } from "@/components/shared/session-kind-badge";
import type { SessionKind } from "@/lib/session-label";
import { cn } from "@/lib/utils";

export type SessionRowData = {
  sessionId: string;
  className: string;
  /** R5 — "One-time" / "Extra session" badge beside the name. */
  kind: SessionKind;
  teacherName: string;
  roomName: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  price: number;
  attendeeCount: number;
  enrolledCount: number;
  displayStatus: SessionDisplayStatus;
  /** U2 — set on a session rescheduled away: its replacement's slot. */
  movedTo: { date: string; time: string } | null;
  /** U2 — set on a replacement: the slot it was moved from. */
  movedFrom: { date: string; time: string } | null;
};

const STATUS_BADGE = {
  SCHEDULED: "info",
  LIVE: "success",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  RESCHEDULED: "warning",
} as const;

/** The per-cell label: visible on a phone's card, read out (not shown) from `md`. */
const CELL_LABEL = "text-xs text-text-secondary tbl:sr-only";

/**
 * One session (docs/04 §14.6): a compact card below `md` — the name and its
 * status on the first line, when on the second, the rest as a two-column
 * list — and a table row from `md`. The name is the link; the separate "Open"
 * button it used to carry was a second tab stop to the same page.
 */
export function SessionRow({ session, locale }: { session: SessionRowData; locale: string }) {
  const t = useTranslations("Sessions");
  const tStatus = useTranslations("Sessions.status");
  const status = (
    <Badge variant={STATUS_BADGE[session.displayStatus]} pulse={session.displayStatus === "LIVE"}>
      {tStatus(session.displayStatus)}
    </Badge>
  );

  return (
    <li
      className={cn(
        "grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border p-3 tbl:flex tbl:items-center tbl:gap-4 tbl:rounded-none tbl:border-0 tbl:border-b tbl:px-2 tbl:py-3 tbl:transition-ui tbl:hover:bg-surface-hover",
        // U2 — a moved original is history: listed greyed (always, since AA1).
        session.movedTo && "bg-surface-subtle text-text-secondary opacity-70",
      )}
    >
      <div className={cn("col-span-2 flex min-w-0 items-start justify-between gap-2 tbl:order-2", SESSION_COLUMNS.name)}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={ROUTES.centerSession(session.sessionId)}
            className="min-w-0 rounded-sm text-sm font-medium break-words text-brand focus-ring hover:underline tbl:line-clamp-2"
          >
            {session.className}
          </Link>
          <SessionKindBadge kind={session.kind} />
          {session.movedTo ? (
            <span className="basis-full text-xs text-text-secondary">{t("movedTo", session.movedTo)}</span>
          ) : session.movedFrom ? (
            <span className="basis-full text-xs text-text-secondary">{t("movedFrom", session.movedFrom)}</span>
          ) : null}
        </div>
        <span className="shrink-0 tbl:hidden">{status}</span>
      </div>

      <div className={cn("col-span-2 flex flex-wrap gap-x-2 text-sm text-text-secondary tbl:order-1 tbl:flex-col tbl:gap-0", SESSION_COLUMNS.when)}>
        <span className={CELL_LABEL}>{t("columns.when")}</span>
        <span className="truncate">{formatDate(session.date, locale)}</span>
        <span className="truncate tabular-nums tbl:text-xs tbl:text-text-secondary" suppressHydrationWarning>
          {formatTimeRange(session.startTime, session.endTime, locale)}
        </span>
      </div>

      <div className={cn("flex min-w-0 flex-col tbl:order-3", SESSION_COLUMNS.teacher)}>
        <span className={CELL_LABEL}>{t("columns.teacher")}</span>
        <span className="text-sm break-words text-text-secondary tbl:line-clamp-2" dir="auto">
          {session.teacherName}
        </span>
      </div>

      <div className={cn("flex min-w-0 flex-col tbl:order-4", SESSION_COLUMNS.room)}>
        <span className={CELL_LABEL}>{t("columns.room")}</span>
        <span className="line-clamp-2 text-sm break-words text-text-secondary">{session.roomName ?? "—"}</span>
      </div>

      <div className={cn("flex flex-col tbl:order-5", SESSION_COLUMNS.marked)}>
        <span className={CELL_LABEL}>{t("columns.marked")}</span>
        <span className="text-sm whitespace-nowrap tabular-nums text-text-secondary">
          {formatNumber(session.attendeeCount, locale)}
          {session.enrolledCount > 0 ? ` / ${formatNumber(session.enrolledCount, locale)}` : ""}
        </span>
      </div>

      <div className={cn("flex flex-col tbl:order-6", SESSION_COLUMNS.price)}>
        <span className={CELL_LABEL}>{t("columns.price")}</span>
        <span className="text-sm whitespace-nowrap tabular-nums text-text-secondary">
          {formatMoney(session.price, locale)}
        </span>
      </div>

      <div className={cn("hidden tbl:order-7 tbl:block", SESSION_COLUMNS.status)}>{status}</div>
    </li>
  );
}
