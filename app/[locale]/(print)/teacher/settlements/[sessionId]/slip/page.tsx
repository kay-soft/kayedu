import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { PrintToolbar } from "@/components/shared/print-toolbar";
import { SettlementSlipSheet } from "@/components/shared/settlement-slip-sheet";
import { findInBranches, getTeacherScope } from "@/lib/auth/teacher-scope";
import { ctxCan } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { settlementSlip } from "@/lib/db/settlement-board";
import { localDisplayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";

/**
 * **The teacher's own payment slip (AA7, T47; docs/04 §11.43)** — the sheet the
 * branch printed, read-only. The session is looked up at each branch in view
 * with that branch's `centerId` **and the signed-in teacher's id**, so another
 * teacher's session, another branch's, or one not paid yet is "not found".
 * Settlement records are never windowed (docs/01 §5), as on the Settlements
 * page it opens from.
 *
 * The teacher's share is theirs to see; the branch's share follows the same
 * cell as their session page (`analytics.own.view`, SEC-15).
 * `?print=1` (the list's Print) opens the print window by itself.
 */
export default async function TeacherSettlementSlipPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const scope = await getTeacherScope();
  const [{ sessionId }, { print }] = await Promise.all([params, searchParams]);

  const hit = await findInBranches(scope.inView, async (branch) => {
    const [session] = await scoped(branch).settlements.boardSessions({ sessionId, teacherId: branch.user.id });
    return session ? settlementSlip(prisma, branch.center.id, session) : null;
  });
  if (!hit) notFound();
  const { ctx, found: slip } = hit;

  const [t, locale, teacher] = await Promise.all([
    getTranslations("Settlements.slip"),
    getLocale(),
    scoped(ctx).teachers.findByUserId(ctx.user.id),
  ]);

  return (
    <>
      <style>{`@page { size: A4; margin: 14mm; }`}</style>

      <PrintToolbar
        title={t("title")}
        hint={t("teacherHint")}
        printLabel={t("print")}
        backLabel={t("back")}
        backHref={ROUTES.teacherSettlements}
        autoPrint={print === "1"}
      />

      <SettlementSlipSheet
        center={ctx.center}
        slip={slip}
        teacherName={localDisplayName(teacher, teacher?.user ?? ctx.user, locale)}
        showBranchShare={ctxCan(ctx, "analytics.own.view")}
        locale={locale}
        timeZone={centreTimeZone(ctx.settings)}
      />
    </>
  );
}
