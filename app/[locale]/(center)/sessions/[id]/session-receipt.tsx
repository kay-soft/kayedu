import { getTranslations } from "next-intl/server";
import { BadgePercent, Ban, BookOpen, CircleAlert, Gift, Undo2 } from "lucide-react";

import type { AttendanceStatus } from "@prisma/client";

import type {
  ReceiptChange,
  ReceiptChangeEvent,
  ReceiptClosure,
  ReceiptDiscount,
  ReceiptRefund,
  ReceiptUnpaid,
  ReceiptVoid,
  ReceiptWorkbooks,
} from "@/app/[locale]/(center)/sessions/[id]/receipt-data";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import type { SessionReceiptTotals } from "@/lib/db/payments";

/**
 * Session receipt (docs/04-design-system.md §5 "Receipt / money summary"):
 * bordered panel, right-aligned figures, label→value rows, with attendance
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
 * at 0. Each section is absent when empty. The printed receipt renders the
 * same data (`components/shared/session-print-sheet.tsx`), loaded through the
 * same `loadSessionReceiptView`.
 *
 * Y11 (D-Y11 item 8): with any discount, the totals read **Gross** (the full
 * prices), the discounts **borne by the branch** and **by the teacher**, then
 * Collected and the shares (already net); a **Discounts** section lists each
 * discounted payment — price, discount, who bore it, collected. A receipt
 * with no discount reads exactly as before.
 *
 * Y14 (D-Y14 item 4): a **Workbooks** section — who bought what at this
 * session (copies, amount; a voided sale marked), then its own totals:
 * collected, and (with `center.profit.view`, like the attendance shares) the
 * branch and teacher share — kept apart from the attendance money above,
 * which it never changes. Absent when nothing was sold here. The teacher's
 * sheet does not pass it (they have their own Workbooks page).
 */
export async function SessionReceipt({
  totals,
  showProfit,
  locale,
  timeZone,
  closure = null,
  changes = [],
  voids = [],
  refunds = [],
  unpaid = [],
  discounts = [],
  workbooks,
  showOpenNote = false,
  teacherView = false,
}: {
  totals: SessionReceiptTotals;
  showProfit: boolean;
  locale: string;
  timeZone: string;
  closure?: ReceiptClosure;
  changes?: ReceiptChange[];
  voids?: ReceiptVoid[];
  refunds?: ReceiptRefund[];
  unpaid?: ReceiptUnpaid[];
  /** Y11 — every non-voided discounted payment. */
  discounts?: ReceiptDiscount[];
  /** Y14 — the workbooks sold at this session (absent: no Workbooks section). */
  workbooks?: ReceiptWorkbooks;
  /** Y11 — the teacher's own view: their discounts read "Discounts you bore". */
  teacherView?: boolean;
  /** Say plainly that an un-closed session's figures can still change. */
  showOpenNote?: boolean;
}) {
  const t = await getTranslations("Sessions.receipt");
  const tAttendance = await getTranslations("Sessions.attendance");

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      {totals.zeroPriced ? (
        <p className="mb-3 inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-fg">
          <Gift className="size-3" aria-hidden />
          {t("zeroPriced")}
        </p>
      ) : null}
      <dl className="flex flex-col gap-2 text-sm">
        {totals.discountCount > 0 ? (
          <>
            <Row label={t("gross")} value={formatMoney(totals.gross, locale)} />
            {totals.discountCenter > 0 ? (
              <Row label={t("discountsBranch")} value={formatMoney(-totals.discountCenter, locale)} tone="success" />
            ) : null}
            {totals.discountTeacher > 0 ? (
              <Row
                label={teacherView ? t("discountsYouBore") : t("discountsTeacher")}
                value={formatMoney(-totals.discountTeacher, locale)}
                tone="success"
              />
            ) : null}
          </>
        ) : null}
        <Row label={t("collected")} value={formatMoney(totals.collected, locale)} />
        {showProfit ? (
          <>
            <Row label={t("centerShare")} value={formatMoney(totals.centerShare, locale)} />
            <Row label={t("teacherShare")} value={formatMoney(totals.teacherShare, locale)} />
          </>
        ) : null}
        <Row label={t("paidCount")} value={formatNumber(totals.paidCount, locale)} />
        {totals.refundedCount > 0 ? (
          <Row
            label={t("refundedLine", { count: totals.refundedCount })}
            value={formatMoney(-totals.refundedAmount, locale)}
          />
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

      {workbooks && workbooks.lines.length > 0 ? (
        <section className="mt-4 border-t border-border-subtle pt-4">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-text-primary">
            <BookOpen className="size-4 text-text-secondary" aria-hidden />
            {t("workbooksTitle")}
          </h3>
          <p className="mt-1 text-xs text-text-muted">{t("workbooksApart")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {workbooks.lines.map((line) => (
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
                  {line.centerPart > 0 && line.teacherPart > 0
                    ? t("discountBorneSplit", {
                        branch: formatMoney(line.centerPart, locale),
                        teacher: formatMoney(line.teacherPart, locale),
                      })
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
}: {
  label: string;
  value: string;
  tone?: keyof typeof ROW_TONE;
}) {
  return (
    // U2 — both sides may shrink and wrap: the receipt sits in a Card, whose
    // `overflow-hidden` cut off a long closing line or label instead.
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 break-words text-text-secondary">{label}</dt>
      <dd className={`min-w-0 break-words text-end font-medium tabular-nums ${ROW_TONE[tone]}`}>{value}</dd>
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
    // amber dot read as a status, not a count (DES, docs/04 §14.7). Printed,
    // the tile keeps an edge (background tints are dropped by most printers).
    <div className="flex flex-col items-center gap-1 rounded-lg bg-surface-subtle py-2 print:border print:border-border">
      <span className={`text-xl font-bold tabular-nums ${value === 0 ? "text-text-secondary" : TONE_TEXT[tone]}`}>
        {formatNumber(value, locale)}
      </span>
      <span className="text-xs text-text-secondary">{label}</span>
    </div>
  );
}
