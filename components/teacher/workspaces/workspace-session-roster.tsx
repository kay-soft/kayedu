"use client";

import { useCallback, useRef, useState } from "react";
import { Ban, Lock, LogIn, Undo2, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { AttendanceControl } from "@/components/center/attendance-control";
import { MethodRecord, type ChangeMethodScope } from "@/components/center/change-method";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { useWorkbookOutcomeText, WorkbookPurchaseRows, type WorkbookOffer } from "@/components/center/workbook-purchase-rows";
import { ContactButton } from "@/components/student-contact/contact-button";
import { ActionBarButton } from "@/components/shared/action-bar";
import { DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { EntryQuestionStep } from "@/components/shared/entry-question-step";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { NotLetInNote } from "@/components/shared/not-let-in-note";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { WorkspaceSessionRosterRow } from "@/lib/db/workspace-attendance";
import { formatMoney } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useMoneyRowLink, type MoneyRowAction } from "@/lib/ui/use-money-row-link";
import { IDLE_WORKSPACE_SESSION_STATE, type WorkspaceSessionActionState } from "@/lib/validation/workspace-sessions";
import { displayName } from "@/lib/person-name";

type SessionAction = (state: WorkspaceSessionActionState, formData: FormData) => Promise<WorkspaceSessionActionState>;

/**
 * The Server Actions the roster posts to (W8d, D-W41 item 10): the
 * teacher's (`/teacher/workspaces/session-actions.ts`) or the assistant's
 * (`/assistant/[teacherId]/workspaces/actions.ts`), passed in by the page.
 * Each one re-resolves its actor on the server; nothing here is the boundary.
 */
export type WorkspaceSessionActions = {
  checkIn: SessionAction;
  setAttendance: SessionAction;
  record: SessionAction;
  voidPayment: SessionAction;
  refundPayment: SessionAction;
  /** BUG1B — Change payment method. */
  correctMethod: ChangeMethodScope["action"];
  close: SessionAction;
};

/** Present = green, late = amber, absent = red — always with the word (CLAUDE.md rule 8, docs/04 §14.7). */
const STATUS_VARIANT = { PRESENT: "success", LATE: "warning", ABSENT: "danger" } as const;

/**
 * A workspace session's roster (W8c, D-W40 item 9; docs/04 §11.37). The
 * class's enrolled students as stacked cards at every width. A row not yet
 * checked in — or "Not arrived" again after a void or refund (T5) — has
 * **Check in** (the server decides Present or Late from the clock; R2). A
 * checked-in row has the Attendance control for corrections while the session
 * is live; switching a paid student to Absent opens a dialog that says the
 * payment will be voided and needs a reason (D-13). Then the money: **Record
 * payment** with the amount shown read-only — the session's price, frozen by
 * the server (no amount is ever posted) — and, once paid, **Void** and
 * **Refund** with their reasons and the U2 wording. `writable` (premium, not
 * archived) and `readOnly` (closed, cancelled, rescheduled) only hide
 * controls; the server refuses every write anyway.
 *
 * W8d (D-W41 items 9, 10): the assistant's session page renders the same
 * roster with its own `actions`, the route's teacher in `extraFields`, and
 * `canCheckIn` (`checkin.workspace`) and `canPay` (`payments.workspace`) —
 * display decisions only. A row carries a phone only when the page read one
 * (`students.phones`).
 *
 * Z8 (D-Z08 item 3): **Record payment** carries the Y14 "Bought …" rows of
 * the workbooks the session offers (`offers`); the ticked ones are
 * sold on the payment's own transaction, and the answer names what was sold
 * (each code shown once, to the seller) and what had run out. A refused
 * workbook part records nothing and says why.
 *
 * ADD5 (D-ADD5-6): when a student did not do what the session requires, the
 * question takes the Check in button's place on their own row.
 */
export function WorkspaceSessionRoster({
  workspaceId,
  sessionId,
  rows,
  priceLabel,
  writable,
  readOnly,
  actions,
  extraFields,
  canCheckIn = true,
  canPay = true,
  canContact = false,
  offers = [],
  methods,
  timeZone,
}: {
  workspaceId: string;
  sessionId: string;
  rows: WorkspaceSessionRosterRow[];
  /** The session's price, formatted — what a payment will freeze. */
  priceLabel: string;
  writable: boolean;
  readOnly: boolean;
  actions: WorkspaceSessionActions;
  /** Hidden fields every post carries besides the row's own ids (the assistant's route teacher). */
  extraFields?: Record<string, string>;
  canCheckIn?: boolean;
  canPay?: boolean;
  /** ADD3 (D-ADD3-7): Contact on each student, for the workspace's own teacher — never on an assistant's page. */
  canContact?: boolean;
  /** Z8 — the workbooks this session offers ("Bought …" on Record payment). */
  offers?: WorkbookOffer[];
  /** BUG1B — the workspace's active methods; with its one hidden Cash, only a "Not recorded" row can change. */
  methods: PaymentMethodOption[];
  timeZone: string;
}) {
  const t = useTranslations("WorkspaceSession");
  if (rows.length === 0) {
    return <EmptyState compact icon={<Users />} title={t("rosterEmpty")} description={t("rosterEmptyHint")} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <RosterRow
          key={row.studentProfileId}
          workspaceId={workspaceId}
          sessionId={sessionId}
          row={row}
          priceLabel={priceLabel}
          live={writable && !readOnly}
          actions={actions}
          extraFields={extraFields}
          canCheckIn={canCheckIn}
          canPay={canPay}
          canContact={canContact}
          offers={offers}
          methods={methods}
          timeZone={timeZone}
        />
      ))}
    </ul>
  );
}

function RosterRow({
  workspaceId,
  sessionId,
  row,
  priceLabel,
  live,
  actions,
  extraFields,
  canCheckIn,
  canPay,
  canContact,
  offers,
  methods,
  timeZone,
}: {
  workspaceId: string;
  sessionId: string;
  row: WorkspaceSessionRosterRow;
  priceLabel: string;
  live: boolean;
  actions: WorkspaceSessionActions;
  extraFields?: Record<string, string>;
  canCheckIn: boolean;
  canPay: boolean;
  canContact: boolean;
  offers: WorkbookOffer[];
  methods: PaymentMethodOption[];
  timeZone: string;
}) {
  const t = useTranslations("WorkspaceSession");
  const tSessionErrors = useTranslations("Sessions.errors");
  const workbookText = useWorkbookOutcomeText();
  const tRoster = useTranslations("Sessions.roster");
  const tAttendance = useTranslations("Sessions.attendance");
  const tErrors = useTranslations("WorkspaceSession.errors");
  const tCommon = useTranslations("Settings.common");
  const tPaidWith = useTranslations("PaidWith");
  const locale = useLocale();
  const name = displayName(row, locale);
  const changeScope: ChangeMethodScope = { action: actions.correctMethod, fields: { workspaceId, ...extraFields } };

  const [absentOpen, setAbsentOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  // AA6 (T17): a refused move links to the row of each student who paid.
  const rowRef = useRef<HTMLLIElement>(null);
  const openMoneyForm = useCallback((action: MoneyRowAction) => {
    setVoidOpen(action === "void");
    setRefundOpen(action === "refund");
  }, []);
  useMoneyRowLink(row.studentProfileId, rowRef, openMoneyForm);
  const [checkInState, checkInAction, checkInPending] = useGuardedActionState(actions.checkIn, IDLE_WORKSPACE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(checkInState, { success: (status) => tToast(status === "notLetIn" ? "notLetIn" : "studentCheckedIn") });
  const [dismissed, setDismissed] = useState<object | null>(null);
  const entry = checkInState.entryWarning && dismissed !== checkInState ? checkInState.entryWarning : null;
  const [attendanceState, attendanceAction, attendancePending] = useGuardedActionState(
    async (previous: WorkspaceSessionActionState, formData: FormData) => {
      const next = await actions.setAttendance(previous, formData);
      if (next.status) setAbsentOpen(false);
      return next;
    },
    IDLE_WORKSPACE_SESSION_STATE,
  );
  useActionFeedback(attendanceState, { success: () => tToast("attendanceSaved") });
  const [paymentState, paymentAction] = useGuardedActionState(actions.record, IDLE_WORKSPACE_SESSION_STATE);
  useActionFeedback(paymentState, { success: () => tToast("paymentRecorded") });
  const [voidState, voidAction] = useGuardedActionState(actions.voidPayment, IDLE_WORKSPACE_SESSION_STATE);
  useActionFeedback(voidState, { success: () => tToast("paymentVoided") });
  const [refundState, refundAction] = useGuardedActionState(actions.refundPayment, IDLE_WORKSPACE_SESSION_STATE);
  useActionFeedback(refundState, { success: () => tToast("paymentRefunded") });
  // What this actor may do here (display only): check-in and corrections, and money.
  const attendanceLive = live && canCheckIn;
  const moneyLive = live && canPay;

  const checkedIn = row.status !== null && !row.notArrived;
  const payable = checkedIn && (row.status === "PRESENT" || row.status === "LATE");
  const activePayment = row.payment && !row.payment.refunded ? row.payment : null;
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="sessionId" value={sessionId} />
      {Object.entries(extraFields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
  const studentFields = (
    <>
      {hidden}
      <input type="hidden" name="studentProfileId" value={row.studentProfileId} />
    </>
  );
  const statusLabel = row.notArrived
    ? tAttendance("NOT_ARRIVED")
    : row.status
      ? tAttendance(row.status)
      : t("notCheckedIn");

  return (
    <li ref={rowRef} className="flex flex-col gap-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-text-primary">{name}</p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
            <Ltr>{row.studentCode}</Ltr>
            {row.phone ? <Ltr>{formatPhone(row.phone)}</Ltr> : null}
            {/* AA10: registered for this session through a link — a drop-in on this one session. */}
            {row.enrolled ? null : row.booked ? <Badge variant="info">{t("registeredByLink")}</Badge> : <span>{t("noLongerEnrolled")}</span>}
          </p>
        </div>
        {/* The status is always a word (never colour alone); "Not arrived" and "Not checked in" are neutral. */}
        <div className="flex shrink-0 items-center gap-1">
          <Badge variant={checkedIn && row.status ? STATUS_VARIANT[row.status] : "neutral"} className="shrink-0">
            {statusLabel}
          </Badge>
          {canContact ? <ContactButton studentProfileId={row.studentProfileId} name={name} place={{ kind: "session", sessionId }} icon className="-my-1.5 -me-1.5" /> : null}
        </div>
      </div>

      {attendanceLive && !checkedIn && (row.enrolled || row.booked) ? (
        <form action={checkInAction}>
          {studentFields}
          {entry ? (
            <EntryQuestionStep
              name={name}
              question={entry}
              pending={checkInPending}
              asSubmit
              takeFocus
              onCancel={() => setDismissed(checkInState)}
            />
          ) : (
            <SubmitButton className="h-11 w-full px-4 sm:w-auto">
              <LogIn className="size-4" aria-hidden />
              {tRoster("checkIn")}
            </SubmitButton>
          )}
        </form>
      ) : null}
      {/* ADD5 (D-ADD5-8): said for as long as it is true, so a second person at the door reads it too. */}
      {row.notLetIn && !entry ? <NotLetInNote type={row.notLetIn} /> : null}
      {checkInState.error && !checkInState.entryWarning ? <AnswerMessage answer={checkInState}>{tErrors(checkInState.error)}</AnswerMessage> : null}

      {attendanceLive && checkedIn && row.status ? (
        <div className="flex flex-col gap-2">
          <AttendanceControl
            formAction={attendanceAction}
            value={row.status}
            pending={attendancePending}
            hiddenFields={
              <>
                {studentFields}
                <input type="hidden" name="confirmVoid" value="false" />
              </>
            }
            interceptStatus={activePayment && canPay ? "ABSENT" : undefined}
            onIntercept={() => setAbsentOpen(true)}
          />
          {activePayment ? <p className="text-xs text-text-muted">{tRoster("paidAbsentNote")}</p> : null}
          {attendanceState.error && !absentOpen ? <AnswerMessage answer={attendanceState}>{tErrors(attendanceState.error)}</AnswerMessage> : null}
        </div>
      ) : null}

      {activePayment && attendanceLive && canPay ? (
        <DialogShell
          open={absentOpen}
          onOpenChange={setAbsentOpen}
          size="narrow"
          title={tRoster("voidDialog.title", { name })}
          description={tRoster("voidDialog.body", { name, amount: formatMoney(activePayment.amount, locale) })}
          formProps={{ action: attendanceAction }}
          cancelLabel={tRoster("voidDialog.cancel")}
          submitLabel={tRoster("voidDialog.confirm")}
          submitVariant="destructive"
          submitPending={attendancePending}
        >
          {studentFields}
          <input type="hidden" name="status" value="ABSENT" />
          <input type="hidden" name="confirmVoid" value="true" />
          <div className="flex flex-col gap-2">
            <Label htmlFor={`ws-absent-reason-${row.studentProfileId}`}>{tRoster("voidDialog.reasonLabel")}</Label>
            <Input
              id={`ws-absent-reason-${row.studentProfileId}`}
              name="reason"
              required
              maxLength={200}
              placeholder={tRoster("voidDialog.reasonPlaceholder")}
              aria-invalid={attendanceState.fieldErrors?.reason ? true : undefined}
            />
            {attendanceState.fieldErrors?.reason ? <FormMessage>{tErrors(attendanceState.fieldErrors.reason)}</FormMessage> : null}
            {attendanceState.error ? <AnswerMessage answer={attendanceState}>{tErrors(attendanceState.error)}</AnswerMessage> : null}
          </div>
        </DialogShell>
      ) : null}

      {row.payment ? (
        <div className="flex flex-col gap-2 rounded-lg bg-success-bg px-3 py-2">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-success-fg">
            {tRoster("paid", { amount: formatMoney(row.payment.amount, locale), method: row.payment.methodLabel })}
            {row.payment.refunded ? <Badge variant="neutral">{tRoster("refunded")}</Badge> : null}
          </p>
          <MethodRecord method={row.payment.method} methods={methods} about={name} timeZone={timeZone} scope={changeScope} />
          {row.payment.refund ? (
            <>
              <p className="text-xs text-text-secondary">
                {tPaidWith("refundLabel")}: <bdi>{row.payment.refund.methodLabel ?? tPaidWith("notRecorded")}</bdi>
              </p>
              <MethodRecord method={row.payment.refund.method} methods={methods} about={name} timeZone={timeZone} scope={changeScope} />
            </>
          ) : null}
          {moneyLive && activePayment ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {voidOpen ? (
                <form action={voidAction} className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <div id={`ws-${row.studentProfileId}-void-help`} className="flex basis-full flex-col gap-1 text-xs text-text-secondary">
                    <p>{tRoster("voidHelp")}</p>
                    <p>{tRoster("reversalResets")}</p>
                  </div>
                  {hidden}
                  <input type="hidden" name="paymentId" value={activePayment.id} />
                  <Input
                    type="text"
                    name="reason"
                    required
                    maxLength={200}
                    autoFocus
                    autoComplete="off"
                    aria-label={tRoster("voidReasonPlaceholder")}
                    aria-describedby={`ws-${row.studentProfileId}-void-help`}
                    placeholder={tRoster("voidReasonPlaceholder")}
                    className="min-w-0 flex-1"
                  />
                  <SubmitButton variant="destructive">{tRoster("confirmVoid")}</SubmitButton>
                  <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setVoidOpen(false)}>
                    {tCommon("cancel")}
                  </Button>
                </form>
              ) : refundOpen ? null : (
                <button
                  type="button"
                  onClick={() => setVoidOpen(true)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-danger-fg transition-ui focus-ring hover:bg-danger-bg"
                >
                  <Ban className="size-4" aria-hidden />
                  {tRoster("void")}
                </button>
              )}
              {refundOpen ? (
                <form action={refundAction} className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <div id={`ws-${row.studentProfileId}-refund-help`} className="flex basis-full flex-col gap-1 text-xs text-text-secondary">
                    <p>{t("refundHelp")}</p>
                    <p>{tRoster("reversalResets")}</p>
                  </div>
                  {hidden}
                  <input type="hidden" name="paymentId" value={activePayment.id} />
                  <Input
                    type="text"
                    name="reason"
                    required
                    maxLength={200}
                    autoFocus
                    autoComplete="off"
                    aria-label={tRoster("refundReasonPlaceholder")}
                    aria-describedby={`ws-${row.studentProfileId}-refund-help`}
                    placeholder={tRoster("refundReasonPlaceholder")}
                    className="min-w-0 flex-1"
                  />
                  <SubmitButton variant="destructive">{tRoster("confirmRefund")}</SubmitButton>
                  <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setRefundOpen(false)}>
                    {tCommon("cancel")}
                  </Button>
                </form>
              ) : voidOpen ? null : (
                <button
                  type="button"
                  onClick={() => setRefundOpen(true)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary"
                >
                  <Undo2 className="size-4" aria-hidden />
                  {tRoster("refund")}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : moneyLive && payable ? (
        <form action={paymentAction} className="flex flex-col gap-2 border-t border-border-subtle pt-3">
          {hidden}
          <input type="hidden" name="attendeeId" value={row.attendeeId ?? ""} />
          <MutationIdField />
          {/* Read-only: the server freezes the session's own price (D-W40 item 9). */}
          <p className="text-sm text-text-primary">{t("amount", { amount: priceLabel })}</p>
          <p className="text-xs text-text-muted">{t("amountNote")}</p>
          {/* Z8 (D-Z08 item 3) — sold on the payment's own transaction. */}
          <WorkbookPurchaseRows offers={offers} idPrefix={`ws-${row.studentProfileId}`} />
          <SubmitButton className="w-full sm:w-auto sm:self-start">{tRoster("recordPayment")}</SubmitButton>
        </form>
      ) : null}
      {paymentState.error ? <AnswerMessage answer={paymentState}>{tErrors(paymentState.error)}</AnswerMessage> : null}
      {paymentState.workbookError ? (
        <FormMessage>
          {tSessionErrors.has(paymentState.workbookError) ? tSessionErrors(paymentState.workbookError) : tErrors("generic")}
        </FormMessage>
      ) : null}
      {paymentState.status === "paid" ? <PaidOutcome state={paymentState} text={workbookText} /> : null}
      {voidState.fieldErrors?.reason ? <FormMessage>{tErrors(voidState.fieldErrors.reason)}</FormMessage> : null}
      {voidState.error ? <AnswerMessage answer={voidState}>{tErrors(voidState.error)}</AnswerMessage> : null}
      {refundState.fieldErrors?.reason ? <FormMessage>{tErrors(refundState.fieldErrors.reason)}</FormMessage> : null}
      {refundState.error ? <AnswerMessage answer={refundState}>{tErrors(refundState.error)}</AnswerMessage> : null}
    </li>
  );
}

/** Z8 — what a payment sold with it and what had run out. */
function PaidOutcome({
  state,
  text,
}: {
  state: WorkspaceSessionActionState;
  text: ReturnType<typeof useWorkbookOutcomeText>;
}) {
  const outcome = text(state);
  if (!outcome.sold && outcome.outOfStock.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" role="status">
      {outcome.sold ? <p className="text-sm text-text-primary">{outcome.sold}</p> : null}
      {outcome.outOfStock.map((line) => (
        <FormMessage key={line} tone="warning">
          {line}
        </FormMessage>
      ))}
    </div>
  );
}

/**
 * "End session" in a workspace (R2, D-W40 item 5) — the branch button's
 * dialog and wording (`Sessions.endSession`): ending is permanent, enrolled
 * no-shows become Absent, there is no reopen.
 */
export function WorkspaceEndSessionButton({
  workspaceId,
  sessionId,
  closeAction,
  extraFields,
}: {
  workspaceId: string;
  sessionId: string;
  closeAction: SessionAction;
  /** Hidden fields the post carries besides the ids (the assistant's route teacher). */
  extraFields?: Record<string, string>;
}) {
  const t = useTranslations("Sessions.endSession");
  const tErrors = useTranslations("WorkspaceSession.errors");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useGuardedActionState(
    async (previous: WorkspaceSessionActionState, formData: FormData) => {
      const next = await closeAction(previous, formData);
      if (next.status === "closed") setOpen(false);
      return next;
    },
    IDLE_WORKSPACE_SESSION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("sessionEnded") });
  return (
    <>
      <ActionBarButton variant="destructive" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
        <Lock className="size-4" aria-hidden />
        {t("button")}
      </ActionBarButton>
      {state.error && !open ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
      <DialogShell
        open={open}
        onOpenChange={setOpen}
        size="narrow"
        title={t("dialogTitle")}
        description={t("dialogBody")}
        formProps={{ action: formAction }}
        cancelLabel={t("cancel")}
        submitLabel={t("confirm")}
        submitVariant="destructive"
        submitPending={pending}
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="sessionId" value={sessionId} />
        {Object.entries(extraFields ?? {}).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <div className="flex flex-col gap-3">
          <FormMessage tone="warning">{t("irreversible")}</FormMessage>
          {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}
        </div>
      </DialogShell>
    </>
  );
}
