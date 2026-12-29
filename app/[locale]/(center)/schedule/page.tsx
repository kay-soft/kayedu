
import { loadNewSession, newSessionProps, teacherOptionsFrom } from "@/app/[locale]/(center)/sessions/new-session-data";
import { ScheduleBoard } from "@/app/[locale]/(center)/schedule/schedule-board";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { loadScheduleWeek } from "@/lib/db/schedule-week";
import { scoped } from "@/lib/db/scoped";
import { visibilityWindowFloor } from "@/lib/db/visibility";
import { formatClockTime } from "@/lib/format";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **Schedule** (BUG10, D-BUG10): when are we free? Nine days of one branch, for
 * whoever sees its Sessions. The address (`?day=`, `room`, `teacher`,
 * `cancelled`, `requests`) is read by the board alone: it only chooses what is
 * shown of what this page already brought, so nothing in it can reach a record.
 * What New session needs is read beside it, and only for who may create one.
 */
export default async function SchedulePage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "session.view");

  const now = new Date();
  const timeZone = centreTimeZone(ctx.settings);
  const db = scoped(ctx);
  const answersRequests = ctxCan(ctx, "approvals.manage");
  const [week, creating] = await Promise.all([
    loadScheduleWeek(prisma, ctx.center.id, {
      timeZone,
      locale: ctx.locale,
      now,
      floor: visibilityWindowFloor(ctx, now),
      requests: answersRequests,
    }),
    ctxCan(ctx, "session.manage")
      ? Promise.all([loadNewSession(db), db.teachers.list({ active: true }), db.educationSystems.list(), db.grades.list(), db.subjects.list()])
      : null,
  ]);
  const newSession = creating
    ? await newSessionProps(ctx, {
        ...creating[0],
        // No phone of anybody is on this page, a teacher's included.
        teachers: teacherOptionsFrom(creating[1], ctx.locale),
        systems: creating[2],
        grades: creating[3],
        subjects: creating[4],
        now,
      })
    : null;

  return (
    <ScheduleBoard
      week={week}
      readAt={now.toISOString()}
      updatedAt={formatClockTime(now, ctx.locale, timeZone)}
      branch={branchName(ctx.center, ctx.locale)}
      newSession={newSession}
      answersRequests={answersRequests}
      roomSettings={ctxCan(ctx, "center.settings.edit")}
    />
  );
}
