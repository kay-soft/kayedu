"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssessmentType } from "@prisma/client";
import { AlertTriangle, ArrowLeftRight, Ban, BookOpen, Check, LogIn, MoreVertical, Search, Undo2, Users, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  recordPaymentAction,
  refundPaymentAction,
  setAttendanceAction,
  voidPaymentAction,
} from "@/app/[locale]/(center)/sessions/actions";
import {
  ATTENDANCE_STATUS_ORDER,
  ATTENDANCE_STATUS_TINT,
  type AttendanceStatusValue,
} from "@/components/center/attendance-control";
import { ChangeMethodDialog, hasOtherMethod } from "@/components/center/change-method";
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
import { VoidSaleButton } from "@/components/workbooks/workbook-dialogs";
import { PrivateStudentBadge } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { MethodCorrections } from "@/components/shared/method-corrections";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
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
import { Popover, PopoverContent, PopoverTrigger, popoverItemClass } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useRequestCheckIn } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { formatMoney, formatNumber } from "@/lib/format";
import type { CorrectableRow, RowMethod } from "@/lib/method-correction";
import { ROUTES } from "@/lib/routes";
import { groupPurchases } from "@/lib/session-receipt";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useMoneyRowLink, type MoneyRowAction } from "@/lib/ui/use-money-row-link";
import { usePulseOnChange } from "@/lib/ui/use-pulse-on-change";
import { matchesPerson } from "@/lib/search";
import type { StudentFacts } from "@/lib/student-facts";

const STATUS_VARIANT = { PRESENT: "success", LATE: "warning", ABSENT: "danger" } as const;

export type RosterRowData = {
  studentProfileId: string;
  attendeeId: string | null;
  name: string;
  /** The name in the other language — found by, never shown. */
  altName: string;
  studentCode: string;
  /** ADD6: a teacher's private student: whose. The branch has no contact for them. */
  privateOf?: string[];
  isDropIn: boolean;
  /** F6 — this drop-in's check-in fulfilled an online booking: "Booked" instead of Drop-in. */
  booked?: boolean;
  /** On the class's active enrolments — what the confirm panel's Enrolled / Drop-in badge shows. */
  enrolled: boolean;
  /** A short-lived signed URL for the confirm panel; only an unmarked row carries one. */
  /** AA9 (T1): grade, system, phone, account link — set on rows that can still be checked in. */
  facts: StudentFacts | null;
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
    /** BUG1B — what the method was before, and the way to change it. */
    method: RowMethod;
  } | null;
  consecutiveAbsences: number;
  /** ADD5 (D-ADD5-8): came, and was not let in: what it was about. Null when they came in, or never came. */
  notLetIn: AssessmentType | null;
  /** Y14 — this student's non-voided workbook sales at this session: the book badge and their Void. */
  workbooks: { saleId: string; workbookId: string; title: string; unitPrice: number; quantity: number; amount: number; method: RowMethod }[];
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
 * attendance or payment control, but one: **Change payment method** (BUG1B,
 * D-BUG1B), which changes no amount and stays in the row's menu for its payment
 * and each of its workbook sales.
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
 *
 * Z15 (D-Z15): each student is a compact card in a 1 / 2 / 3-column grid (see
 * `AttendeeRow`); Record payment, Void and Refund are dialogs opened from the
 * card's menu, and a "Find on this roster" box filters the cards. Same actions,
 * same Server Actions, same permission props.
 *
 * AA6 (T17): a link to `#void-<student>` or `#refund-<student>` — a move
 * refused because students have paid lists them — brings that card into view and
 * opens its dialog (`useMoneyRowLink`).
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
  canContact,
  timeZone,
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
  /** ADD3 — `student.manage`, which shows a student's phone: a Contact button on every card. */
  canContact: boolean;
  /** The session's, for when a method was corrected. */
  timeZone: string;
}) {
  const t = useTranslations("Sessions.roster");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  // A link to one student's card must find it on the page.
  useEffect(() => {
    const showEveryone = () => setQuery("");
    window.addEventListener("hashchange", showEveryone);
    return () => window.removeEventListener("hashchange", showEveryone);
  }, []);

  if (rows.length === 0) {
    return <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />;
  }

  // Z15 — "Find on this roster": a name or a code, on the rows already here
  // (no request). AA14: by the one person search.
  const shown = rows.filter((row) => matchesPerson(query, { names: [row.name, row.altName], codes: [row.studentCode] }));
  const searchable = rows.length > FIND_FROM;

  return (
    <div className="flex flex-col gap-3">
      {searchable ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("findLabel")}
              placeholder={t("findLabel")}
              autoComplete="off"
              className="ps-9"
            />
          </div>
          {query.trim() ? (
            <p role="status" className="text-xs text-text-muted">
              {t("findCount", { shown: formatNumber(shown.length, locale), total: formatNumber(rows.length, locale) })}
            </p>
          ) : null}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <p role="status" className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-text-muted">
          {t("noMatches")}
        </p>
      ) : (
        // 1 column on a phone, 2 from `md`, 3 from `xl` (docs/04 §15 "The roster card").
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 3xl:grid-cols-5 4xl:grid-cols-6">
          {shown.map((row) => (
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
              canContact={canContact}
              timeZone={timeZone}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The roster gets a "Find on this roster" box once it is longer than this. */
const FIND_FROM = 5;

/**
 * One student on the roster, as a compact card (Z15, D-Z15, docs/04 §15): the
 * name on one line (truncated, the full name in its tooltip), the code, the
 * attendance badge and the payment state, and the row's actions at the end —
 * **Check in** while they have not arrived, otherwise a `⋯` menu (Present /
 * Late / Absent, Record payment, Void, Refund). Record payment, Void and
 * Refund each open a dialog with the same fields and the same Server Action as
 * the inline forms they replace.
 */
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
  canContact,
  timeZone,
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
  canContact: boolean;
  timeZone: string;
}) {
  const t = useTranslations("Sessions.roster");
  const tDiscounts = useTranslations("Discounts");
  const tWorkbooks = useTranslations("Workbooks.checkIn");
  const workbookText = useWorkbookOutcomeText();
  const tErrors = useTranslations("Sessions.errors");
  const tPaidWith = useTranslations("PaidWith");
  const tAttendance = useTranslations("Sessions.attendance");
  const tCommon = useTranslations("Settings.common");
  const tMethod = useTranslations("MethodCorrection");
  const locale = useLocale();

  const [menuOpen, setMenuOpen] = useState(false);
  const [absentConfirmOpen, setAbsentConfirmOpen] = useState(false);
  const [attendanceState, attendanceFormAction, attendancePending] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await setAttendanceAction(previous, formData);
      // The menu and the void-on-absent dialog close once the change has landed.
      setMenuOpen(false);
      if (next.status) setAbsentConfirmOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(attendanceState, { success: () => tToast("attendanceSaved") });
  const requestCheckIn = useRequestCheckIn();
  const [recordOpen, setRecordOpen] = useState(false);
  const [paymentState, paymentFormAction, paymentPending] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await recordPaymentAction(previous, formData);
      if (!next.error) setRecordOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );
  useActionFeedback(paymentState, {
    success: (_status, answer) => [tToast("paymentRecorded"), workbookText(answer).sold].filter(Boolean).join(" "),
  });
  // Y11 — the session's discount changed since the page loaded: fetch the current one.
  const router = useRouter();
  useEffect(() => {
    // Y14 — likewise a workbook whose price moved or that is no longer offered.
    if (paymentState.error === "sessionDiscountChanged" || paymentState.error?.startsWith("workbook.")) router.refresh();
  }, [paymentState, router]);
  const paymentWorkbooks = workbookText(paymentState);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidState, voidFormAction, voidPending] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await voidPaymentAction(previous, formData);
      if (!next.error) setVoidOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );
  useActionFeedback(voidState, { success: () => tToast("paymentVoided") });
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundState, refundFormAction, refundPending] = useGuardedActionState(
    async (previous: SessionActionState, formData: FormData) => {
      const next = await refundPaymentAction(previous, formData);
      if (!next.error) setRefundOpen(false);
      return next;
    },
    IDLE_SESSION_STATE,
  );
  useActionFeedback(refundState, { success: () => tToast("paymentRefunded") });

  // BUG1B — the row's payment and its workbook sales whose method can be changed, closed session or not.
  const changeable = [
    ...(row.payment ? [{ method: row.payment.method, title: null }] : []),
    ...row.workbooks.map((sale) => ({ method: sale.method, title: sale.title })),
  ].flatMap(({ method, title }) => (method.change && hasOtherMethod(method.change, paymentMethods) ? [{ row: method.change, title }] : []));
  const [changing, setChanging] = useState<{ row: CorrectableRow; title: string | null } | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);

  const cardRef = useRef<HTMLLIElement>(null);
  const openMoneyDialog = useCallback(
    (action: MoneyRowAction) => (action === "void" ? setVoidOpen(true) : setRefundOpen(true)),
    [setVoidOpen, setRefundOpen],
  );
  useMoneyRowLink(row.studentProfileId, cardRef, openMoneyDialog);

  const alreadyMarked = row.status !== null;
  const payable = row.status === "PRESENT" || row.status === "LATE";
  // An active payment a switch to Absent would void (R2) — a refunded one
  // already went back in cash and is left alone.
  const voidableOnAbsent = Boolean(row.payment && !row.payment.refunded);

  // What the row's end edge holds: Check in while they have not arrived (T5: a
  // voided or refunded row is "Not arrived" again), the menu once they have, nothing on a closed roster.
  const showCheckIn = !readOnly && canRecord && (!alreadyMarked || row.notArrived);
  const showActions = !readOnly && alreadyMarked && !row.notArrived;
  const showMenu = showActions || changeable.length > 0;
  // Z16 (D-Z16 item 2): the card pulses once the moment its student is checked in.
  const pulse = usePulseOnChange(alreadyMarked && !row.notArrived ? "in" : null);

  // Y11 — a discounted payment's green badge; the amount is in its accessible name.
  const discountBadge =
    row.payment && row.payment.discount > 0 ? (
      <Badge
        variant="success"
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

  // Present = green, late = amber, absent = red; "Not arrived" and "Not marked" are neutral (docs/04 §2).
  const statusBadge = (
    <Badge variant={row.status && !row.notArrived ? STATUS_VARIANT[row.status] : "neutral"}>
      {row.notArrived ? tAttendance("NOT_ARRIVED") : row.status ? tAttendance(row.status) : t("unmarked")}
    </Badge>
  );

  return (
    <li
      ref={cardRef}
      // UP2: where the desk's list opens somebody who has arrived.
      id={`student-${row.studentProfileId}`}
      data-roster-row
      className={cn("flex min-w-0 scroll-mt-24 flex-col gap-2 rounded-xl border border-border p-3", pulse.className)}
      onAnimationEnd={pulse.onAnimationEnd}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link
            href={ROUTES.centerStudent(row.studentProfileId)}
            title={row.name}
            className="block truncate rounded-sm text-[13px] leading-5 font-medium text-brand focus-ring hover:underline"
          >
            {row.name}
          </Link>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary">
            <Ltr>{row.studentCode}</Ltr>
            {row.isDropIn ? (
              <Badge variant="info">{row.booked ? t("booked") : t("dropIn")}</Badge>
            ) : null}
            {row.privateOf ? <PrivateStudentBadge teachers={row.privateOf} /> : null}
            {/* Y14 — bought a workbook here; the titles are in its accessible name. */}
            {row.workbooks.length > 0 ? (
              <Badge
                variant="neutral"
                aria-label={tWorkbooks("badgeLabel", {
                  titles: groupPurchases(row.workbooks)
                    .map((line) =>
                      line.quantity > 1
                        ? tWorkbooks("several", { title: line.title, count: formatNumber(line.quantity, locale) })
                        : line.title,
                    )
                    .join(tWorkbooks("listSeparator")),
                })}
              >
                <BookOpen className="size-3" aria-hidden />
                {tWorkbooks("badge")}
              </Badge>
            ) : null}
          </p>
        </div>

        {canContact && !row.privateOf ? (
          <ContactButton
            studentProfileId={row.studentProfileId}
            name={row.name}
            place={{ kind: "session", sessionId }}
            icon
            className="-my-1 md:size-9"
          />
        ) : null}

        {showCheckIn ? (
          // Opens the confirm panel; nothing is written until its confirm button.
          // (U2 — a Not-arrived row offers only Check in, which records the payment.)
          <Button
            type="button"
            size="sm"
            className="shrink-0 max-md:h-11 max-md:px-4"
            onClick={() =>
              requestCheckIn({
                id: row.studentProfileId,
                name: row.name,
                code: row.studentCode,
                facts: row.facts,
                enrolled: row.enrolled,
              })
            }
          >
            <LogIn className="size-4" aria-hidden />
            {t("checkIn")}
          </Button>
        ) : null}

        {showMenu ? (
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger
              aria-label={t("actionsFor", { name: row.name })}
              className="relative -my-1 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary aria-expanded:bg-surface-hover md:size-9 md:after:absolute md:after:-inset-0.5"
            >
              <MoreVertical className="size-4" aria-hidden />
            </PopoverTrigger>
            <PopoverContent align="end" className="min-w-56">
              {/* Present / Late / Absent — the same one form with named submit buttons. */}
              {showActions ? (
              <form action={attendanceFormAction} role="group" aria-label={tAttendance("groupLabel")} className="flex flex-col">
                {hiddenRowFields}
                {ATTENDANCE_STATUS_ORDER.map((status) => {
                  const selected = row.status === status;
                  const intercepted = status === "ABSENT" && voidableOnAbsent && canVoid && !selected;
                  return (
                    <button
                      key={status}
                      type={intercepted ? "button" : "submit"}
                      name={intercepted ? undefined : "status"}
                      value={intercepted ? undefined : status}
                      onClick={
                        intercepted
                          ? () => {
                              setMenuOpen(false);
                              setAbsentConfirmOpen(true);
                            }
                          : undefined
                      }
                      disabled={attendancePending || !canCorrect}
                      aria-pressed={selected}
                      className={cn(popoverItemClass, "disabled:pointer-events-none disabled:opacity-60", selected && "font-medium")}
                    >
                      {selected ? (
                        <Check className="size-4 shrink-0" aria-hidden />
                      ) : (
                        <span className="size-4 shrink-0" aria-hidden />
                      )}
                      <span className={cn("rounded-md px-1.5", ATTENDANCE_STATUS_TINT[status])}>{tAttendance(status)}</span>
                    </button>
                  );
                })}
              </form>
              ) : null}
              {showActions && payable && (row.payment ? !row.payment.refunded && (canVoid || canRefund) : canRecordPayment) ? (
                <div role="separator" className="my-1 border-t border-border-subtle" />
              ) : null}
              {showActions && payable && !row.payment && canRecordPayment ? (
                <button
                  type="button"
                  className={popoverItemClass}
                  onClick={() => {
                    setMenuOpen(false);
                    setRecordOpen(true);
                  }}
                >
                  <Wallet className="size-4 shrink-0 text-text-muted" aria-hidden />
                  {t("recordPayment")}
                </button>
              ) : null}
              {showActions && payable && row.payment && !row.payment.refunded && canVoid ? (
                <button
                  type="button"
                  className={cn(popoverItemClass, "text-danger-fg")}
                  onClick={() => {
                    setMenuOpen(false);
                    setVoidOpen(true);
                  }}
                >
                  <Ban className="size-4 shrink-0" aria-hidden />
                  {t("void")}
                </button>
              ) : null}
              {showActions && payable && row.payment && !row.payment.refunded && canRefund ? (
                <button
                  type="button"
                  className={popoverItemClass}
                  onClick={() => {
                    setMenuOpen(false);
                    setRefundOpen(true);
                  }}
                >
                  <Undo2 className="size-4 shrink-0 text-text-muted" aria-hidden />
                  {t("refund")}
                </button>
              ) : null}
              {showActions && changeable.length > 0 ? (
                <div role="separator" className="my-1 border-t border-border-subtle" />
              ) : null}
              {/* BUG1B — a sale's says which workbook; both work on a closed session. */}
              {changeable.map((item) => (
                <button
                  key={item.row.id}
                  type="button"
                  className={popoverItemClass}
                  onClick={() => {
                    setMenuOpen(false);
                    setChanging(item);
                    setChangeOpen(true);
                  }}
                >
                  <ArrowLeftRight className="size-4 shrink-0 text-text-muted" aria-hidden />
                  <span className="min-w-0 break-words">
                    {item.title === null ? tMethod("action") : tMethod("actionFor", { name: item.title })}
                  </span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : null}
      </div>

      {/* The attendance badge and the payment state, one wrapping line. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {statusBadge}
        {row.payment ? (
          <>
            <span className="min-w-0 text-xs font-medium break-words text-success-fg">
              {t("paid", {
                amount: formatMoney(row.payment.amount, locale),
                method: row.payment.methodLabel,
              })}
            </span>
            {discountBadge}
            {/* A refund is not "upcoming": no status blue (docs/04 §11.9). */}
            {row.payment.refunded ? <Badge variant="neutral">{t("refunded")}</Badge> : null}
          </>
        ) : !readOnly && payable ? (
          <Badge variant="warning">{t("unpaid")}</Badge>
        ) : null}
      </div>
      {row.payment ? <MethodCorrections corrections={row.payment.method.corrections} timeZone={timeZone} /> : null}

      {row.notLetIn ? <NotLetInNote type={row.notLetIn} /> : null}
      {row.consecutiveAbsences >= 2 ? (
        <p className="flex items-start gap-1.5 text-xs text-warning-fg">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          {t("consecutiveAbsentAlert", { count: row.consecutiveAbsences })}
        </p>
      ) : null}
      {showActions && voidableOnAbsent && canCorrect ? (
        <p className="text-xs text-text-muted">{t("paidAbsentNote")}</p>
      ) : null}
      {attendanceState.error && !absentConfirmOpen ? (
        <AnswerMessage answer={attendanceState}>{tErrors(attendanceState.error)}</AnswerMessage>
      ) : null}

      {paymentWorkbooks.outOfStock.map((line) => (
        <FormMessage key={line} tone="warning">
          {line}
        </FormMessage>
      ))}

      {/* Y14 — the workbooks this student bought here, each voided on its own. */}
      {row.workbooks.length > 0 ? (
        <ul className="flex flex-col gap-1 border-t border-border-subtle pt-2">
          {row.workbooks.map((sale) => (
            <li key={sale.saleId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 text-text-primary">
                <BookOpen className="size-3.5 shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 break-words">
                  {tWorkbooks("rosterLine", {
                    title: sale.title,
                    quantity: formatNumber(sale.quantity, locale),
                    amount: formatMoney(sale.amount, locale),
                  })}
                </span>
              </span>
              {canVoidWorkbook ? <VoidSaleButton saleId={sale.saleId} /> : null}
              <MethodCorrections corrections={sale.method.corrections} timeZone={timeZone} className="basis-full" />
            </li>
          ))}
        </ul>
      ) : null}

      {/* R2 — Absent on a paid student voids the payment: confirmed first, reason required (SEC-2b, D-13). */}
      {showActions && row.payment && voidableOnAbsent ? (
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
                  <AnswerMessage answer={attendanceState}>{tErrors(attendanceState.error)}</AnswerMessage>
                ) : null}
              </DialogBody>
              <DialogFooter className="flex-col-reverse">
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

      {/* Record payment — the form the row used to carry inline, in a dialog. */}
      {showActions && payable && !row.payment && canRecordPayment ? (
        <DialogShell
          open={recordOpen}
          onOpenChange={setRecordOpen}
          title={t("recordPayment")}
          description={row.name}
          formProps={{ action: paymentFormAction }}
          cancelLabel={tCommon("cancel")}
          submitLabel={t("recordPayment")}
          submitPending={paymentPending}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="sessionAttendeeId" value={row.attendeeId ?? ""} />
          <MutationIdField />
          <div className="flex flex-col gap-3">
            <PaymentMethodSelector methods={paymentMethods} />
            {discount ? <PaymentDiscountControl setup={discount} /> : null}
            {workbookOffers.length > 0 ? (
              <WorkbookPurchaseRows
                offers={workbookOffers}
                idPrefix={`roster-${row.studentProfileId}`}
              />
            ) : null}
            {paymentState.error ? <AnswerMessage answer={paymentState}>{tErrors(paymentState.error)}</AnswerMessage> : null}
          </div>
        </DialogShell>
      ) : null}

      {/* Void — a payment that should never have been recorded; no money goes back. */}
      {showActions && payable && row.payment && !row.payment.refunded && canVoid ? (
        <DialogShell
          open={voidOpen}
          onOpenChange={setVoidOpen}
          size="narrow"
          title={t("void")}
          description={t("voidHelp")}
          formProps={{ action: voidFormAction }}
          cancelLabel={tCommon("cancel")}
          submitLabel={t("confirmVoid")}
          submitVariant="destructive"
          submitPending={voidPending}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="paymentId" value={row.payment.id} />
          <div className="flex flex-col gap-2">
            <p className="text-xs text-text-secondary">{t("reversalResets")}</p>
            {/* Y14 — separate records: the workbook sale stays. */}
            {row.workbooks.length > 0 ? <p className="text-xs text-text-secondary">{t("voidKeepsWorkbooks")}</p> : null}
            <Input
              type="text"
              name="reason"
              required
              maxLength={200}
              autoComplete="off"
              aria-label={t("voidReasonPlaceholder")}
              placeholder={t("voidReasonPlaceholder")}
            />
            {voidState.error ? <AnswerMessage answer={voidState}>{tErrors(voidState.error)}</AnswerMessage> : null}
          </div>
        </DialogShell>
      ) : null}

      {/* Refund — the money went back; the original row is kept. BUG1: it says how, starting on Cash. */}
      {showActions && payable && row.payment && !row.payment.refunded && canRefund ? (
        <DialogShell
          open={refundOpen}
          onOpenChange={setRefundOpen}
          size="narrow"
          title={t("refund")}
          description={t("refundHelp")}
          formProps={{ action: refundFormAction }}
          cancelLabel={tCommon("cancel")}
          submitLabel={t("confirmRefund")}
          submitVariant="destructive"
          submitPending={refundPending}
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="paymentId" value={row.payment.id} />
          <div className="flex flex-col gap-2">
            <p className="text-xs text-text-secondary">{t("reversalResets")}</p>
            <Input
              type="text"
              name="reason"
              required
              maxLength={200}
              autoComplete="off"
              aria-label={t("refundReasonPlaceholder")}
              placeholder={t("refundReasonPlaceholder")}
            />
            <p className="mt-1 text-xs font-medium text-text-secondary">{tPaidWith("refundLabel")}</p>
            <PaymentMethodSelector methods={paymentMethods} />
            {refundState.fieldErrors?.paymentMethodId ? (
              <FormMessage>{tErrors(refundState.fieldErrors.paymentMethodId)}</FormMessage>
            ) : null}
            {refundState.error ? <AnswerMessage answer={refundState}>{tErrors(refundState.error)}</AnswerMessage> : null}
          </div>
        </DialogShell>
      ) : null}

      {changing ? (
        <ChangeMethodDialog
          key={changing.row.id}
          open={changeOpen}
          onOpenChange={setChangeOpen}
          row={changeable.find((item) => item.row.id === changing.row.id)?.row ?? changing.row}
          methods={paymentMethods}
          about={changing.title === null ? row.name : [row.name, changing.title].join(" · ")}
        />
      ) : null}
    </li>
  );
}
