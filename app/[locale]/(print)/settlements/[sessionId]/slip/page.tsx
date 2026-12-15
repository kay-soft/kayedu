import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { PrintToolbar } from "@/components/shared/print-toolbar";
import { DetailRow } from "@/components/shared/field";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { scopedIgnoringVisibilityWindow } from "@/lib/db/scoped";
import { settlementSlip } from "@/lib/db/settlement-board";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";
import { displayName, localDisplayName } from "@/lib/person-name";

/**
 * **The payment slip (Y12, D-Y12 item 3; docs/04 §11.43).** One A4 page per
 * paid session: the branch, the teacher, the session (date, time, class),
 * the attendance, what was collected, the discounts by who bore them, the
 * branch's share, the teacher's share paid, who paid it and when, and two
 * signature lines. Reprintable any time from the day view's row or the
 * session page.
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
  const timeZone = centreTimeZone(ctx.settings);
  const teacher = await db.teachers.findByUserId(session.teacherId);
  const teacherName = teacher ? localDisplayName(teacher, teacher.user, locale) : "—";
  const className = sessionDisplayName(locale, session);
  const { figures, settlement } = { figures: slip.row.figures, settlement: slip.settlement };
  const showBranchShare = ctxCan(ctx, "center.profit.view");

  const rows: { label: string; value: string }[] = [
    { label: t("branch"), value: branchName(ctx.center, locale) },
    { label: t("teacher"), value: teacherName },
    { label: t("session"), value: className },
    { label: t("date"), value: formatDate(session.date, locale) },
    { label: t("time"), value: formatTimeRange(session.startTime, session.endTime, locale) },
    { label: t("attended"), value: formatNumber(slip.row.attended, locale) },
    { label: t("collected"), value: formatMoney(figures.collected, locale) },
    { label: t("discountsBranch"), value: formatMoney(figures.discountBranch, locale) },
    { label: t("discountsTeacher"), value: formatMoney(figures.discountTeacher, locale) },
    ...(showBranchShare ? [{ label: t("branchShare"), value: formatMoney(figures.branchShare, locale) }] : []),
  ];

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

      <div className="mx-auto w-full max-w-3xl p-4 sm:p-8 print:max-w-none print:p-0">
        <header className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs text-text-secondary">{branchName(ctx.center, locale)}</p>
            <h2 className="text-xl font-bold text-text-primary">{t("title")}</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {className} · {formatDate(session.date, locale)}
            </p>
          </div>
          <p className="text-xs text-text-secondary">
            {t("printedOn", { date: formatDate(todayInTimezone(timeZone), locale) })}
          </p>
        </header>

        <section className="mt-6">
          {rows.map((row) => (
            <DetailRow key={row.label} label={row.label} value={row.value} />
          ))}
        </section>

        {/* The amount handed over — the one figure the slip is for. */}
        <section className="mt-6 flex items-center justify-between gap-4 rounded-xl border-2 border-text-primary px-4 py-3">
          <span className="text-sm font-semibold text-text-primary">{t("teacherSharePaid")}</span>
          <span className="text-xl font-bold tabular-nums text-text-primary">{formatMoney(figures.teacherShare, locale)}</span>
        </section>
        {/* Y14 (D-Y14 item 6) — a slip covers attendance money only. */}
        <p className="mt-2 text-xs text-text-secondary">{t("attendanceOnly")}</p>

        <section className="mt-4">
          <DetailRow
            label={t("paidBy")}
            value={slip.paidByName ? displayName(slip.paidByName, locale) : "—"}
          />
          <DetailRow
            label={t("paidAt")}
            value={settlement.paidAt ? formatDateTime(settlement.paidAt, locale, timeZone) : "—"}
          />
          {settlement.kind === "period" && settlement.periodFrom && settlement.periodTo ? (
            <DetailRow
              label={t("periodLabel")}
              value={t("period", {
                from: formatDate(settlement.periodFrom, locale),
                to: formatDate(settlement.periodTo, locale),
              })}
            />
          ) : null}
        </section>

        <section className="mt-12 grid gap-10 sm:grid-cols-2 print:grid-cols-2">
          {[t("signatureTeacher"), t("signatureStaff")].map((label) => (
            <div key={label} className="flex flex-col gap-2">
              <div className="h-12 border-b border-text-primary" aria-hidden />
              <span className="text-xs text-text-secondary">{label}</span>
            </div>
          ))}
        </section>

        {/* Y23 (D-Y23): the small credit in the footer of every printed slip. */}
        <footer className="mt-10 flex justify-center border-t border-border-subtle pt-3">
          <PoweredByKayEdu />
        </footer>
      </div>
    </>
  );
}
