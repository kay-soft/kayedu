import { Radio } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { SessionNotebook } from "@/components/student/notebook-homework";
import { SessionNoteDetail } from "@/components/student/session-note-detail";
import { SessionTitleLink } from "@/components/student/session-title-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { NotebookItem } from "@/lib/db/notebook-homework";
import type { ScheduleStatus } from "@/lib/db/student-portal";
import { formatTimeRange } from "@/lib/format";

export type NowRow = {
  key: string;
  title: string;
  /** The session's own page (BUG5, note 29). */
  href: string;
  /** Where (branch or workspace) and who — already in the page's language. */
  details: string[];
  startTime: string;
  endTime: string;
  status: ScheduleStatus;
  note: string | null;
  /** ADD1: the notebook homework for this session, and given in it. */
  notebook: NotebookItem[];
  /** A "Private class" tag, a homework link … */
  extra?: ReactNode;
};

/** Present green, late amber; nothing recorded yet is neutral — never red while it runs (T5). */
const NOW_BADGE = { PRESENT: "success", LATE: "warning", ABSENT: "neutral", NOT_MARKED: "neutral" } as const;

/**
 * AA12 (T51, D-AA12-9): "Now" — at the top of the student's schedule and the
 * parent's, only while a session they are expected at or booked for is
 * running (start ≤ now < end, not closed): the session and their status in
 * it — Present, Late, or Not checked in yet. Renders nothing otherwise.
 */
export async function ScheduleNow({ rows, heading }: { rows: NowRow[]; heading: "student" | "parent" }) {
  if (rows.length === 0) return null;
  const t = await getTranslations("ScheduleNow");
  const tAttendance = await getTranslations("Sessions.attendance");
  const locale = await getLocale();
  return (
    <Card className="border-success/30" data-schedule-now>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Radio className="size-4 text-success-fg" aria-hidden />
          {t(heading === "student" ? "title" : "titleParent")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex flex-col gap-2 rounded-xl border border-success/30 bg-success-bg p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <SessionTitleLink href={row.href}>{row.title}</SessionTitleLink>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                {row.details.map((detail, index) => (
                  <span key={index} dir="auto">
                    {detail}
                  </span>
                ))}
                <span>{formatTimeRange(row.startTime, row.endTime, locale)}</span>
              </p>
              <SessionNotebook items={row.notebook} sessionId={row.key} />
              <SessionNoteDetail note={row.note} />
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              {row.extra}
              <Badge variant={NOW_BADGE[row.status]}>
                {row.status === "PRESENT" || row.status === "LATE" ? tAttendance(row.status) : t("notCheckedIn")}
              </Badge>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
