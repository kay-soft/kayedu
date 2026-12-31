import { getTranslations } from "next-intl/server";
import { BadgePercent, Ban, BookOpen, CircleAlert, Gift, Scissors, Undo2, Zap } from "lucide-react";

import type { AttendanceStatus } from "@prisma/client";

import type {
  ReceiptChange,
  ReceiptChangeEvent,
  ReceiptClosure,
  ReceiptCutChange,
  ReceiptDiscount,
  ReceiptFastName,
  ReceiptRefund,
  ReceiptUnpaid,
  ReceiptVoid,
  ReceiptWorkbooks,
} from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { formatDateTime, formatMoney, formatNumber, formatPercent } from "@/lib/format";
import type { SessionReceiptTotals } from "@/lib/db/payments";
import { discountPartPercents } from "@/lib/money";
import type { SessionCut } from "@/lib/session-hours";
import { groupPurchases } from "@/lib/session-receipt";
import { cn } from "@/lib/utils";

/**
 * The session receipt's **Details** tab (AA7, D-AA7-5; docs/04 §5 "Session
 * receipt") — the long view, on screen only. What opens first, and what prints,
 * is `SessionReceiptShort`. A bordered panel, right-aligned figures, label→value rows, with attendance
 * counts alongside. Center/teacher profit is only shown to a role permitted
 * `center.profit.view` (spec §7 acceptance criterion 9 — a receptionist
 * denied profit) — `showProfit` decides that, resolved server-side.
 *
 * R2 adds the close (when and how the session closed) and, at the end, a
 * "Changes during session" section listing every live status change from
 * `SessionAttendanceChange` — absent entirely when nothing was changed.
 *
 * SEC-2b (D-06 (a), SEC-07, SEC-19, D-26): "collected" is net of refunds, and
 * nothing that took money off the books is invisible — the receipt counts and
 * lists every **refund**, every **voided** payment (who, how much, by whom,
 * why) and every **present-but-unpaid** attendee, and flags a session priced
 * at 0. Each section is absent when empty.
 *
 * Y11 (D-Y11 item 8): with any discount, the totals read **Gross** (the full
 * prices), the discounts **borne by the branch** and **by the teacher**, then
 * Collected and the shares (already net); a **Discounts** section lists each
 * discounted payment — price, discount, who bore it, collected. AA7 (D-AA7-1):
 * a refunded payment is in neither Gross nor the discounts — its line stays,
 * marked — and Refunded is its own row.
 *
 * Y14 (D-Y14 item 4): a **Workbooks** section — who bought what at this
 * session (copies, amount; a voided sale marked), then its own totals:
 * collected, and (with `center.profit.view`, like the attendance shares) the
 * branch and teacher share — kept apart from the attendance money above,
 * which it never changes. Absent when nothing was sold here. The teacher's
 * sheet does not pass it (they have their own Workbooks page).
 *
 * AA6 (D-AA6-4): a **Branch cut** section — one line per change of this
 * session's own cut ("Branch cut changed EGP 40 → EGP 60 (12 payments)"),
 * instead of the payments it voided and recorded again. Only with
 * `showProfit`: a cut says what the shares are.
 *
 * Z5 (D-Z05 item 3) — read at a glance, centre and teacher alike: a
 * **summary block** first (Collected, the largest figure;
 * then — with `showProfit` — the teacher's and the branch's share; attended /
 * expected; Discounts and Refunds when there are any), then the **totals
 * table** (gross − discounts = collected, bold, then the two shares of it),
 * the attendance counts and the close; the named lists follow.
 */
export async function SessionReceipt({
  totals,
  attendance,
  showProfit,
  locale,
  timeZone,
  closure = null,
  changes = [],
  cutChanges = [],
  voids = [],
  refunds = [],
  unpaid = [],
  discounts = [],
  workbooks,
  fastNames = [],
  showOpenNote = false,
  teacherView = false,
}: {
  totals: SessionReceiptTotals;
  /** Z5 — attended (Present + Late) and expected (null: a session with no class). */
  attendance?: { attended: number; expected: number | null };
  showProfit: boolean;
  locale: string;
  timeZone: string;
  closure?: ReceiptClosure;
  changes?: ReceiptChange[];
  /** AA6 — every change of this session's branch cut, in order. */
  cutChanges?: ReceiptCutChange[];
  voids?: ReceiptVoid[];
  refunds?: ReceiptRefund[];
  unpaid?: ReceiptUnpaid[];
  /** Y11 — every non-voided discounted payment, a refunded one marked. */
  discounts?: ReceiptDiscount[];
  /** Y14 — the workbooks sold at this session (absent: no Workbooks section). */
  workbooks?: ReceiptWorkbooks;
  /** ADD8 — who came by a name alone (absent when nobody did). */
  fastNames?: ReceiptFastName[];
  /** Y11 — the teacher's own view: their discounts read "Discounts you bore". */
  teacherView?: boolean;
  /** Say plainly that an un-closed session's figures can still change. */
  showOpenNote?: boolean;
}) {
  const t = await getTranslations("Sessions.receipt");
  const tAttendance = await getTranslations("Sessions.attendance");
  const money = (piastres: number) => formatMoney(piastres, locale);
  const cutText = (cut: SessionCut) => (cut.type === "FIXED" ? money(cut.value) : formatPercent(cut.value, locale));
  const discountTotal = totals.discountCenter + totals.discountTeacher;

  const summary = (
    <>
      {totals.zeroPriced ? (
        <p className="mb-3 inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-fg">
          <Gift className="size-3" aria-hidden />
          {t("zeroPriced")}
        </p>
      ) : null}

      {/* The summary block — what a person looks for first (D-Z05 item 3). */}
      <div data-receipt-summary className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-text-secondary">{t("collected")}</span>
          <span
            data-receipt-collected
            className="text-3xl font-bold leading-tight tabular-nums break-words text-text-primary"
          >
            {money(totals.collected)}
          </span>
        </div>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
          {showProfit ? (
            <>
              <SummaryTile label={t("teacherShare")} value={money(totals.teacherShare)} />
              <SummaryTile label={t("centerShare")} value={money(totals.centerShare)} />
            </>
          ) : null}
          {attendance ? (
            <SummaryTile
              label={attendance.expected !== null ? t("attendedOfExpected") : t("attended")}
              value={
                attendance.expected !== null
                  ? t("attendedValue", {
                      attended: formatNumber(attendance.attended, locale),
                      expected: formatNumber(attendance.expected, locale),
                    })
                  : formatNumber(attendance.attended, locale)
              }
            />
          ) : null}
          {/* ADD8 — beside the students, never among them. */}
          {totals.fastCount > 0 ? <SummaryTile label={t("fastAttendance")} value={formatNumber(totals.fastCount, locale)} /> : null}
          {totals.discountCount > 0 ? (
            <SummaryTile label={t("summaryDiscounts")} value={money(-discountTotal)} tone="success" />
          ) : null}
          {totals.refundedCount > 0 ? (
            <SummaryTile label={t("summaryRefunds")} value={money(-totals.refundedAmount)} />
          ) : null}
        </dl>
      </div>

      {/* The totals table: gross − discounts = collected (bold), then its two shares (T22). */}
      <section className="mt-4 border-t border-border-subtle pt-4">
        <h3 className="text-sm font-semibold text-text-primary">{t("totalsTitle")}</h3>
        <dl data-receipt-totals className="mt-2 flex flex-col gap-1.5 text-sm">
          <Row label={t("gross")} value={money(totals.gross)} />
          {totals.discountCount > 0 ? (
            <>
              <Row label={t("discountsLine", { count: totals.discountCount })} value={money(-discountTotal)} tone="success" />
              {totals.discountCenter > 0 ? (
                <Row label={t("discountsBranch")} value={money(-totals.discountCenter)} sub />
              ) : null}
              {totals.discountTeacher > 0 ? (
                <Row
                  label={teacherView ? t("discountsYouBore") : t("discountsTeacher")}
                  value={money(-totals.discountTeacher)}
                  sub
                />
              ) : null}
            </>
          ) : null}
          <Row label={t("collected")} value={money(totals.collected)} total />
          {showProfit ? (
            <>
              <Row label={t("centerShare")} value={money(totals.centerShare)} />
              <Row label={t("teacherShare")} value={money(totals.teacherShare)} />
            </>
          ) : null}
        </dl>
        <dl className="mt-3 flex flex-col gap-1.5 border-t border-border-subtle pt-3 text-sm">
        <Row label={t("paidCount")} value={formatNumber(totals.paidCount, locale)} />
        {totals.refundedCount > 0 ? (
          <Row label={t("refundedLine", { count: totals.refundedCount })} value={money(totals.refundedAmount)} />
        ) : null}
        {totals.voidedCount > 0 ? (
          <Row
            label={t("voidedLine", { count: totals.voidedCount })}
            value={formatMoney(totals.voidedAmount, locale)}
            tone="danger"
          />
        ) : null}
        {totals.unpaidCount > 0 ? (
          <Row
            label={t("unpaidLine", { count: totals.unpaidCount })}
            value={formatNumber(totals.unpaidCount, locale)}
            tone="warning"
          />
        ) : null}
        </dl>
      </section>

      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border-subtle pt-4">
        <Count label={t("present")} value={totals.presentCount} tone="success" locale={locale} />
        <Count label={t("late")} value={totals.lateCount} tone="warning" locale={locale} />
        {/* T5 — on a live session an ABSENT row is "Not arrived", never an absence. */}
        {totals.sessionClosed ? (
          <Count label={t("absent")} value={totals.absentCount} tone="danger" locale={locale} />
        ) : (
          <Count label={t("notArrived")} value={totals.notArrivedCount} tone="neutral" locale={locale} />
        )}
      </div>

      {closure ? (
        <dl className="mt-4 border-t border-border-subtle pt-4 text-sm">
          <Row
            label={t("closed")}
            value={
              closure.closeMode === "AUTO"
                ? t("closedAuto", { time: formatDateTime(closure.closedAt, locale, timeZone) })
                : t("closedManual", {
                    time: formatDateTime(closure.closedAt, locale, timeZone),
                    name: closure.closedByName ?? t("unknownActor"),
                  })
            }
          />
        </dl>
      ) : showOpenNote ? (
        <p className="mt-4 border-t border-border-subtle pt-4 text-xs text-text-muted">
          {t("notClosed")}
        </p>
      ) : null}
    </>
  );

  const details = (
    <>
      {fastNames.length > 0 ? (
        <section data-receipt-fast-names className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <Zap className="size-4 text-text-secondary" aria-hidden />
            {t("short.fastNames", { count: fastNames.length })}
          </h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {fastNames.map((line) => (
              <li key={line.attendeeId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <bdi className="min-w-0 break-words text-text-primary">{line.name}</bdi>
                <span className="text-xs tabular-nums text-text-secondary">
                  {line.paid === null ? t("fastNotPaid") : [formatMoney(line.paid, locale), line.method].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {workbooks && workbooks.lines.length > 0 ? (
        // Y14 / D-Z05 item 3 — workbook money in its own block, never mixed
        // into the attendance totals above.
        <section data-receipt-workbooks className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <BookOpen className="size-4 text-text-secondary" aria-hidden />
            {t("workbooksTitle")}
          </h3>
          <p className="mt-1 text-xs text-text-muted">{t("workbooksApart")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {/* One line per buyer, product and price (BUG1, note 6). Two walk-ins may be two people, so theirs stay apart. */}
            {groupPurchases(workbooks.lines, (line) => line.studentProfileId ?? line.saleId).map((line) => (
              <li
                key={line.saleId}
                className={`flex flex-col gap-1 rounded-lg px-3 py-2 text-sm ${line.voided ? "bg-danger-bg" : "bg-surface-subtle"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium break-words text-text-primary">
                    {line.studentName ?? line.buyerName ?? t("workbookWalkIn")}
                  </span>
                  <span
                    className={`whitespace-nowrap tabular-nums ${line.voided ? "text-text-secondary line-through" : "text-text-primary"}`}
                  >
                    {formatMoney(line.amount, locale)}
                  </span>
                </div>
                <p className="text-xs break-words text-text-secondary">
                  {t("workbookLine", {
                    title: line.title,
                    quantity: formatNumber(line.quantity, locale),
                    price: formatMoney(line.unitPrice, locale),
                  })}
                  {line.voided ? ` · ${t("workbookVoided")}` : ""}
                </p>
              </li>
            ))}
          </ul>
          <dl className="mt-3 flex flex-col gap-2 text-sm">
            <Row
              label={t("workbooksCollected", { copies: workbooks.totals.copies })}
              value={formatMoney(workbooks.totals.amount, locale)}
            />
            {showProfit ? (
              <>
                <Row label={t("workbooksBranchShare")} value={formatMoney(workbooks.totals.centerShare, locale)} />
                <Row label={t("workbooksTeacherShare")} value={formatMoney(workbooks.totals.teacherShare, locale)} />
              </>
            ) : null}
            {workbooks.totals.voidedCount > 0 ? (
              <Row
                label={t("workbooksVoidedLine", { count: workbooks.totals.voidedCount })}
                value={formatMoney(workbooks.totals.voidedAmount, locale)}
                tone="danger"
              />
            ) : null}
          </dl>
        </section>
      ) : null}

      {unpaid.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <CircleAlert className="size-4 text-warning-fg" aria-hidden />
            {t("unpaidTitle")}
          </h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {unpaid.map((line) => (
              <li key={line.attendeeId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 break-words text-text-primary">{line.studentName}</span>
                <span className="text-xs text-text-secondary">{tAttendance(line.status)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {discounts.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <BadgePercent className="size-4 text-success-fg" aria-hidden />
            {t("discountsTitle")}
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {discounts.map((line) => (
              <li key={line.paymentId} className="flex flex-col gap-1 rounded-lg bg-success-bg px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium break-words text-text-primary">{line.studentName}</span>
                  <span className="whitespace-nowrap tabular-nums text-text-primary">{formatMoney(line.amount, locale)}</span>
                </div>
                <p className="text-xs break-words text-text-secondary">
                  {t("discountLine", {
                    price: formatMoney(line.price, locale),
                    discount: formatMoney(line.discount, locale),
                    collected: formatMoney(line.amount, locale),
                  })}
                </p>
                <p className="text-xs break-words text-text-secondary">
                  {line.splitKind !== null || (line.centerPart > 0 && line.teacherPart > 0)
                    ? (() => {
                        // Z5 — the split in money and in percent of the discount.
                        const percents = discountPartPercents(line);
                        return t("discountBorneSplit", {
                          branch: formatMoney(line.centerPart, locale),
                          branchPercent: formatPercent(percents.center, locale),
                          teacher: formatMoney(line.teacherPart, locale),
                          teacherPercent: formatPercent(percents.teacher, locale),
                        });
                      })()
                    : line.centerPart > 0
                      ? t("discountBorneBranch")
                      : t("discountBorneTeacher")}
                  {line.refunded ? ` · ${t("discountRefunded")}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {showProfit && cutChanges.length > 0 ? (
        <section data-receipt-cut-changes className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <Scissors className="size-4 text-text-secondary" aria-hidden />
            {t("cutChangesTitle")}
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {cutChanges.map((line) => (
              <li key={line.id} className="flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2 text-sm">
                <span className="min-w-0 break-words tabular-nums text-text-primary">
                  {t("cutChanged", { from: cutText(line.from), to: cutText(line.to), count: line.paymentsResplit })}
                </span>
                <span className="text-xs text-text-muted">
                  {t("changeMeta", {
                    time: formatDateTime(line.changedAt, locale, timeZone),
                    name: line.changedByName ?? t("unknownActor"),
                  })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {voids.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <Ban className="size-4 text-danger-fg" aria-hidden />
            {t("voidsTitle")}
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {voids.map((line) => (
              <li key={line.paymentId} className="flex flex-col gap-1 rounded-lg bg-danger-bg px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium break-words text-text-primary">{line.studentName}</span>
                  <span className="tabular-nums text-text-primary">{formatMoney(line.amount, locale)}</span>
                </div>
                <p className="text-xs text-text-secondary">
                  {t("voidMeta", {
                    time: line.voidedAt ? formatDateTime(line.voidedAt, locale, timeZone) : "—",
                    name: line.voidedByName ?? t("unknownActor"),
                  })}
                </p>
                {line.reason ? (
                  <p className="text-xs break-words text-text-secondary">{t("changeReason", { reason: line.reason })}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {refunds.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <Undo2 className="size-4 text-text-secondary" aria-hidden />
            {t("refundsTitle")}
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {refunds.map((line) => (
              <li key={line.paymentId} className="flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 font-medium break-words text-text-primary">{line.studentName}</span>
                  <span className="whitespace-nowrap tabular-nums text-text-primary">{formatMoney(-line.amount, locale)}</span>
                </div>
                <p className="text-xs text-text-secondary">
                  {t("refundMeta", {
                    time: formatDateTime(line.refundedAt, locale, timeZone),
                    name: line.refundedByName ?? t("unknownActor"),
                  })}
                </p>
                <p className="text-xs break-words text-text-secondary">{t("changeReason", { reason: line.reason })}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {changes.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="text-sm font-semibold text-text-primary">{t("changesTitle")}</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {changes.map((entry) => (
              <li
                key={entry.studentProfileId}
                className="flex flex-col gap-2 rounded-lg bg-surface-subtle px-3 py-2 text-sm"
              >
                <span className="min-w-0 font-medium break-words text-text-primary">{entry.studentName}</span>
                {/* T5 — the student's timeline, in order; a logical border, so it flips in RTL. */}
                <ol className="flex flex-col gap-2 border-s border-border ps-3">
                  {entry.events.map((event, index) => (
                    <li key={index} className="flex flex-col gap-0.5">
                      <ChangeLogLine
                        event={event}
                        afterReversal={entry.events[index - 1]?.kind === "reversal"}
                        t={t}
                        tAttendance={tAttendance}
                        locale={locale}
                        timeZone={timeZone}
                      />
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );

  return (
    <div data-receipt-details className="rounded-xl border border-border bg-surface p-4">
      {summary}
      {details}
    </div>
  );
}

/** One figure of the summary block (D-Z05 item 3). */
function SummaryTile({ label, value, tone }: { label: string; value: string; tone?: "success" }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-surface-subtle px-3 py-2">
      <dt className="min-w-0 break-words text-xs text-text-secondary">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words text-base font-semibold tabular-nums",
          tone === "success" ? "text-success-fg" : "text-text-primary",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

const ROW_TONE = {
  default: "text-text-primary",
  danger: "text-danger-fg",
  warning: "text-warning-fg",
  success: "text-success-fg",
} as const;

function Row({
  label,
  value,
  tone = "default",
  sub = false,
  total = false,
}: {
  label: string;
  value: string;
  tone?: keyof typeof ROW_TONE;
  /** Z5 — a part of the line above (indented, smaller). */
  sub?: boolean;
  /** Z5 — the totals table's last row: bold, ruled above. */
  total?: boolean;
}) {
  return (
    // U2 — both sides may shrink and wrap: the receipt sits in a Card, whose
    // `overflow-hidden` cut off a long closing line or label instead.
    <div
      data-receipt-total-row={total ? "" : undefined}
      className={cn(
        "flex items-baseline justify-between gap-3",
        sub && "ps-4 text-xs",
        total && "mt-1 border-t border-border pt-2 text-base",
      )}
    >
      <dt className={cn("min-w-min", total ? "font-semibold text-text-primary" : "text-text-secondary")}>
        {label}
      </dt>
      <dd
        className={cn(
          "min-w-0 break-words text-end tabular-nums",
          total ? "font-bold" : "font-medium",
          sub && tone === "default" ? "text-text-secondary" : ROW_TONE[tone],
        )}
      >
        {value}
      </dd>
    </div>
  );
}

const TONE_TEXT = {
  success: "text-success-fg",
  warning: "text-warning-fg",
  danger: "text-danger-fg",
  neutral: "text-text-primary",
} as const;

type Translate = Awaited<ReturnType<typeof getTranslations>>;

/** Every change happens while the session is live, where ABSENT reads "Not arrived" (T5). */
function liveStatus(status: AttendanceStatus): AttendanceStatus | "NOT_ARRIVED" {
  return status === "ABSENT" ? "NOT_ARRIVED" : status;
}

/**
 * One line of a student's "Changes during session" timeline (T5): checked in
 * → paid → payment voided/refunded (amount, reason) → reset to not checked in
 * → checked in again → paid.
 */
function ChangeLogLine({
  event,
  afterReversal,
  t,
  tAttendance,
  locale,
  timeZone,
}: {
  event: ReceiptChangeEvent;
  /** A reset whose cause — the void/refund line — is the line just above it. */
  afterReversal: boolean;
  t: Translate;
  tAttendance: Translate;
  locale: string;
  timeZone: string;
}) {
  const time = formatDateTime(event.at, locale, timeZone);
  const by = event.kind === "checkIn" ? null : (event.byName ?? t("unknownActor"));

  let label: string;
  let reason: string | null = null;
  let tone = "text-text-primary";
  switch (event.kind) {
    case "checkIn":
      label = t("logCheckedIn", { status: tAttendance(event.status) });
      break;
    case "payment":
      label = t("logPaid", { amount: formatMoney(event.amount, locale) });
      break;
    case "reversal":
      label = t(event.reversal === "void" ? "logVoided" : "logRefunded", {
        amount: formatMoney(event.amount, locale),
      });
      reason = event.reason;
      if (event.reversal === "void") tone = "text-danger-fg";
      break;
    case "change":
      label =
        event.toStatus === "ABSENT" && afterReversal
          ? t("logReset")
          : event.fromStatus === "ABSENT"
            ? t("logCheckedInAgain", { status: tAttendance(event.toStatus) })
            : t("changeStatus", {
                from: tAttendance(liveStatus(event.fromStatus)),
                to: tAttendance(liveStatus(event.toStatus)),
              });
      reason = event.reason;
      break;
  }

  return (
    <>
      <span className={`inline-flex items-center gap-1 font-medium ${tone}`}>
        {event.kind === "reversal" ? (
          event.reversal === "void" ? (
            <Ban className="size-3 shrink-0" aria-hidden />
          ) : (
            <Undo2 className="size-3 shrink-0" aria-hidden />
          )
        ) : null}
        {label}
      </span>
      <span className="text-xs text-text-muted">{by ? t("changeMeta", { time, name: by }) : time}</span>
      {reason ? <span className="text-xs break-words text-text-secondary">{t("changeReason", { reason })}</span> : null}
    </>
  );
}

function Count({
  label,
  value,
  tone,
  locale,
}: {
  label: string;
  value: number;
  tone: keyof typeof TONE_TEXT;
  locale: string;
}) {
  return (
    // A zero takes no status colour — an Arabic zero is a dot, and a red or
    // amber dot read as a status, not a count (DES, docs/04 §14.7).
    <div className="flex flex-col items-center gap-1 rounded-lg bg-surface-subtle py-2">
      <span className={`text-xl font-bold tabular-nums ${value === 0 ? "text-text-secondary" : TONE_TEXT[tone]}`}>
        {formatNumber(value, locale)}
      </span>
      <span className="text-xs text-text-secondary">{label}</span>
    </div>
  );
}
