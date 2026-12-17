import { getTranslations } from "next-intl/server";

import type { SessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { SessionReceipt } from "@/app/[locale]/(center)/sessions/[id]/session-receipt";
import { PoweredByKayEdu } from "@/components/shared/kayedu-logo";
import { Ltr } from "@/components/shared/ltr";
import { formatDate, formatNumber, formatTimeRange } from "@/lib/format";
import { todayInTimezone } from "@/lib/scheduling";
import type { AttendanceDisplay } from "@/lib/attendance-rules";

export type PrintRosterRow = {
  id: string;
  name: string;
  studentCode: string;
  /** T5 — `attendanceDisplay` (lib/attendance-rules.ts): "Not arrived" is never Absent. */
  status: AttendanceDisplay;
};

/**
 * The printable A4 session sheet — header, session context, the receipt and
 * the roster. One layout for both print routes: a teacher printing their own
 * session (`/teacher/sessions/[id]/print`, M7) and centre staff printing a
 * closed session's receipt (`/sessions/[id]/print`, R2). The receipt block is
 * the on-screen `SessionReceipt` itself, fed by `loadSessionReceiptView` —
 * the totals, the close and the "Changes during session" section print
 * exactly as they render, never through a second implementation.
 *
 * Z5 (D-Z05 item 3) — one A4 page for a normal session (up to ~40 roster
 * lines): the session context in two columns, the receipt's **summary and
 * totals first** (`part="summary"`), then the roster, then the receipt's
 * named lists (`part="details"`, only when there is one). Printed spacing and
 * type are a step tighter than on screen; a long sheet runs on, with the
 * totals always on page one.
 */
export async function SessionPrintSheet({
  centerName,
  className,
  session,
  contextRows,
  receipt,
  showProfit,
  roster,
  locale,
  timeZone,
  teacherView = false,
}: {
  centerName: string;
  className: string;
  session: { date: Date; startTime: string; endTime: string };
  contextRows: { label: string; value: string }[];
  receipt: SessionReceiptView;
  showProfit: boolean;
  roster: PrintRosterRow[];
  locale: string;
  timeZone: string;
  /** Y11 — the teacher's own sheet: "Discounts you bore". */
  teacherView?: boolean;
}) {
  const t = await getTranslations("SessionPrint");
  const tAttendance = await getTranslations("Sessions.attendance");
  // Sorted here, not by each route, so the teacher's sheet and the staff
  // sheet print the same order (the teacher's had been unsorted).
  const rows = [...roster].sort((a, b) => a.name.localeCompare(b.name, locale));
  const workbooks = teacherView ? undefined : receipt.workbooks;
  const hasDetails =
    (workbooks?.lines.length ?? 0) > 0 ||
    receipt.unpaid.length > 0 ||
    receipt.discounts.length > 0 ||
    (showProfit && receipt.cutChanges.length > 0) ||
    receipt.voids.length > 0 ||
    receipt.refunds.length > 0 ||
    receipt.changes.length > 0;
  const receiptProps = {
    totals: receipt.totals,
    attendance: receipt.attendance,
    showProfit,
    locale,
    timeZone,
    closure: receipt.closure,
    changes: receipt.changes,
    cutChanges: receipt.cutChanges,
    voids: receipt.voids,
    refunds: receipt.refunds,
    unpaid: receipt.unpaid,
    discounts: receipt.discounts,
    // Y14 — the centre's sheet lists the workbooks sold here; the
    // teacher's sheet leaves them to their own Workbooks page.
    workbooks,
    teacherView,
  };

  return (
    <div className="mx-auto w-full max-w-3xl p-4 sm:p-8 print:max-w-none print:p-0">
      <header className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between print:flex-row print:items-start print:justify-between print:pb-2">
        <div className="min-w-0">
          <p className="text-xs text-text-secondary">{centerName}</p>
          <h2 className="text-xl font-bold text-text-primary">{className}</h2>
          <p className="mt-1 text-sm text-text-secondary">
            {formatDate(session.date, locale)} ·{" "}
            {formatTimeRange(session.startTime, session.endTime, locale)}
          </p>
        </div>
        <p className="text-xs text-text-secondary">
          {t("printedOn", { date: formatDate(todayInTimezone(timeZone), locale) })}
        </p>
      </header>

      <section className="mt-6 print:mt-3">
        <h3 className="text-sm font-semibold text-text-primary">{t("sessionTitle")}</h3>
        {/* Two columns from sm and on paper: four short facts, two lines. */}
        <dl className="mt-2 grid grid-cols-1 gap-x-6 text-sm sm:grid-cols-2 print:grid-cols-2 print:text-xs">
          {contextRows.map((row) => (
            <div
              key={row.label}
              className="flex items-baseline justify-between gap-3 border-b border-border-subtle py-1.5 print:py-1"
            >
              <dt className="min-w-0 break-words text-text-secondary">{row.label}</dt>
              <dd className="min-w-0 break-words text-end font-medium text-text-primary">{row.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* D-Z05 item 3 — the summary and totals come before the roster, so
          they are always on the first page. Rows and cards never split
          (globals.css, print). */}
      <section className="mt-6 print:mt-3">
        <h3 className="mb-2 text-sm font-semibold text-text-primary">{t("receiptTitle")}</h3>
        <SessionReceipt {...receiptProps} part="summary" />
      </section>

      <section className="mt-6 print:mt-3">
        <h3 className="text-sm font-semibold text-text-primary">{t("rosterTitle")}</h3>
        {rows.length === 0 ? (
          <p className="mt-2 text-sm text-text-secondary">{t("rosterEmpty")}</p>
        ) : (
          // A real table: a header row that repeats on every printed page,
          // and columns that line up down the sheet (DES, docs/04 §14.10).
          <table className="mt-2 w-full border-collapse text-sm print:mt-1 print:text-xs">
            <thead className="table-header-group">
              <tr className="border-b border-border text-xs text-text-secondary">
                <th scope="col" className="w-10 py-2 pe-3 text-start font-medium print:py-1">
                  {t("columns.number")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium print:py-1">
                  {t("columns.name")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium print:py-1">
                  {t("columns.code")}
                </th>
                <th scope="col" className="py-2 text-start font-medium print:py-1">
                  {t("columns.status")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.id} className="border-b border-border-subtle last:border-0">
                  <td className="py-2 pe-3 align-top tabular-nums text-text-secondary print:py-0.5">
                    {formatNumber(index + 1, locale)}
                  </td>
                  <td className="py-2 pe-3 align-top font-medium text-text-primary print:py-0.5">{row.name}</td>
                  <td className="py-2 pe-3 align-top text-text-secondary print:py-0.5">
                    <Ltr>{row.studentCode}</Ltr>
                  </td>
                  <td className="py-2 align-top text-text-primary print:py-0.5">{tAttendance(row.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* The receipt's named lists — workbooks, unpaid, discounts, voids,
          refunds, changes — after the roster, only when there is one. */}
      {hasDetails ? (
        <section className="mt-6 print:mt-3">
          <h3 className="mb-2 text-sm font-semibold text-text-primary">{t("detailsTitle")}</h3>
          <SessionReceipt {...receiptProps} part="details" />
        </section>
      ) : null}

      {/* Y23 (D-Y23): the small credit in the footer of every printed sheet
          that carries a receipt (the centre's and the teacher's). */}
      <footer className="mt-8 flex justify-center border-t border-border-subtle pt-3 print:mt-4 print:pt-2">
        <PoweredByKayEdu />
      </footer>
    </div>
  );
}
