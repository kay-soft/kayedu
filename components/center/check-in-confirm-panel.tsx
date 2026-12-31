"use client";

import { useEffect, useImperativeHandle, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { checkInAction } from "@/app/[locale]/(center)/reception/actions";
import type { JoinChoice } from "@/app/[locale]/(center)/reception/actions";
import { addToFutureSessionAction } from "@/app/[locale]/(center)/sessions/actions";
import { useAskNumber } from "@/components/center/center-number";
import { GradeChangedNote, GradeWarningStep } from "@/components/center/grade-warning-step";
import { JoinChoiceSelector } from "@/components/center/join-choice-selector";
import {
  PaymentDiscountControl,
  type PaymentDiscountSetup,
} from "@/components/center/payment-discount-control";
import {
  PaymentMethodSelector,
  type PaymentMethodOption,
} from "@/components/center/payment-method-selector";
import { PlaceRefusal } from "@/components/center/place-refusal";
import { StudentConfirmHeader } from "@/components/center/student-confirm-header";
import { WorkbookPurchaseRows, type WorkbookOffer } from "@/components/center/workbook-purchase-rows";
import { EntryQuestionStep } from "@/components/shared/entry-question-step";
import { FormMessage } from "@/components/shared/form-message";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import type { GradeChanged, GradeDecision, GradeWarning } from "@/lib/grade-warning";
import type { EntryAnswer, EntryQuestion } from "@/lib/required-entry";
import type { StudentFacts } from "@/lib/student-facts";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { JoinAs } from "@/lib/validation/staff-add";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";

/** The id the confirm button carries, so a dialog can focus it on open (Enter confirms). */
export const CHECK_IN_CONFIRM_BUTTON_ID = "check-in-confirm-button";

export type CheckInConfirmStudent = {
  id: string;
  name: string;
  code: string;
  /** AA9 (T1): grade, system, phone, Linked / Not linked — null where the screen has none. */
  facts: StudentFacts | null;
};

/** What the screen that owns the panel can do to it from outside. */
export type CheckInConfirmHandle = { submit: () => void };

/**
 * The one check-in confirm panel (R7, docs/04 §14.5; T2 shares it with the
 * session page): photo, name, code, Enrolled / Drop-in, the session's price, a
 * payment method (the last one used this visit by default), the "set
 * automatically" line, and **Cancel** + **Check in**. Confirming calls the one
 * `checkInAction` — attendance and payment in a single step; nothing is written
 * before that button (or Enter) and nothing is stored while the panel is open,
 * so Cancel, Escape, closing the dialog or leaving the page writes nothing.
 *
 * **Y8 (D-Y08).** For a student who isn't enrolled, on a class session, the
 * panel offers **This session only** (default) / **Enrol in the class** beside
 * the payment method (`JoinChoiceSelector`). On a **future** session (the
 * session page, `mode="future"`) there is no money: "This session only" books
 * the session and "Enrol in the class" enrols, through
 * `addToFutureSessionAction`. When the server answers `gradeMismatch`, the
 * grade warning step replaces the body (the choice and the method stay as
 * they were, only hidden) and its answer is sent with the same form.
 *
 * **ADD5 (D-ADD5-6).** When the server answers `requiredNotDone`, "did not do
 * the required homework" takes the body's place the same way
 * (`EntryQuestionStep`); **Not let in** answers with `status: "notLetIn"`, and
 * the host says so.
 *
 * `inline` is the reception desk's boxed panel under the scan field; `sheet`
 * is the same content filling a dialog (the session page), with the actions in
 * a footer band — the dialog itself is the full-screen sheet on a phone.
 *
 * `recordPayment: false` is for a role that may check in but not take money
 * (`payment.record` not granted): the method block disappears and only the
 * attendance is written, exactly what that role could do on the roster before.
 *
 * **Y11 (D-Y11).** Under the method, the discount line: the session's discount
 * pre-filled, this student's own, or a **Discount** button
 * (`PaymentDiscountControl`). While its dialog is open the panel's Enter and
 * Escape belong to the dialog.
 *
 * **Y14 (D-Y14).** Under the discount, one "Bought <title> (EGP x)" row per
 * workbook the session offers, with the copies (`WorkbookPurchaseRows`) — for
 * a role holding `workbook.sell` as well as `payment.record`. The one confirm
 * records the attendance payment and the sales on one transaction. A
 * workbook that ran out in the meantime is reported after the check-in (the
 * rest was recorded); a moved price or a workbook no longer offered refuses
 * the confirm, refreshes the list and keeps everything else as chosen.
 */
export function CheckInConfirmPanel({
  sessionId,
  student,
  enrolled,
  booked = false,
  priceLabel,
  paymentMethods,
  recordPayment = true,
  defaultMethodId,
  variant = "inline",
  joinChoice = "hidden",
  mode = "checkIn",
  canBook = true,
  discount,
  workbooks = [],
  backdated = false,
  justRegistered = false,
  onSaved,
  onCancel,
  controlRef,
}: {
  sessionId: string;
  student: CheckInConfirmStudent;
  /** Actively enrolled in the session's class; otherwise a drop-in. */
  enrolled: boolean;
  /** F6 — a drop-in who booked this session online: shown "Booked". Price and payment are unchanged. */
  booked?: boolean;
  /** The session's price, formatted on the server; null for a free session (no price line). */
  priceLabel: string | null;
  paymentMethods: PaymentMethodOption[];
  recordPayment?: boolean;
  defaultMethodId?: string | null;
  variant?: "inline" | "sheet";
  /** Y8 — whether "Enrol in the class" is offered (hidden: enrolled, or a one-time session). */
  joinChoice?: JoinChoice;
  /** Y8 — `future`: a session that is not today's — book or enrol, no check-in and no money. */
  mode?: "checkIn" | "future";
  /** Y8 — on a future session, whether this role may book it (`approvals.manage`). */
  canBook?: boolean;
  /** Y11 — the session's discount and whether this role may enter one; absent = no discount line. */
  discount?: PaymentDiscountSetup;
  /** Y14 — the workbooks the session offers (absent or empty: no "Bought" rows). */
  workbooks?: WorkbookOffer[];
  /** AA5 — the session was added after its date: everyone is Present unless "Arrived late" is ticked. */
  backdated?: boolean;
  /** D-BUG3-13 — the student was registered on the way here: a refusal says so first. */
  justRegistered?: boolean;
  /** The write succeeded. `methodId` is what was chosen ("" when none), for "last used". */
  onSaved: (result: SessionActionState, methodId: string) => void;
  onCancel: () => void;
  controlRef?: React.Ref<CheckInConfirmHandle>;
}) {
  const t = useTranslations("Reception");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();

  const future = mode === "future";
  const showChoice = !enrolled && joinChoice !== "hidden";
  const formRef = useRef<HTMLFormElement>(null);
  const confirming = useRef(false);
  // After an answer, a retry (a refusal further on) keeps it: the step is not shown twice. FIX1: for the
  // choice it was given for — "this session only" may be free at a time the class is not.
  const answered = useRef<{ decision: GradeDecision; joinAs: JoinAs } | undefined>(undefined);
  const [joinAs, setJoinAs] = useState<JoinAs>(future && !canBook && joinChoice === "enabled" ? "enrol" : "session");
  // BUG2 (note 4) — an error belongs to the choice it was sent with ("full" for the class is not "full" for today).
  const [lastError, setError] = useState<{ key: string; date?: string; joinAs: JoinAs; notPlaced?: boolean } | null>(null);
  const error = lastError?.joinAs === joinAs ? lastError : null;
  const [warning, setWarning] = useState<GradeWarning | null>(null);
  // ADD5 — what was required and not done, until it is answered.
  const [entry, setEntry] = useState<EntryQuestion | null>(null);
  const asking = warning !== null || entry !== null;
  const [refusal, setRefusal] = useState<"gradeHasClasses" | "gradeNotOffered" | "gradeMoveChanged" | null>(null);
  // Z4 — the classes the move's confirmation named, sent with "move" (and with a retry of it).
  const moveIds = useRef<string[]>([]);
  const [gradeChanged, setGradeChanged] = useState<GradeChanged | null>(null);
  const [pending, startTransition] = useTransition();
  const askNumber = useAskNumber();
  const router = useRouter();
  // Y11 — the discount dialog is open: Enter and Escape are its own.
  const discountOpen = useRef(false);

  useImperativeHandle(controlRef, () => ({
    // An Enter pressed while the panel is waiting is the confirm key — never an answer to the warning.
    submit: () => {
      if (!confirming.current && !asking && !discountOpen.current) formRef.current?.requestSubmit();
    },
  }));

  // Escape abandons the panel — nothing was written.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !discountOpen.current) onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  function send(decision: GradeDecision | undefined, entryAnswer?: EntryAnswer) {
    if (confirming.current || !formRef.current) return;
    confirming.current = true;
    const formData = new FormData(formRef.current);
    if (decision) formData.set("gradeDecision", decision);
    if (decision === "move") formData.set("moveClassIds", moveIds.current.join(","));
    if (entryAnswer) formData.set("entryAnswer", entryAnswer);
    const methodId = String(formData.get("paymentMethodId") ?? "");

    startTransition(async () => {
      try {
        const result = future
          ? await addToFutureSessionAction(IDLE_SESSION_STATE, formData)
          : await checkInAction(IDLE_SESSION_STATE, formData);
        if (result.gradeChanged) {
          setGradeChanged(result.gradeChanged);
          answered.current = { decision: "continue", joinAs };
        }
        if (result.error === "gradeMismatch" && result.gradeWarning) {
          setWarning(result.gradeWarning);
          setRefusal(null);
          setError(null);
          return;
        }
        if (
          (result.error === "gradeHasClasses" || result.error === "gradeNotOffered" || result.error === "gradeMoveChanged") &&
          result.gradeWarning
        ) {
          setWarning(result.gradeWarning);
          setRefusal(result.error);
          return;
        }
        if (result.error === "requiredNotDone" && result.entryWarning) {
          setEntry(result.entryWarning);
          setError(null);
          return;
        }
        if (result.error) {
          setWarning(null);
          setEntry(null);
          setError({ key: result.error, date: result.errorDate, joinAs, notPlaced: result.registeredOnly !== undefined });
          // Y11 — the session's discount changed since this page loaded: fetch
          // the current one, so the line (and its stamp) shows what applies now.
          if (result.error === "sessionDiscountChanged") router.refresh();
          // Y14 — a workbook's price moved or it is no longer offered: fetch the current list.
          if (result.error.startsWith("workbook.")) router.refresh();
          return;
        }
        setError(null);
        onSaved(result, methodId);
        askNumber(result);
      } catch {
        setWarning(null);
        setEntry(null);
        setError({ key: "failed", joinAs });
      } finally {
        confirming.current = false;
      }
    });
  }

  function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (discountOpen.current) return;
    send(answered.current?.joinAs === joinAs ? answered.current.decision : undefined);
  }

  function answer(decision: GradeDecision) {
    answered.current = { decision, joinAs };
    send(decision);
  }

  const sheet = variant === "sheet";
  const enrolling = showChoice && joinAs === "enrol";
  const submitLabel = future
    ? enrolling
      ? t("joinChoice.submitEnrol")
      : t("joinChoice.submitBook")
    : enrolling
      ? t("joinChoice.submitEnrolCheckIn")
      : t("submit");

  return (
    <form
      ref={formRef}
      onSubmit={confirm}
      className={cn(
        "flex flex-col",
        sheet ? "min-h-0 flex-1" : "gap-4 rounded-xl border border-brand/30 bg-brand/5 p-4",
      )}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="studentProfileId" value={student.id} />
      {justRegistered && <input type="hidden" name="justRegistered" value="on" />}
      <MutationIdField />

      <div className={cn("flex flex-col gap-4", sheet && "flex-1 gap-3 overflow-y-auto p-4")}>
        <StudentConfirmHeader
          name={student.name}
          code={student.code}
          codeLabel={t("sessionMode.code")}
          facts={student.facts}
          badge={
            <Badge variant={enrolled ? "success" : booked ? "info" : "warning"}>
              {enrolled ? t("sessionMode.enrolled") : booked ? t("sessionMode.booked") : t("sessionMode.dropIn")}
            </Badge>
          }
        />

        {warning ? (
          <GradeWarningStep
            warning={warning}
            refusal={refusal}
            pending={pending}
            onCancel={onCancel}
            onContinue={() => answer("continue")}
            onChange={() => answer("change")}
            onMove={(ids) => {
              moveIds.current = ids;
              answer("move");
            }}
          />
        ) : null}

        {entry && !warning ? (
          <EntryQuestionStep
            name={student.name}
            question={entry}
            pending={pending}
            takeFocus={sheet}
            onCancel={onCancel}
            onAnswer={(value) => send(answered.current?.decision, value)}
          />
        ) : null}

        {/* Hidden, not unmounted, during a warning step: the choice and the method stay as chosen. */}
        <div className={cn("flex flex-col gap-4", sheet && "gap-3", asking && "hidden")}>
          {priceLabel && !future ? (
            <p className="flex items-baseline justify-between gap-3 rounded-lg bg-surface px-3 py-2 text-sm">
              <span className="text-text-secondary">{t("sessionMode.price")}</span>
              <span className="font-semibold tabular-nums text-text-primary">{priceLabel}</span>
            </p>
          ) : null}

          {showChoice ? (
            <JoinChoiceSelector
              value={joinAs}
              onChange={setJoinAs}
              future={future}
              sessionDisabled={future && !canBook}
              enrolDisabled={joinChoice === "noPermission"}
            />
          ) : null}

          {future ? (
            <p className="text-xs text-text-muted">{t("joinChoice.noMoneyHint")}</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {recordPayment ? (
                <>
                  <span className="text-xs font-medium text-text-secondary">{t("methodLabel")}</span>
                  <PaymentMethodSelector methods={paymentMethods} defaultMethodId={defaultMethodId} />
                  {discount && priceLabel ? (
                    <PaymentDiscountControl
                      setup={discount}
                      onDialogOpenChange={(open) => {
                        // Closed: a tick later, so the Escape that closed it is not also the panel's.
                        if (open) discountOpen.current = true;
                        else setTimeout(() => (discountOpen.current = false), 0);
                      }}
                    />
                  ) : null}
                  {workbooks.length > 0 ? (
                    <div className="mt-2">
                      <WorkbookPurchaseRows
                        offers={workbooks}
                        idPrefix={`checkin-${student.id}`}
                      />
                    </div>
                  ) : null}
                </>
              ) : null}
              {backdated ? (
                <label
                  htmlFor="check-in-arrived-late"
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 hover:bg-surface-hover"
                >
                  <Checkbox id="check-in-arrived-late" name="arrivedLate" />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium text-text-primary">{t("arrivedLate")}</span>
                    <span className="text-xs text-text-muted">{t("arrivedLateHint")}</span>
                  </span>
                </label>
              ) : (
                <p className="text-xs text-text-muted">{t("statusAuto")}</p>
              )}
            </div>
          )}

          {gradeChanged ? <GradeChangedNote changed={gradeChanged} /> : null}

          {error?.key === "failed" ? (
            <FormMessage>{t("sessionMode.failed")}</FormMessage>
          ) : error ? (
            <PlaceRefusal registered={error.notPlaced === true} place="session">
              {error.key === "sessionFull" && error.date ? tErrors("sessionFullOn", { date: error.date }) : tErrors(error.key)}
            </PlaceRefusal>
          ) : null}
        </div>
      </div>

      <div
        className={cn(
          "flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end",
          // The dialog's footer band: the device's safe area under the stacked buttons on a phone.
          sheet &&
            "border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
          asking && "hidden",
        )}
      >
        {/* A phone has no Enter key (docs/04 §14.5). */}
        <p className="hidden text-xs text-text-secondary sm:me-auto sm:block">{t("sessionMode.enterHint")}</p>
        <Button type="button" variant="outline" className="h-11 w-full px-5 sm:w-auto" onClick={onCancel}>
          {t("sessionMode.cancel")}
        </Button>
        <Button
          id={CHECK_IN_CONFIRM_BUTTON_ID}
          type="submit"
          disabled={pending || (future && !canBook && !enrolling)}
          className="h-11 w-full px-5 sm:w-auto"
        >
          {pending ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
