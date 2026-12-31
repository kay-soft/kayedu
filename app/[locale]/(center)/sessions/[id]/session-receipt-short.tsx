import { getTranslations } from "next-intl/server";
import { Gift } from "lucide-react";

import type { ReceiptFastName, SessionReceiptView } from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { PrintedMethod } from "@/components/shared/method-corrections";
import { formatDateTime, formatMoney, formatNumber, formatPercent } from "@/lib/format";
import type { SessionCut } from "@/lib/session-hours";
import { groupPurchases, receiptShortChanges, type ReceiptShortChange } from "@/lib/session-receipt";
import { cn } from "@/lib/utils";

/** From this many students the printed list goes to three tighter columns, so a big class stays within two pages. */
const DENSE_FROM = 80;

/**
 * **The session receipt, short (AA7, T18 + T22; docs/04 §5 "Session
 * receipt").** What the paper says and what the receipt opens on: the totals —
 * Collected with the branch's and the teacher's share straight under it, then
 * what was refunded, the discounts and the workbooks sold — everyone on the
 * roster in small type (what they paid, and by which method: BUG1), and the few
 * changes worth knowing. The full log, each
 * discount and each sale are the Details tab's (`SessionReceipt`), on screen
 * only. Both read one `loadSessionReceiptView`, so they cannot disagree.
 *
 * - Collected is net of discounts and refunds; a refunded payment's discount is
 *   in no figure (D-AA7-1).
 * - The shares need `showProfit` (spec §7 criterion 9), and so does the
 *   branch-cut line: a cut says what the shares are.
 * - Workbook money is apart and says so. The teacher's receipt leaves it out
 *   (their own Workbooks page has it, Y14).
 */
export async function SessionReceiptShort({
  receipt,
  showProfit,
  locale,
  timeZone,
  teacherView = false,
  withWorkbooks = !teacherView,
  showOpenNote = false,
}: {
  receipt: SessionReceiptView;
  showProfit: boolean;
  locale: string;
  timeZone: string;
  teacherView?: boolean;
  /** Off where another card already shows the sales (a workspace). */
  withWorkbooks?: boolean;
  /** Say plainly that an un-closed session's figures can still change. */
  showOpenNote?: boolean;
}) {
  const [t, tAttendance, tWorkbooks] = await Promise.all([
    getTranslations("Sessions.receipt"),
    getTranslations("Sessions.attendance"),
    getTranslations("Workbooks.checkIn"),
  ]);
  const { totals, students, fastNames } = receipt;
  const money = (piastres: number) => formatMoney(piastres, locale);
  const cutText = (cut: SessionCut) => (cut.type === "FIXED" ? money(cut.value) : formatPercent(cut.value, locale));
  const discountTotal = totals.discountCenter + totals.discountTeacher;
  const sales = withWorkbooks ? receipt.workbooks : null;
  const hasSales = (sales?.totals.copies ?? 0) > 0;

  // "+ workbook <title> (3)" beside whoever bought at this session: one entry
  // per product and price, however many sales it was (BUG1, note 6).
  const bought = new Map<string, { saleId: string; text: string }[]>();
  const standing = (sales?.lines ?? []).filter((line) => !line.voided && line.studentProfileId);
  for (const line of groupPurchases(standing, (sale) => sale.studentProfileId ?? "")) {
    const counted =
      line.quantity > 1 ? tWorkbooks("several", { title: line.title, count: formatNumber(line.quantity, locale) }) : line.title;
    const title = line.priced ? tWorkbooks("atPrice", { title: counted, price: money(line.unitPrice) }) : counted;
    const buyer = line.studentProfileId!;
    bought.set(buyer, [
      ...(bought.get(buyer) ?? []),
      { saleId: line.saleId, text: t(line.kind === "CODE" ? "short.boughtCode" : "short.bought", { title }) },
    ]);
  }

  const changes = receiptShortChanges(receipt);
  const cutChanges = showProfit ? receipt.cutChanges : [];
  const dense = students.length + fastNames.length >= DENSE_FROM;
  const listClass = cn("gap-x-6 text-xs", dense ? "columns-3xs print:columns-3" : "columns-3xs print:columns-2");
  const rowClass = cn(
    "flex break-inside-avoid items-baseline justify-between gap-2 border-b border-border-subtle py-1",
    dense ? "print:py-px print:text-[10px] print:leading-tight" : "print:py-0.5 print:text-[11px]",
  );

  return (
    <div data-receipt-short className="@container flex flex-col gap-4 print:gap-3">
      {totals.zeroPriced ? (
        <p className="inline-flex items-center gap-1 self-start rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-fg">
          <Gift className="size-3" aria-hidden />
          {t("zeroPriced")}
        </p>
      ) : null}

      <section
        data-receipt-summary
        aria-label={t("totalsTitle")}
        className="grid gap-x-8 gap-y-3 rounded-xl border border-border bg-surface p-4 @lg:grid-cols-2 print:grid-cols-2 print:p-3"
      >
        <dl className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-col gap-0.5">
            <dt className="text-sm text-text-secondary">{t("collected")}</dt>
            <dd
              data-receipt-collected
              className="text-3xl leading-tight font-bold break-words tabular-nums text-text-primary print:text-2xl"
            >
              {money(totals.collected)}
            </dd>
          </div>
          {showProfit ? (
            <>
              <Line label={t("centerShare")} value={money(totals.centerShare)} strong />
              <Line label={t("teacherShare")} value={money(totals.teacherShare)} strong />
            </>
          ) : null}
        </dl>

        {totals.refundedCount > 0 || totals.discountCount > 0 || hasSales ? (
          <dl className="flex min-w-0 flex-col gap-2">
            {totals.refundedCount > 0 ? (
              <Line
                // ADD8: with fast names here, whoever was paid back may not be a student.
                label={t(fastNames.length > 0 ? "short.refundedPeople" : "short.refunded", { count: totals.refundedStudents })}
                value={money(totals.refundedAmount)}
              />
            ) : null}
            {totals.discountCount > 0 ? (
              <Line
                label={t("short.discounts")}
                value={money(discountTotal)}
                note={t("short.discountParts", {
                  branch: money(totals.discountCenter),
                  teacher: money(totals.discountTeacher),
                })}
              />
            ) : null}
            {hasSales && sales ? (
              <Line
                label={t("short.workbooks", { count: sales.totals.copies })}
                value={money(sales.totals.amount)}
                note={t("short.workbooksApart")}
              />
            ) : null}
          </dl>
        ) : null}
        {showOpenNote ? <p className="text-xs text-text-muted @lg:col-span-2">{t("notClosed")}</p> : null}
      </section>

      <section data-receipt-students className="flex flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-text-primary">
          {t("short.students", { count: students.length })}
          {students.length > 0 ? (
            <span className="font-normal text-text-secondary">
              {" — "}
              {totals.sessionClosed
                ? t("short.counts", { present: totals.presentCount, late: totals.lateCount, absent: totals.absentCount })
                : t("short.countsLive", {
                    present: totals.presentCount,
                    late: totals.lateCount,
                    notArrived: totals.notArrivedCount,
                  })}
            </span>
          ) : null}
        </h3>
        {students.length === 0 ? (
          <p className="text-xs text-text-secondary">{t("short.noStudents")}</p>
        ) : (
          // As many columns as fit: one on a phone, two on A4, three for a big class.
          <ul className={listClass}>
            {students.map((student) => (
              <li key={student.attendeeId} className={rowClass}>
                <span className="min-w-0 break-words text-text-primary">
                  {student.name}
                  {(bought.get(student.studentProfileId) ?? []).map((sale) => (
                    <span key={sale.saleId} className="text-text-secondary">
                      {" "}
                      {sale.text}
                    </span>
                  ))}
                </span>
                <Paid line={student} money={money} status={tAttendance(student.status)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ADD8 (D-ADD8-5) — a group of their own: a name, what they paid and how. */}
      {fastNames.length > 0 ? (
        <section data-receipt-fast-names className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold text-text-primary">{t("short.fastNames", { count: fastNames.length })}</h3>
          <ul className={listClass}>
            {fastNames.map((line) => (
              <li key={line.attendeeId} className={rowClass}>
                <bdi className="min-w-0 break-words text-text-primary">{line.name}</bdi>
                <Paid line={line} money={money} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {changes.length > 0 || cutChanges.length > 0 ? (
        <section data-receipt-short-changes className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold text-text-primary">{t("short.changes")}</h3>
          <ul className="flex flex-col gap-1 text-xs text-text-primary print:gap-0.5 print:text-[11px]">
            {cutChanges.map((line) => (
              <li key={line.id} className="break-words">
                {t("cutChanged", { from: cutText(line.from), to: cutText(line.to), count: line.paymentsResplit })}
              </li>
            ))}
            {changes.map((line) => (
              <li key={line.key} className="break-words">
                <span className="font-medium">{line.studentName}</span>
                <span className="text-text-secondary">
                  {" · "}
                  {changeText(line)}
                  {line.at ? ` · ${formatDateTime(line.at, locale, timeZone)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );

  function changeText(line: ReceiptShortChange): string {
    return [
      // Until the session closes, not being here reads "Not arrived" (T5).
      line.from
        ? t("changeStatus", {
            from: tAttendance(line.from),
            to: tAttendance(totals.sessionClosed ? "ABSENT" : "NOT_ARRIVED"),
          })
        : null,
      line.amount === null
        ? null
        : t(line.kind === "refund" ? "short.refundedAmount" : "short.voidedAmount", { amount: money(line.amount) }),
      line.reason ? t("changeReason", { reason: line.reason }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
}

/** "Present · EGP 100.00 · Cash" at the end of a name's line. The method wraps under the amount before it squeezes the name. */
function Paid({
  line,
  money,
  status,
}: {
  line: ReceiptFastName;
  money: (piastres: number) => string;
  /** A student's. A fast name came, and has none. */
  status?: string;
}) {
  return (
    <span className="max-w-[65%] shrink-0 text-end text-text-secondary">
      <span className="whitespace-nowrap">
        {status ? <>{status} · </> : null}
        <span className="tabular-nums text-text-primary">{line.paid === null ? "—" : money(line.paid)}</span>
      </span>
      {line.method ? (
        <>
          {" · "}
          <span data-receipt-method className="break-words">
            <PrintedMethod corrected={line.methodCorrected}>
              <bdi>{line.method}</bdi>
            </PrintedMethod>
          </span>
        </>
      ) : null}
    </span>
  );
}

function Line({ label, value, note, strong = false }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="min-w-0 break-words text-text-secondary">{label}</dt>
        <dd
          className={cn(
            "shrink-0 text-end tabular-nums text-text-primary",
            strong ? "text-base font-semibold" : "font-medium",
          )}
        >
          {value}
        </dd>
      </div>
      {note ? <dd className="text-xs text-text-secondary">{note}</dd> : null}
    </div>
  );
}
