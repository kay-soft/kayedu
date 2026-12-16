"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { useTranslations } from "next-intl";

import {
  CHECK_IN_CONFIRM_BUTTON_ID,
  CheckInConfirmPanel,
  type CheckInConfirmStudent,
} from "@/components/center/check-in-confirm-panel";
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import type { PaymentDiscountSetup } from "@/components/center/payment-discount-control";
import { SoldCodesList } from "@/components/center/sold-codes";
import { useWorkbookOutcomeText, type WorkbookOffer } from "@/components/center/workbook-purchase-rows";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { notify } from "@/components/ui/toast";
import { useGradeChangedText } from "@/components/center/grade-warning-step";
import type { SessionActionState } from "@/lib/validation/sessions";

/** Who the confirm panel is about — everything it shows, already on the page. */
export type CheckInTarget = CheckInConfirmStudent & {
  /** Actively enrolled in the session's class; a search pick is always a drop-in. */
  enrolled: boolean;
};

type RequestCheckIn = (target: CheckInTarget) => void;

const CheckInContext = createContext<RequestCheckIn | null>(null);

/** Opens the confirm panel for a student. Nothing is written by calling it. */
export function useRequestCheckIn(): RequestCheckIn {
  const request = useContext(CheckInContext);
  if (!request) throw new Error("useRequestCheckIn must be used inside SessionCheckInProvider.");
  return request;
}

/**
 * The session page's check-in contract (T2): **confirm, then write**. Picking a
 * student — the roster's Check in button, the add-attendee search, a candidate
 * row — only calls `requestCheckIn`, which opens reception's confirm panel in a
 * dialog (a full-screen sheet on a phone). No Server Action runs, and nothing
 * is stored on either side, until that panel's confirm button; the one write is
 * `checkInAction` — attendance and payment together, the same function the
 * reception desk uses. Cancel, Escape, closing the dialog or leaving the page
 * simply discards the pick (it is plain React state, gone with the page).
 *
 * The last payment method used in this visit is remembered here, in memory only.
 */
export function SessionCheckInProvider({
  sessionId,
  priceLabel,
  paymentMethods,
  canRecordPayment,
  bookedStudentIds = [],
  mode = "checkIn",
  hasClass,
  canEnrol,
  canBook,
  discount,
  workbooks,
  backdated = false,
  children,
}: {
  sessionId: string;
  /** The session's price, formatted on the server; null for a free session. */
  priceLabel: string | null;
  paymentMethods: PaymentMethodOption[];
  /** `payment.record` — without it the panel checks in and records no payment. */
  canRecordPayment: boolean;
  /** F6 — students (profile ids) holding a CONFIRMED booking: the panel says "Booked". */
  bookedStudentIds?: string[];
  /** Y8 — `future`: a session that is not today's — the panel books or enrols (no money). */
  mode?: "checkIn" | "future";
  /** Y8 — a class session (a one-time session offers no "Enrol in the class"). */
  hasClass: boolean;
  /** Y8 — `class.manage`. */
  canEnrol: boolean;
  /** Y8 — `approvals.manage`: book a future session for a student. */
  canBook: boolean;
  /** Y11 — the session's discount line in the panel (absent: none offered). */
  discount?: PaymentDiscountSetup;
  /** Y14 — the workbooks the session offers (absent without workbook.sell + payment.record). */
  workbooks?: WorkbookOffer[];
  /** AA5 — the session was added after its date: the panel offers "Arrived late". */
  backdated?: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("Reception");
  const tAttendance = useTranslations("Sessions.attendance");
  const gradeChangedText = useGradeChangedText();
  const workbookText = useWorkbookOutcomeText();

  const [open, setOpen] = useState(false);
  // Kept after closing so the dialog's exit transition still has content.
  const [target, setTarget] = useState<CheckInTarget | null>(null);
  const [generation, setGeneration] = useState(0);
  const [lastMethodId, setLastMethodId] = useState<string | null>(null);
  // Z7 (D-Z07 item 5) — codes just sold stay on screen until closed (a toast would vanish).
  const [soldCodes, setSoldCodes] = useState<{ title: string; codes: string[] }[] | null>(null);
  const tCodes = useTranslations("Codes.sold");

  const requestCheckIn = useCallback<RequestCheckIn>((next) => {
    setTarget(next);
    setGeneration((current) => current + 1);
    setOpen(true);
  }, []);

  const cancel = useCallback(() => setOpen(false), []);

  const saved = useCallback(
    (result: SessionActionState, methodId: string, name: string) => {
      if (methodId) setLastMethodId(methodId);
      setOpen(false);
      const status = tAttendance(result.attendanceStatus ?? "PRESENT");
      const workbooks = workbookText(result);
      notify(
        "success",
        result.alreadyCheckedIn
          ? t("sessionMode.alreadyCheckedInShort", { name })
          : result.added === "booked"
            ? t("joinChoice.doneBooked", { name })
            : result.added === "enrolled"
              ? t("joinChoice.doneEnrolled", { name })
              : result.added === "enrolledCheckedIn"
                ? t("joinChoice.doneEnrolledCheckedIn", { name, status })
                : t("sessionMode.checkedInAs", { name, status }),
        // Y14 — what was bought with the check-in.
        workbooks.sold ? { description: workbooks.sold } : undefined,
      );
      // Y14 — a ticked workbook that ran out was not sold; the rest was recorded.
      for (const line of workbooks.outOfStock) notify("info", line);
      if (workbooks.codes.length > 0) setSoldCodes(workbooks.codes);
      // Y8 — after a grade change here: the account grade is the student's to change.
      if (result.gradeChanged) notify("info", gradeChangedText(result.gradeChanged));
    },
    [t, tAttendance, gradeChangedText, workbookText],
  );

  return (
    <CheckInContext.Provider value={requestCheckIn}>
      {children}
      <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal>
        <DialogContent
          // Enter confirms: focus lands on the confirm button, not the close X.
          initialFocus={() => document.getElementById(CHECK_IN_CONFIRM_BUTTON_ID)}
          className="overflow-hidden sm:max-h-[90vh]"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>{t("sessionMode.confirmTitle")}</DialogTitle>
          </DialogHeader>
          {target ? (
            <CheckInConfirmPanel
              key={generation}
              variant="sheet"
              sessionId={sessionId}
              student={target}
              enrolled={target.enrolled}
              booked={!target.enrolled && bookedStudentIds.includes(target.id)}
              mode={mode}
              canBook={canBook}
              joinChoice={target.enrolled || !hasClass ? "hidden" : canEnrol ? "enabled" : "noPermission"}
              priceLabel={priceLabel}
              paymentMethods={paymentMethods}
              recordPayment={canRecordPayment}
              defaultMethodId={lastMethodId}
              discount={discount}
              workbooks={workbooks}
              backdated={backdated}
              onSaved={(result, methodId) => saved(result, methodId, target.name)}
              onCancel={cancel}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      {soldCodes ? (
        <DialogShell
          open
          onOpenChange={(next) => {
            if (!next) setSoldCodes(null);
          }}
          size="narrow"
          title={tCodes("dialogTitle")}
          description={tCodes("dialogHint")}
          cancelLabel={tCodes("done")}
        >
          <SoldCodesList groups={soldCodes} />
        </DialogShell>
      ) : null}
    </CheckInContext.Provider>
  );
}
