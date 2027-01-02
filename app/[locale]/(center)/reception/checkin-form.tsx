"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { useRouter } from "@/lib/i18n/navigation";

import { checkInAction } from "@/app/[locale]/(center)/reception/actions";
import { RECEPTION_SEARCH_INPUT_ID } from "@/app/[locale]/(center)/reception/constants";
import {
  PaymentMethodSelector,
  type PaymentMethodOption,
} from "@/components/center/payment-method-selector";
import {
  PaymentDiscountControl,
  type PaymentDiscountSetup,
} from "@/components/center/payment-discount-control";
import { useAskNumber } from "@/components/center/center-number";
import { GradeChangedNote, GradeWarningStep } from "@/components/center/grade-warning-step";
import { JoinChoiceSelector } from "@/components/center/join-choice-selector";
import { PlaceRefusal } from "@/components/center/place-refusal";
import type { StudentFacts } from "@/lib/student-facts";
import { StudentConfirmHeader } from "@/components/center/student-confirm-header";
import {
  useWorkbookOutcomeText,
  WorkbookPurchaseRows,
  type WorkbookOffer,
} from "@/components/center/workbook-purchase-rows";
import { EntryQuestionStep } from "@/components/shared/entry-question-step";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { SubmitButton } from "@/components/shared/submit-button";
import { formatTime } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";
import type { JoinAs } from "@/lib/validation/staff-add";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** One open session a student can be checked in to — the shape the picker needs. */
export type OpenSessionOption = {
  sessionId: string;
  /** Session name (`lib/session-label.ts`) — a one-time session shows its own title. */
  label: string;
  teacherName: string | null;
  startTime: string;
  /** Y8 — the student is in this session's class (no "Enrol in the class" choice). */
  enrolled: boolean;
  /** Y8 — false for a one-time session: always "this session only". */
  hasClass: boolean;
  /** Y11 — this session's discount line (absent for a free session). */
  discount?: PaymentDiscountSetup;
  /** Y14 — the workbooks this session offers (absent without workbook.sell). */
  workbooks?: WorkbookOffer[];
};

/**
 * The Reception Desk's "one flow" (spec §4.1 item 8): pick a session and a
 * payment method, then one submit checks the student in and records the
 * payment via `checkInAction` (`attend = pay, or not counted`, spec §2/§5).
 * There is no attendance-status picker (R2): the server sets Present or Late
 * from the arrival time and the class's late threshold, and a wrong mark is
 * corrected afterwards from the session roster while the session is live.
 * The session is picked with plain selection state because this form's
 * single submit needs both values together.
 *
 * R7: every session reads "name · teacher · time"; only sessions that still
 * accept check-in are offered (the page passes the open ones); and when
 * exactly one of them is on the student's active enrolments it starts
 * selected — the submit is still the confirm. With no preselection nothing is
 * chosen and the submit stays disabled. After a successful check-in the form
 * gives way to "Next student" and the keyboard returns to the search input.
 */
export function CheckInForm({
  studentProfileId,
  studentName,
  studentCode,
  studentFacts,
  sessions,
  preselectSessionId,
  paymentMethods,
  canEnrol,
  justRegistered = false,
}: {
  studentProfileId: string;
  studentName: string;
  studentCode: string;
  /** AA9 (T1): grade, system, phone, Linked / Not linked. */
  studentFacts: StudentFacts;
  sessions: OpenSessionOption[];
  /** The one open session on the student's enrolments, if exactly one. */
  preselectSessionId: string | null;
  /** The centre's active methods (R1), oldest first. */
  paymentMethods: PaymentMethodOption[];
  /** Y8 — `class.manage`: "Enrol in the class" is usable (otherwise shown disabled). */
  canEnrol: boolean;
  /** D-BUG3-13 — the student was registered on the way here: a refusal says so first. */
  justRegistered?: boolean;
}) {
  const t = useTranslations("Reception");
  const tErrors = useTranslations("Sessions.errors");
  const tAttendance = useTranslations("Sessions.attendance");
  const tEntry = useTranslations("RequiredEntry");
  const locale = useLocale();
  // The student's own classes come first, then the rest of the day in order,
  // so the usual choice is not at the end of a long day's list.
  const ordered = [...sessions].sort((a, b) => Number(b.enrolled) - Number(a.enrolled));

  const [sessionId, setSessionId] = useState(preselectSessionId ?? "");
  const [joinAs, setJoinAs] = useState<JoinAs>("session");
  const [state, formAction, pending] = useGuardedActionState(checkInAction, IDLE_SESSION_STATE);
  // Y11 — the session's discount changed since the page loaded: fetch the current one.
  const router = useRouter();
  useEffect(() => {
    // Y14 — likewise a workbook whose price moved or that is no longer offered.
    if (state.error === "sessionDiscountChanged" || state.error?.startsWith("workbook.")) router.refresh();
  }, [state, router]);
  // ADD7 — enrolled with another teacher than the one who brought them: the branch may ask for a number.
  const askNumber = useAskNumber();
  useEffect(() => askNumber(state), [state, askNumber]);
  const workbookText = useWorkbookOutcomeText();
  // ADD5 — "Not let in" is an answer too: nothing was recorded, and the desk goes on.
  const notLetIn = state.status === "notLetIn";
  const saved = state.status === "saved" || notLetIn;
  // Y8 — the grade warning step, until it is answered or cancelled.
  const [dismissedWarning, setDismissedWarning] = useState<object | null>(null);
  const savedWords = (result: typeof state) =>
    result.status === "notLetIn"
      ? tEntry("notLetInDone", { name: studentName })
      : result.alreadyCheckedIn
        ? t("sessionMode.alreadyCheckedInShort", { name: studentName })
        : t(result.added === "enrolledCheckedIn" ? "joinChoice.doneEnrolledCheckedIn" : "sessionMode.checkedInAs", {
            name: studentName,
            status: tAttendance(result.attendanceStatus ?? "PRESENT"),
          });
  useActionFeedback(state, { success: (_status, result) => savedWords(result) });
  // BUG2 (note 4) — "full", a refusal or a grade warning is about the session it was asked for.
  const { answer, question } = useSlotAnswer(state, { sessionId, joinAs });
  const warning = answer.gradeWarning && dismissedWarning !== state ? answer.gradeWarning : null;
  const entry = answer.entryWarning && dismissedWarning !== state ? answer.entryWarning : null;
  const asking = warning !== null || entry !== null;
  const selected = sessions.find((session) => session.sessionId === sessionId);
  const showChoice = selected !== undefined && !selected.enrolled && selected.hasClass;

  // A completed action hands the keyboard back to the search input, text
  // selected so the next scan or typing replaces it.
  useEffect(() => {
    if (!saved) return;
    const input = document.getElementById(RECEPTION_SEARCH_INPUT_ID) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }, [saved]);

  if (saved) {
    return (
      <div className="flex flex-col gap-3">
        <FormMessage tone={notLetIn ? "warning" : "success"} silent>{savedWords(state)}</FormMessage>
        {state.gradeChanged ? <GradeChangedNote changed={state.gradeChanged} /> : null}
        {(() => {
          // Y14 — what was bought with the check-in, and any workbook that ran out.
          const { sold, outOfStock } = workbookText(state);
          return (
            <>
              {sold ? <FormMessage tone="success">{sold}</FormMessage> : null}
              {outOfStock.map((line) => (
                <FormMessage key={line} tone="warning">
                  {line}
                </FormMessage>
              ))}
            </>
          );
        })()}
        <LinkButton href={ROUTES.centerReception} className="w-full sm:w-fit">
          {t("nextStudent")}
        </LinkButton>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      {justRegistered && <input type="hidden" name="justRegistered" value="on" />}
      <input type="hidden" name="sessionId" value={sessionId} />
      <SlotQuestionField question={question} />
      <MutationIdField />

      {/* The same identity block as session mode (docs/04 §14.5). */}
      <StudentConfirmHeader
        name={studentName}
        code={studentCode}
        codeLabel={t("sessionMode.code")}
        facts={studentFacts}
      />

      {warning ? (
        <GradeWarningStep
          warning={warning}
          refusal={
            answer.error === "gradeHasClasses" || answer.error === "gradeNotOffered" || answer.error === "gradeMoveChanged"
              ? answer.error
              : null
          }
          pending={false}
          asSubmit
          onCancel={() => setDismissedWarning(state)}
        />
      ) : null}

      {entry ? (
        <EntryQuestionStep name={studentName} question={entry} pending={pending} asSubmit onCancel={() => setDismissedWarning(state)} />
      ) : null}

      {/* Hidden, not unmounted, during a warning step: what was chosen goes with the answer. */}
      <div className={cn("flex flex-col gap-5", asking && "hidden")}>
      {sessions.length === 0 ? (
        <FormMessage tone="info">{t("noLiveSessions")}</FormMessage>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-text-secondary">{t("sessionLabel")}</span>
          <div className="grid gap-2 lg:grid-cols-2 3xl:grid-cols-3">
            {ordered.map((session) => {
              const text = [session.label, session.teacherName].filter(Boolean).join(" · ");
              return (
                <button
                  key={session.sessionId}
                  type="button"
                  onClick={() => setSessionId(session.sessionId)}
                  aria-pressed={sessionId === session.sessionId}
                  className={cn(
                    // 48px: desk controls are larger than the 44px floor (§6).
                    "flex min-h-12 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-start text-sm transition-ui focus-ring",
                    sessionId === session.sessionId
                      ? "border-brand bg-brand/10 text-brand"
                      : "border-border bg-surface text-text-secondary hover:border-border-strong hover:bg-surface-hover active:bg-surface-active",
                  )}
                >
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{text}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatTime(session.startTime, locale)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showChoice ? (
        <JoinChoiceSelector value={joinAs} onChange={setJoinAs} future={false} enrolDisabled={!canEnrol} />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-text-secondary">{t("methodLabel")}</span>
        <PaymentMethodSelector methods={paymentMethods} />
        {/* Y11 — a different session is a different discount line (keyed). */}
        {selected?.discount ? <PaymentDiscountControl key={selected.sessionId} setup={selected.discount} /> : null}
        {/* Y14 — a different session offers different workbooks (keyed). */}
        {selected?.workbooks && selected.workbooks.length > 0 ? (
          <div className="mt-2">
            <WorkbookPurchaseRows
              key={selected.sessionId}
              offers={selected.workbooks}
              idPrefix={`desk-${selected.sessionId}`}
            />
          </div>
        ) : null}
        <p className="text-xs text-text-muted">{t("statusAuto")}</p>
      </div>

      {state.gradeChanged ? <GradeChangedNote changed={state.gradeChanged} /> : null}
      {answer.error && !answer.gradeWarning && !answer.entryWarning ? (
        <PlaceRefusal answer={answer} registered={answer.registeredOnly !== undefined} place="session">
          {answer.error === "sessionFull" && answer.errorDate
            ? tErrors("sessionFullOn", { date: answer.errorDate })
            : tErrors(answer.error)}
        </PlaceRefusal>
      ) : null}

      {sessions.length > 0 ? (
        <SubmitButton className="w-full sm:w-auto" disabled={sessionId === ""}>
          {showChoice && joinAs === "enrol" ? t("joinChoice.submitEnrolCheckIn") : t("submit")}
        </SubmitButton>
      ) : null}
      </div>
    </form>
  );
}
