import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { PrintToolbar } from "@/components/shared/print-toolbar";
import { SettlementSlipSheet } from "@/components/shared/settlement-slip-sheet";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { scopedIgnoringVisibilityWindow } from "@/lib/db/scoped";
import { settlementSlip } from "@/lib/db/settlement-board";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { localDisplayName } from "@/lib/person-name";

/**
 * **The payment slip (Y12, D-Y12 item 3; docs/04 §11.43)** for the branch that
 * paid it, reprintable any time from the day view's row or the session page.
 * The sheet itself is `SettlementSlipSheet`, shared with the teacher's own
 * view of the slip (AA7).
 *
 * `settlement.manage`, like the day view. A slip is **the payout's own
 * record**, so it is read through the settlement carve-out of the data
 * window (`scopedIgnoringVisibilityWindow(ctx, "settlement")`, docs/01 §7) —
 * and only for a session a PAID settlement holds; any other id is "not
 * found". The figures are `lib/db/settlement-board.ts`'s, the day view's own.
 */
export default async function SettlementSlipPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8"><PickBranchScreen ctx={ctx} /></div>;
  await requirePermission(ctx, "settlement.manage");
  const { sessionId } = await params;

  const db = scopedIgnoringVisibilityWindow(ctx, "settlement");
  const [session] = await db.settlements.boardSessions({ sessionId });
  if (!session) notFound();
  const slip = await settlementSlip(prisma, ctx.center.id, session);
  if (!slip) notFound();

  const [t, locale] = await Promise.all([getTranslations("Settlements.slip"), getLocale()]);
  const teacher = await db.teachers.findByUserId(session.teacherId);

  return (
    <>
      <style>{`@page { size: A4; margin: 14mm; }`}</style>

      <PrintToolbar
        title={t("title")}
        hint={t("hint")}
        printLabel={t("print")}
        backLabel={t("back")}
        backHref={ROUTES.centerSettlements}
      />

      <SettlementSlipSheet
        center={ctx.center}
        slip={slip}
        teacherName={teacher ? localDisplayName(teacher, teacher.user, locale) : "—"}
        showBranchShare={ctxCan(ctx, "center.profit.view")}
        locale={locale}
        timeZone={centreTimeZone(ctx.settings)}
      />
    </>
  );
}
