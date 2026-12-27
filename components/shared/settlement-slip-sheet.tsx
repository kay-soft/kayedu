import { getTranslations } from "next-intl/server";

import { DetailRow } from "@/components/shared/field";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { PrintedMethod } from "@/components/shared/method-corrections";
import { PaidWithText } from "@/components/shared/paid-with-text";
import { SignatureLine } from "@/components/shared/signature-line";
import { branchName } from "@/lib/branch-name";
import type { settlementSlip } from "@/lib/db/settlement-board";
import { payerSignatureUrl } from "@/lib/db/signatures";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTimeRange } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

/**
 * **The payment slip (Y12, D-Y12 item 3; docs/04 §11.43).** One A4 page per
 * paid session: the branch, the teacher, the session, the attendance, what was
 * collected, the discounts by who bore them, the branch's share, the teacher's
 * share paid, how it was paid (BUG1: the method, or each part of a split; BUG1B:
 * the method now, and the word "Corrected"), who paid it and when, and the two
 * signature lines.
 *
 * AA7 (T47): the same sheet for the branch (`/settlements/[sessionId]/slip`)
 * and for the teacher it paid (`/teacher/settlements/[sessionId]/slip`); each
 * page resolves its own context and hands the slip over. The payer's signature
 * is linked here, for this rendering (T29); the teacher's line is always blank.
 */
export async function SettlementSlipSheet({
  center,
  slip,
  teacherName,
  showBranchShare,
  locale,
  timeZone,
}: {
  center: { id: string; name: string; nameEn: string | null };
  slip: NonNullable<Awaited<ReturnType<typeof settlementSlip>>>;
  teacherName: string;
  showBranchShare: boolean;
  locale: string;
  timeZone: string;
}) {
  const [t, signature] = await Promise.all([
    getTranslations("Settlements.slip"),
    payerSignatureUrl(slip.payer),
  ]);
  const { settlement } = slip;
  const { session, figures, attended } = slip.row;
  const className = sessionDisplayName(locale, session);
  const branch = branchName(center, locale);
  const payerName = slip.payer ? displayName(slip.payer.name, locale) : null;

  const rows: { label: string; value: string }[] = [
    { label: t("branch"), value: branch },
    { label: t("teacher"), value: teacherName },
    { label: t("session"), value: className },
    { label: t("date"), value: formatDate(session.date, locale) },
    { label: t("time"), value: formatTimeRange(session.startTime, session.endTime, locale) },
    { label: t("attended"), value: formatNumber(attended, locale) },
    { label: t("collected"), value: formatMoney(figures.collected, locale) },
    { label: t("discountsBranch"), value: formatMoney(figures.discountBranch, locale) },
    { label: t("discountsTeacher"), value: formatMoney(figures.discountTeacher, locale) },
    ...(showBranchShare ? [{ label: t("branchShare"), value: formatMoney(figures.branchShare, locale) }] : []),
  ];

  return (
    <div data-settlement-slip className="mx-auto w-full max-w-3xl p-4 sm:p-8 print:max-w-none print:p-0">
      <header className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs text-text-secondary">{branch}</p>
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
        <DetailRow label={settlement.kind === "period" ? t("paidWithPeriod") : t("paidWith")}>
          <PrintedMethod corrected={slip.methodCorrected}>
            <PaidWithText parts={settlement.parts} />
          </PrintedMethod>
        </DetailRow>
        <DetailRow label={t("paidBy")} value={payerName ?? "—"} />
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

      <section data-print-signatures className="mt-10 grid gap-10 sm:grid-cols-2 print:grid-cols-2">
        <SignatureLine label={t("signatureStaff")} name={payerName} signatureUrl={signature} />
        <SignatureLine label={t("signatureTeacher")} />
      </section>

      {/* Y23 (D-Y23): the small credit in the footer of every printed slip. */}
      <footer className="mt-10 flex justify-center border-t border-border-subtle pt-3">
        <PoweredByKayEdu />
      </footer>
    </div>
  );
}
