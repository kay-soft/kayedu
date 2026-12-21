import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { loadReceiptPayer, loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { SessionPrintSheet } from "@/components/shared/session-print-sheet";
import { findInBranches, getTeacherScope } from "@/lib/auth/teacher-scope";
import { ctxCan } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { isWithinVisibilityWindow } from "@/lib/db/visibility";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { sessionDisplayName } from "@/lib/session-label";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";

/**
 * "Print" for a teacher's own session (spec §4.2 item 2) — the one-page
 * receipt: the totals, who came and what they paid (AA7). Same ownership check as the on-screen detail page: a
 * session id that resolves to another teacher (even at this same center) is
 * not found here either. The sheet itself is shared with the staff print
 * route (`components/shared/session-print-sheet.tsx`, R2).
 */
export default async function TeacherSessionPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // U7: the session's branch, found among the branches in view.
  const scope = await getTeacherScope();
  const { id } = await params;

  const hit = await findInBranches(scope.inView, async (branch) => {
    const row = await scoped(branch).sessions.findById(id);
    return row && row.teacherId === branch.user.id ? row : null;
  });
  if (!hit) notFound();
  const { ctx, found: owned } = hit!;
  const db = scoped(ctx);
  // U6: a session older than the teacher's own history preference is out of view.
  if (!isWithinVisibilityWindow(owned.date, teacherPortalHistoryFloor(ctx))) notFound();
  // R2's lazy end-of-day close, on read.
  await closeSessionIfDayOver(prisma, ctx.center.id, id);
  const session = await db.sessions.findDetailById(id);
  if (!session || session.teacherId !== ctx.user.id) notFound();

  const locale = await getLocale();
  const tPrint = await getTranslations("TeacherSessions.print");
  const timeZone = sessionTimeZone(session, centreTimeZone(ctx.settings));

  const [receipt, payer] = await Promise.all([
    loadSessionReceiptView(ctx.center.id, session, timeZone),
    loadReceiptPayer(ctx.center.id, session.id),
  ]);
  const className = sessionDisplayName(locale, session);

  return (
    <>
      <style>{`@page { size: A4; margin: 12mm; }`}</style>

      <PrintToolbar
        title={className}
        hint={tPrint("hint")}
        printLabel={tPrint("print")}
        backLabel={tPrint("back")}
        backHref={ROUTES.teacherSession(session.id)}
      />

      <SessionPrintSheet
        teacherView
        center={ctx.center}
        className={className}
        session={session}
        teacherName={displayName(session.teacher, locale)}
        roomNames={
          session.room ? [session.room, ...session.extraRooms.map((extra) => extra.room)].map((room) => room.name).join(" + ") : null
        }
        receipt={receipt}
        payer={payer}
        // SEC-15: the same cell as the receipt on the teacher's session page.
        showProfit={ctxCan(ctx, "analytics.own.view")}
        locale={locale}
        timeZone={timeZone}
      />
    </>
  );
}
