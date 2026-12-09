"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Ban, BookOpen, LogIn, Undo2, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  recordPaymentAction,
  refundPaymentAction,
  setAttendanceAction,
  voidPaymentAction,
} from "@/app/[locale]/(center)/sessions/actions";
import {
  AttendanceControl,
  type AttendanceStatusValue,
} from "@/components/center/attendance-control";
import {
  PaymentMethodSelector,
  type PaymentMethodOption,
} from "@/components/center/payment-method-selector";
import {
  PaymentDiscountControl,
  type PaymentDiscountSetup,
} from "@/components/center/payment-discount-control";
import {
  useWorkbookOutcomeText,
  WorkbookPurchaseRows,
  type WorkbookOffer,
} from "@/components/center/workbook-purchase-rows";
import { VoidSaleButton } from "@/app/[locale]/(center)/workbooks/workbook-dialogs";
import { SoldCodesList } from "@/components/center/sold-codes";
import { FormMessage } from "@/components/shared/form-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRequestCheckIn } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { formatMoney, formatNumber } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { useGuardedActionState } from "@/lib/ui/action-feedback";

const STATUS_VARIANT = { PRESENT: "success", LATE: "warning", ABSENT: "danger" } as const;

export type RosterRowData = {
  studentProfileId: string;
  attendeeId: string | null;
  name: string;
  studentCode: string;
  isDropIn: boolean;
  /** F6 — this drop-in's check-in fulfilled an online booking: "Booked" instead of Drop-in. */
  booked?: boolean;
  /** On the class's active enrolments — what the confirm panel's Enrolled / Drop-in badge shows. */
  enrolled: boolean;
  /** A short-lived signed URL for the confirm panel; only an unmarked row carries one. */
  photoUrl: string | null;
  status: AttendanceStatusValue | null;
  /**
   * T5 — an ABSENT row that reads "Not arrived" (lib/attendance-rules.ts):
   * any ABSENT row on a live session (a void or refund reset it, or it was
   * corrected to Absent), and a drop-in's once closed. Never shown as Absent.
   */
  notArrived: boolean;
  /** `methodLabel` is the payment's frozen `methodLabelSnapshot` (R1), never the live name. */
  payment: {
    id: string;
    amount: number;
    methodLabel: string;
    refunded: boolean;
    /** Y11 — piastres taken off the price (0 = none); the row shows a green Discount badge. */
    discount: number;
  } | null;
  consecutiveAbsences: number;
  /** Y14 — this student's non-voided workbook sales at this session: the book badge and their Void. */
  workbooks: { saleId: string; title: string; quantity: number; amount: number }[];
};

/**
 * The session roster (spec §4.1 item 7): every actively-enrolled student
 * (marked or not) plus any drop-ins. An unmarked row gets a **Check in**
 * button that opens reception's confirm panel (T2: confirm, then write — the
 * button itself calls no Server Action; the panel's confirm is the one write,
 * attendance and payment together). The server decides Present or Late from
 * the clock (R2), there is no status picker. A marked row gets the Attendance control for
 * corrections while the session is live, and, once PRESENT/LATE, the money —
 * record a payment, void one already recorded, or (M14) refund one.
 *
 * T5 — a void or refund on a live session resets the student to **Not
 * arrived** (ABSENT underneath, never shown as Absent). That row gets **Check
 * in** again (the same confirm panel: the server decides Present or Late, and
 * the panel records a new payment) and, for `attendance.correct`, a
 * Present / Late correction; who was voided or refunded, and why, is in the
 * receipt's change log.
 *
 * Switching a paid student to Absent voids their payment (R2). The row says
 * so in plain words before anyone clicks, and the click opens a
 * confirmation dialog instead of submitting straight away. Its reason is
 * **required** (SEC-2b, D-13): the void is refused without one, here and on
 * the server.
 *
 * `canRecord`/`canCorrect`/`canRecordPayment`/`canVoid`/`canRefund` only
 * hide controls; the server actions re-check every permission (docs/02 §6).
 * `readOnly` — cancelled, rescheduled (M15) or closed (R2) — renders no
 * attendance or payment control at all.
 *
 * Y11 (D-Y11): **Record payment** carries the discount line (the session's
 * discount pre-filled, or this student's own — `PaymentDiscountControl`), and a
 * paid row with a discount shows a green **Discount** badge whose accessible
 * name carries the amount.
 *
 * Y14 (D-Y14): **Record payment** carries the "Bought <title>" rows
 * (`WorkbookPurchaseRows`, `workbook.sell`), sold on the payment's own
 * transaction; a student who bought a workbook here shows a **book badge**,
 * and each of their sales is listed on the row with its own **Void**
 * (`workbook.sell`, Y13's void — a separate record: voiding the payment never
 * voids it, and the void help says so).
 */
export function SessionRoster({
  sessionId,
  rows,
  canRecord,
  canCorrect,
  canRecordPayment,
  canVoid,
  canRefund,
  paymentMethods,
  readOnly = false,
  discount,
  workbookOffers = [],
  canVoidWorkbook = false,
}: {
  sessionId: string;
  rows: RosterRowData[];
  canRecord: boolean;
  canCorrect: boolean;
  canRecordPayment: boolean;
  canVoid: boolean;
  canRefund: boolean;
  /** The centre's active methods (R1), oldest first. */
  paymentMethods: PaymentMethodOption[];
  /** Cancelled, already-rescheduled (M15) or closed (R2) — no attendance/payment control renders. */
  readOnly?: boolean;
  /** Y11 — the discount line of Record payment (absent: a free session). */
  discount?: PaymentDiscountSetup;
  /** Y14 — the "Bought" rows of Record payment (empty without workbook.sell). */
  workbookOffers?: WorkbookOffer[];
  /** Y14 — `workbook.sell` on a session that is still open: a sale's Void on its row. */
  canVoidWorkbook?: boolean;
}) {
  const t = useTranslations("Sessions.roster");

  if (rows.length === 0) {
    return <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />;
  }

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <AttendeeRow
          key={row.studentProfileId}
          sessionId={sessionId}
          row={row}
          canRecord={canRecord}
          canCorrect={canCorrect}
          canRecordPayment={canRecordPayment}
          canVoid={canVoid}
          canRefund={canRefund}
          paymentMethods={paymentMethods}
          readOnly={readOnly}
          discount={discount}
          workbookOffers={workbookOffers}
          canVoidWorkbook={canVoidWorkbook && !readOnly}
        />
      ))}
    </ul>
  );
}

function AttendeeRow({
  sessionId,
  row,
  canRecord,
  canCorrect,
  canRecordPayment,
  canVoid,
  canRefund,
  paymentMethods,
  readOnly,
  discount,
  workbookOffers,
  canVoidWorkbook,
}: {
  sessionId: string;
  row: RosterRowData;
  canRecord: boolean;
  canCorrect: boolean;
  canRecordPayment: boolean;
  canVoid: boolean;
  canRefund: boolean;
  paymentMethods: PaymentMethodOption[];
  readOnly: boolean;
  discount?: PaymentDiscountSetup;
  workbookOffers: WorkbookOffer[];
  canVoidWorkbook: boolean;
}) {
  const t = useTranslations("Sessions.roster");
  const tDiscounts = useTranslations("Discounts");
  const tWorkbooks = useTranslations("Workbooks.checkIn");
  const workbookText = useWorkbookOutcomeText();
  const tErrors = useTranslations("Sessions.errors");
  const tAttendance = useTranslations("Sessions.attendance");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();

  const [absentConfirmOpen, setAbsentConfirmOpen] = useState(false);
  const [attendanceState, attendanceFormAction, attendancePending] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await setAttendanceAction(previous, formData);
      // The void-on-absent dialog closes once the change has landed.
      if (next.status) setAbsentConfirmOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );
  const requestCheckIn = useRequestCheckIn();
  const [paymentState, paymentFormAction] = useGuardedActionState(
    recordPaymentAction,
    IDLE_SESSION_STATE,
  );
  // Y11 — the session's discount changed since the page loaded: fetch the current one.
  const router = useRouter();
  useEffect(() => {
    // Y14 — likewise a workbook whose price moved or that is no longer offered.
    if (paymentState.error === "sessionDiscountChanged" || paymentState.error?.startsWith("workbook.")) router.refresh();
  }, [paymentState, router]);
  const paymentWorkbooks = workbookText(paymentState);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidState, voidFormAction] = useGuardedActionState(
    voidPaymentAction,
    IDLE_SESSION_STATE,
  );
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundState, refundFormAction] = useGuardedActionState(
    refundPaymentAction,
    IDLE_SESSION_STATE,
  );

  const alreadyMarked = row.status !== null;
  const payable = row.status === "PRESENT" || row.status === "LATE";
  // An active payment a switch to Absent would void (R2) — a refunded one
  // already went back in cash and is left alone.
  const voidableOnAbsent = Boolean(row.payment && !row.payment.refunded);

  // Y11 — a discounted payment's green badge; the amount is in its accessible name.
  const discountBadge =
    row.payment && row.payment.discount > 0 ? (
      <Badge
        variant="success"
        className="ms-2"
        aria-label={tDiscounts("badgeLabel", { amount: formatMoney(row.payment.discount, locale) })}
      >
        {tDiscounts("badge")}
      </Badge>
    ) : null;

  const hiddenRowFields = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="studentProfileId" value={row.studentProfileId} />
    </>
  );

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link
            href={ROUTES.centerStudent(row.studentProfileId)}
            className="truncate rounded-sm text-sm font-medium text-brand focus-ring hover:underline"
          >
            {row.name}
          </Link>
          <p className="flex items-center gap-2 text-xs text-text-secondary">
            <Ltr>{row.studentCode}</Ltr>
            {row.isDropIn ? (
              <Badge variant="info">{row.booked ? t("booked") : t("dropIn")}</Badge>
            ) : null}
            {/* Y14 — bought a workbook here; the titles are in its accessible name. */}
            {row.workbooks.length > 0 ? (
              <Badge
                variant="neutral"
                aria-label={tWorkbooks("badgeLabel", {
                  titles: row.workbooks.map((sale) => sale.title).join(tWorkbooks("listSeparator")),
                })}
              >
                <BookOpen className="size-3" aria-hidden />
                {tWorkbooks("badge")}
              </Badge>
            ) : null}
          </p>
        </div>
      </div>

      {row.consecutiveAbsences >= 2 ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning-fg">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("consecutiveAbsentAlert", { count: row.consecutiveAbsences })}
        </p>
      ) : null}

      {readOnly || (!alreadyMarked && !canRecord) || (row.notArrived && !canRecord) ? (
        // Present / late / absent keep their colours on a closed roster too
        // (they had all been grey) — docs/04 §2. "Not arrived" is neutral.
        <Badge variant={row.status && !row.notArrived ? STATUS_VARIANT[row.status] : "neutral"}>
          {row.notArrived ? tAttendance("NOT_ARRIVED") : row.status ? tAttendance(row.status) : t("unmarked")}
        </Badge>
      ) : !alreadyMarked || row.notArrived ? (
        <div className="flex flex-col gap-2">
          {row.notArrived ? (
            <Badge variant="neutral" className="self-start">
              {tAttendance("NOT_ARRIVED")}
            </Badge>
          ) : null}
          {canRecord ? (
            // Opens the confirm panel; nothing is written until its confirm button.
            <Button
              type="button"
              className="h-11 w-full px-4 sm:w-auto sm:self-start"
              onClick={() =>
                requestCheckIn({
                  id: row.studentProfileId,
                  name: row.name,
                  code: row.studentCode,
                  photoUrl: row.photoUrl,
                  enrolled: row.enrolled,
                })
              }
            >
              <LogIn className="size-4" aria-hidden />
              {t("checkIn")}
            </Button>
          ) : null}
          {/* U2 — a Not-arrived row offers only Check in, which records the
              payment. The old "correct the mark — they were here all along"
              shortcut marked them present without one; corrections stay on
              checked-in rows (Present ↔ Late), below. */}
        </div>
      ) : (
        <>
          <AttendanceControl
            formAction={attendanceFormAction}
            value={row.status}
            pending={attendancePending || !canCorrect}
            hiddenFields={hiddenRowFields}
            interceptStatus={voidableOnAbsent && canVoid ? "ABSENT" : undefined}
            onIntercept={() => setAbsentConfirmOpen(true)}
          />
          {voidableOnAbsent && canCorrect ? (
            <p className="text-xs text-text-muted">{t("paidAbsentNote")}</p>
          ) : null}
          {attendanceState.error && !absentConfirmOpen ? (
            <FormMessage>{tErrors(attendanceState.error)}</FormMessage>
          ) : null}
          {row.payment && voidableOnAbsent ? (
            <Dialog open={absentConfirmOpen} onOpenChange={setAbsentConfirmOpen}>
              <DialogContent>
                <form action={attendanceFormAction} className="flex flex-1 flex-col">
                  {hiddenRowFields}
                  <input type="hidden" name="status" value="ABSENT" />
                  <input type="hidden" name="confirmVoid" value="true" />
                  <DialogHeader>
                    <DialogTitle>{t("voidDialog.title", { name: row.name })}</DialogTitle>
                    <DialogDescription>
                      {t("voidDialog.body", {
                        name: row.name,
                        amount: formatMoney(row.payment.amount, locale),
                      })}
                    </DialogDescription>
                  </DialogHeader>
                  <DialogBody className="flex flex-col gap-2">
                    {row.workbooks.length > 0 ? (
                      <p className="text-xs text-text-secondary">{t("voidKeepsWorkbooks")}</p>
                    ) : null}
                    <Label htmlFor={`absent-reason-${row.studentProfileId}`}>
                      {t("voidDialog.reasonLabel")}
                    </Label>
                    <Input
                      id={`absent-reason-${row.studentProfileId}`}
                      name="reason"
                      required
                      maxLength={200}
                      placeholder={t("voidDialog.reasonPlaceholder")}
                      aria-invalid={attendanceState.fieldErrors?.reason ? true : undefined}
                    />
                    {attendanceState.fieldErrors?.reason ? (
                      <FormMessage>{tErrors(attendanceState.fieldErrors.reason)}</FormMessage>
                    ) : null}
                    {attendanceState.error ? (
                      <FormMessage>{tErrors(attendanceState.error)}</FormMessage>
                    ) : null}
                  </DialogBody>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 px-4"
                      onClick={() => setAbsentConfirmOpen(false)}
                    >
                      {t("voidDialog.cancel")}
                    </Button>
                    <SubmitButton variant="destructive">{t("voidDialog.confirm")}</SubmitButton>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          ) : null}
        </>
      )}

      {readOnly ? (
        row.payment ? (
          <p className="text-sm font-medium text-success-fg">
            {t("paid", {
              amount: formatMoney(row.payment.amount, locale),
              method: row.payment.methodLabel,
            })}
            {discountBadge}
            {row.payment.refunded ? (
              <Badge variant="neutral" className="ms-2">
                {t("refunded")}
              </Badge>
            ) : null}
          </p>
        ) : null
      ) : payable ? (
        row.payment ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-success-bg px-3 py-2">
            <p className="text-sm font-medium text-success-fg">
              {t("paid", {
                amount: formatMoney(row.payment.amount, locale),
                method: row.payment.methodLabel,
              })}
              {discountBadge}
              {/* A refund is not "upcoming": no status blue (docs/04 §11.9). */}
              {row.payment.refunded ? (
                <Badge variant="neutral" className="ms-2">
                  {t("refunded")}
                </Badge>
              ) : null}
            </p>
            {row.payment.refunded ? null : (
              <div className="flex flex-wrap items-center gap-2">
                {canVoid ? (
                  voidOpen ? (
                    <form
                      action={voidFormAction}
                      className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap"
                    >
                      {/* U2 — what this does, before the reason is typed. */}
                      <div id={`${row.studentProfileId}-void-help`} className="flex basis-full flex-col gap-1 text-xs text-text-secondary">
                        <p>{t("voidHelp")}</p>
                        <p>{t("reversalResets")}</p>
                        {/* Y14 — separate records: the workbook sale stays. */}
                        {row.workbooks.length > 0 ? <p>{t("voidKeepsWorkbooks")}</p> : null}
                      </div>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="paymentId" value={row.payment.id} />
                      <Input
                        type="text"
                        name="reason"
                        required
                        maxLength={200}
                        autoFocus
                        autoComplete="off"
                        // A labelled field (it had been a bare input with a placeholder).
                        aria-label={t("voidReasonPlaceholder")}
                        aria-describedby={`${row.studentProfileId}-void-help`}
                        placeholder={t("voidReasonPlaceholder")}
                        className="min-w-0 flex-1"
                      />
                      <SubmitButton variant="destructive">
                        {t("confirmVoid")}
                      </SubmitButton>
                      <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setVoidOpen(false)}>
                        {tCommon("cancel")}
                      </Button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setVoidOpen(true)}
                      // 44px — the hardest-to-undo money verbs on the screen.
                      className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-danger-fg transition-ui focus-ring hover:bg-danger-bg"
                    >
                      <Ban className="size-4" aria-hidden />
                      {t("void")}
                    </button>
                  )
                ) : null}
                {canRefund ? (
                  refundOpen ? (
                    <form
                      action={refundFormAction}
                      className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap"
                    >
                      {/* U2 — what this does, before the reason is typed. */}
                      <div id={`${row.studentProfileId}-refund-help`} className="flex basis-full flex-col gap-1 text-xs text-text-secondary">
                        <p>{t("refundHelp")}</p>
                        <p>{t("reversalResets")}</p>
                      </div>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="paymentId" value={row.payment.id} />
                      <Input
                        type="text"
                        name="reason"
                        required
                        maxLength={200}
                        autoFocus
                        autoComplete="off"
                        // A labelled field (it had been a bare input with a placeholder).
                        aria-label={t("refundReasonPlaceholder")}
                        aria-describedby={`${row.studentProfileId}-refund-help`}
                        placeholder={t("refundReasonPlaceholder")}
                        className="min-w-0 flex-1"
                      />
                      <SubmitButton variant="destructive">
                        {t("confirmRefund")}
                      </SubmitButton>
                      <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setRefundOpen(false)}>
                        {tCommon("cancel")}
                      </Button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRefundOpen(true)}
                      className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary"
                    >
                      <Undo2 className="size-4" aria-hidden />
                      {t("refund")}
                    </button>
                  )
                ) : null}
              </div>
            )}
          </div>
        ) : canRecordPayment ? (
          <form
            action={paymentFormAction}
            className="flex flex-col gap-2 border-t border-border-subtle pt-3"
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="sessionAttendeeId" value={row.attendeeId ?? ""} />
            <PaymentMethodSelector methods={paymentMethods} />
            {discount ? <PaymentDiscountControl setup={discount} /> : null}
            {workbookOffers.length > 0 ? (
              <WorkbookPurchaseRows
                offers={workbookOffers}
                idPrefix={`roster-${row.studentProfileId}`}
                buyerId={row.studentProfileId}
              />
            ) : null}
            {/* Recording the payment is the row's next step: the primary. */}
            <SubmitButton className="w-full sm:w-auto sm:self-start">
              {t("recordPayment")}
            </SubmitButton>
          </form>
        ) : null
      ) : null}
      {paymentState.error ? (
        <FormMessage>{tErrors(paymentState.error)}</FormMessage>
      ) : null}
      {paymentWorkbooks.outOfStock.map((line) => (
        <FormMessage key={line} tone="warning">
          {line}
        </FormMessage>
      ))}
      {/* Z7 (D-Z07 item 5) — each code sold with this payment. */}
      <SoldCodesList groups={paymentWorkbooks.codes} />

      {/* Y14 — the workbooks this student bought here, each voided on its own. */}
      {row.workbooks.length > 0 ? (
        <ul className="flex flex-col gap-1 border-t border-border-subtle pt-2">
          {row.workbooks.map((sale) => (
            <li key={sale.saleId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
              <span className="flex min-w-0 items-center gap-1.5 text-text-primary">
                <BookOpen className="size-4 shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 break-words">
                  {tWorkbooks("rosterLine", {
                    title: sale.title,
                    quantity: formatNumber(sale.quantity, locale),
                    amount: formatMoney(sale.amount, locale),
                  })}
                </span>
              </span>
              {canVoidWorkbook ? <VoidSaleButton saleId={sale.saleId} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {voidState.error ? <FormMessage>{tErrors(voidState.error)}</FormMessage> : null}
      {refundState.error ? <FormMessage>{tErrors(refundState.error)}</FormMessage> : null}
    </li>
  );
}
