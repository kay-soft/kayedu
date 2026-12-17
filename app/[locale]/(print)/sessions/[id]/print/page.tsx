import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { loadReceiptPayer, loadSessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { SessionPrintSheet } from "@/components/shared/session-print-sheet";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { closeSessionIfDayOver, sessionTimeZone } from "@/lib/db/session-lifecycle";
import { sessionDisplayName } from "@/lib/session-label";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { displayName } from "@/lib/person-name";

/**
 * The staff print view of a session's receipt (R2) — `session.view`, the
 * same id scoping and data-visibility refusal as `/sessions/[id]` (a
 * cross-tenant or out-of-window id is "not found"), and the same
 * `center.profit.view` gate on the centre/teacher split as the on-screen
 * receipt. AA7 (T18): one page — `SessionPrintSheet`, shared with the
 * teacher's print, over the short receipt the session page opens on.
 */
export default async function SessionPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "session.view");
  const { id } = await params;

  const db = scoped(ctx);
  // R2's lazy end-of-day close, on read.
  await closeSessionIfDayOver(prisma, ctx.center.id, id);
  const session = await db.sessions.findDetailById(id);
  // SEC-62: the scoped helper applies the visibility window beside centerId.
  if (!session) {
    notFound();
  }

  const locale = await getLocale();
  const tSheet = await getTranslations("SessionPrint");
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
        hint={tSheet("hint")}
        printLabel={tSheet("print")}
        backLabel={tSheet("back")}
        backHref={ROUTES.centerSession(session.id)}
      />

      <SessionPrintSheet
        center={ctx.center}
        className={className}
        session={session}
        teacherName={displayName(session.teacher, locale)}
        roomNames={
          session.room ? [session.room, ...session.extraRooms.map((extra) => extra.room)].map((room) => room.name).join(" + ") : null
        }
        receipt={receipt}
        payer={payer}
        showProfit={ctxCan(ctx, "center.profit.view")}
        locale={locale}
        timeZone={timeZone}
      />
    </>
  );
}
