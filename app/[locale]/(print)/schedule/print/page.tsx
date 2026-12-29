import { getTranslations } from "next-intl/server";

import { BrandAvatar } from "@/components/shared/brand-avatar";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { loadScheduleWeek } from "@/lib/db/schedule-week";
import { visibilityWindowFloor } from "@/lib/db/visibility";
import { formatDateTime, formatDayRange, formatShortDay, formatTimeRange, formatWeekdayShort } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { dayLanes, dayState, inLane, sheetDays, type Lane, type ScheduleSession } from "@/lib/schedule-week";
import { centreTimeZone, dayMarker } from "@/lib/scheduling";
import { centerLogoSrc } from "@/lib/storage-paths";

/**
 * **The week for the wall** (BUG10, D-BUG10-10; docs/04 §26.5): A4 paper,
 * landscape — today and the next six days across, a row for every room, and in
 * each cell the day's sessions with their time, class and teacher. It is the
 * Schedule page's own read, so the wall and the screen say the same; a cancelled
 * session is not on it, and neither is a student, a number of students, a phone
 * or an amount. `session.view`, like the page.
 */
export default async function ScheduleWeekPrintPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "session.view");

  const { locale } = ctx;
  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const [t, tDay, tKind, week] = await Promise.all([
    getTranslations("SchedulePrint"),
    getTranslations("Schedule.week.short"),
    getTranslations("Sessions.kind"),
    loadScheduleWeek(prisma, ctx.center.id, { timeZone, locale, now, floor: visibilityWindowFloor(ctx, now), requests: false }),
  ]);

  const days = sheetDays(week);
  const lanes = new Map<string | null, Lane>();
  for (const day of days) for (const lane of dayLanes(day, week.rooms, { cancelled: false, requests: false })) lanes.set(lane.id, lane);
  // The branch's own order of rooms, and "No room yet" last.
  const rows = [...week.rooms.flatMap((room) => lanes.get(room.id) ?? []), ...(lanes.has(null) ? [lanes.get(null)!] : [])];
  const branch = branchName(ctx.center, locale);

  return (
    <>
      <style>{`@page { size: A4 landscape; margin: 10mm; }`}</style>

      <PrintToolbar title={t("toolbar")} hint={t("hint")} printLabel={t("print")} backLabel={t("back")} backHref={ROUTES.centerSchedule} />

      <div className="mx-auto w-full max-w-6xl overflow-x-auto p-4 sm:p-8 print:max-w-none print:overflow-visible print:p-0">
        <div className="flex min-w-[56rem] flex-col gap-4 rounded-xl bg-surface p-6 text-text-primary print:min-w-0 print:gap-3 print:rounded-none print:p-0">
          <header className="flex items-center gap-3">
            <BrandAvatar name={branch} logoUrl={centerLogoSrc(ctx.center)} themeColor={ctx.center.themeColor} size="md" />
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold text-balance">{t("title", { branch })}</h1>
              <p className="text-sm text-text-secondary">
                {formatDayRange(dayMarker(days[0]!.day), dayMarker(days.at(-1)!.day), locale)}
              </p>
            </div>
            <p className="text-xs text-text-muted">{t("printed", { time: formatDateTime(now, locale, timeZone) })}</p>
          </header>

          {rows.length === 0 ? (
            <p className="text-sm text-text-secondary">{t("empty")}</p>
          ) : (
            // 11px on paper: two full rooms on a page, instead of one.
            <table className="w-full table-fixed border-collapse text-start text-xs print:text-[0.6875rem]">
              <thead>
                <tr>
                  <th scope="col" className="w-[9%] border border-border bg-surface-subtle p-1.5 text-start font-medium text-text-secondary">
                    {t("room")}
                  </th>
                  {days.map((day) => {
                    const state = dayState(day);
                    return (
                      <th key={day.day} scope="col" className="border border-border bg-surface-subtle p-1.5 text-start align-top font-semibold">
                        {formatWeekdayShort(dayMarker(day.day), locale)}{" "}
                        <span className="font-normal text-text-secondary">{formatShortDay(dayMarker(day.day), locale)}</span>
                        {state === "open" ? null : (
                          <span className="block font-normal text-text-secondary">
                            {state === "holiday" && day.holiday?.name ? <span dir="auto">{day.holiday.name}</span> : tDay(state)}
                          </span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((lane) => (
                  <tr key={lane.id ?? "none"}>
                    <th scope="row" className="border border-border bg-surface-subtle p-1.5 text-start align-top font-semibold break-words">
                      {lane.room ? <span dir="auto">{lane.room.name}</span> : t("noRoom")}
                    </th>
                    {days.map((day) => (
                      <td key={day.day} className="border border-border p-1 align-top">
                        <div className="flex flex-col gap-1">
                          {day.sessions
                            .filter((session) => session.holds && inLane(session, lane, week.rooms))
                            .map((session) => (
                              <SheetSession key={session.id} session={session} locale={locale} kind={session.kind === "revision" || session.kind === "exam" ? tKind(session.kind) : null} />
                            ))}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <PoweredByKayEdu className="self-end" />
        </div>
      </div>
    </>
  );
}

function SheetSession({ session, locale, kind }: { session: ScheduleSession; locale: string; kind: string | null }) {
  return (
    <div className="break-inside-avoid border-s-2 border-s-border-strong ps-1.5 leading-tight">
      <p className="font-semibold tabular-nums">
        {formatTimeRange(session.startTime, session.endTime, locale)}
        {kind ? <span className="font-medium"> · {kind}</span> : null}
      </p>
      <p dir="auto" className="break-words">
        {session.label}
      </p>
      {session.teacherName ? (
        <p dir="auto" className="break-words text-text-secondary">
          {session.teacherName}
        </p>
      ) : null}
    </div>
  );
}
