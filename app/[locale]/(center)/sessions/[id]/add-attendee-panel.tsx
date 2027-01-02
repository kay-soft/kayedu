"use client";

import { startTransition, useEffect, useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { addNewAttendeeAction } from "@/app/[locale]/(center)/sessions/actions";
import type { NewStudentOptions } from "@/app/[locale]/(center)/students/add-student-dialog";
import { useRequestCheckIn } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import type { JoinChoice } from "@/app/[locale]/(center)/reception/actions";
import { ContactFields } from "@/components/center/contact-fields";
import { GradeWarningStep } from "@/components/center/grade-warning-step";
import { JoinChoiceSelector } from "@/components/center/join-choice-selector";
import { MatchPanel } from "@/components/center/match-panel";
import { PersonFields } from "@/components/center/person-fields";
import { PlaceRefusal } from "@/components/center/place-refusal";
import { useSamePerson } from "@/components/center/same-person";
import { EducationSystemField, GradeField } from "@/components/center/student-fields";
import { LinkButton } from "@/components/shared/link-button";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { ADD_ATTENDEE_INPUT_ID } from "@/components/center/search-input-ids";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { SubmitButton } from "@/components/shared/submit-button";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { offeredValue, prefillFromQuery, type NewStudentPrefill, type NewStudentStudy } from "@/lib/new-student-prefill";
import type { JoinAs } from "@/lib/validation/staff-add";
import type { StudentFacts } from "@/lib/student-facts";

export type AttendeeCandidate = {
  studentProfileId: string;
  name: string;
  studentCode: string;
  /** A short-lived signed URL for the confirm panel, or null. */
  /** AA9 (T1): grade, system, phone, account link. */
  facts: StudentFacts | null;
};

/**
 * Add a student to this session (spec §4.1 item 7): an existing student found
 * by search, or a brand-new one registered on the spot and added as a
 * drop-in — reusing M3's duplicate-match flow exactly (`components/center/
 * match-panel.tsx`, `components/center/{person,contact}-fields.tsx`).
 *
 * Both paths are a check-in: the server decides Present or Late from the
 * arrival time (R2, `createAttendance`) — there is no status to pick — and
 * staff correct it from the roster (`session-roster.tsx`'s Attendance
 * control) while the session is live if that is wrong.
 *
 * T2: an **existing** student found by search is not added on the spot — the
 * row opens reception's confirm panel (`session-check-in-provider.tsx`) and
 * nothing is written until its confirm. The **new**-student form below is one
 * explicit form with its own Add button, which is its confirm; it registers the
 * person and checks them in as a drop-in, and the payment is then recorded from
 * the roster row ("Record payment").
 *
 * Y8 (D-Y08): on a class session both carry **This session only / Enrol in the
 * class** — the confirm panel for an existing student, the form itself for a
 * new one (enrolled and checked in today; on a later day booked, or enrolled).
 *
 * BUG3: the new-student form starts with what the search above holds (note 7)
 * and with the session's grade and education system, and asks first when what
 * is saved — or the matched person's account — differs from them (note 12).
 *
 * D-BUG3-13: when the student was registered and the session then refused them,
 * the form says exactly that and becomes "Try again" for the same student: the
 * fields go away (they are saved; their page changes them), the join choice
 * stays, and the form's own number keeps a second send from adding anyone.
 */
export function AddAttendeePanel({
  sessionId,
  candidates,
  hasQuery,
  canCheckIn,
  future = false,
  joinChoice = "hidden",
  canBook = true,
  query = "",
  newStudent,
}: {
  sessionId: string;
  candidates: AttendeeCandidate[];
  hasQuery: boolean;
  /** `attendance.record` and `reception.use` — what the check-in itself needs (Y8: or a booking/enrolment on a later day). */
  canCheckIn: boolean;
  /** Y8 — a session on a later day: the new student is booked or enrolled, not checked in. */
  future?: boolean;
  /** Y8 — "Enrol in the class" on offer (a class session), or disabled without `class.manage`. */
  joinChoice?: JoinChoice;
  /** Y8 — `approvals.manage`: book a later session. */
  canBook?: boolean;
  /** The search in the address: what the new-student form starts with. */
  query?: string;
  /** This branch's grades and systems, and the session's own; absent without `student.manage` (no registering here). */
  newStudent?: NewStudentOptions & { study: NewStudentStudy };
}) {
  const t = useTranslations("Sessions.addAttendee");
  const [prefill, setPrefill] = useState<NewStudentPrefill | null>(null);

  function openNewForm() {
    // What the field holds now: a name typed but not yet searched counts.
    const field = document.getElementById(ADD_ATTENDEE_INPUT_ID);
    setPrefill(prefillFromQuery((field instanceof HTMLInputElement ? field.value.trim() : "") || query));
  }

  return (
    <div className="flex flex-col gap-4">
      {hasQuery && canCheckIn ? (
        candidates.length === 0 ? (
          <p className="text-sm text-text-muted">{t("noCandidates")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {candidates.map((candidate) => (
              <ExistingCandidateRow key={candidate.studentProfileId} candidate={candidate} />
            ))}
          </ul>
        )
      ) : null}

      {!newStudent ? null : prefill ? (
        <NewAttendeeForm
          sessionId={sessionId}
          prefill={prefill}
          newStudent={newStudent}
          onDone={() => setPrefill(null)}
          future={future}
          joinChoice={joinChoice}
          canBook={canBook}
        />
      ) : (
        <Button type="button" onClick={openNewForm} variant="outline" className="h-11 px-4 border-dashed w-fit">
          <UserPlus className="size-4" aria-hidden />
          {t("registerNew")}
        </Button>
      )}
    </div>
  );
}

function ExistingCandidateRow({ candidate }: { candidate: AttendeeCandidate }) {
  const t = useTranslations("Sessions.addAttendee");
  const requestCheckIn = useRequestCheckIn();

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium text-text-primary">{candidate.name}</p>
        <p className="text-xs text-text-muted" dir="ltr">
          {candidate.studentCode}
        </p>
      </div>
      <Button
        type="button"
        className="h-11 w-full px-4 sm:w-auto"
        onClick={() =>
          // Search results exclude everyone on the roster and every active
          // enrolment, so a pick here is always a drop-in.
          requestCheckIn({
            id: candidate.studentProfileId,
            name: candidate.name,
            code: candidate.studentCode,
            facts: candidate.facts,
            enrolled: false,
          })
        }
      >
        <UserPlus className="size-4" aria-hidden />
        {t("add")}
      </Button>
    </li>
  );
}

function NewAttendeeForm({
  sessionId,
  prefill,
  newStudent,
  onDone,
  future,
  joinChoice,
  canBook,
}: {
  sessionId: string;
  prefill: NewStudentPrefill;
  newStudent: NewStudentOptions & { study: NewStudentStudy };
  onDone: () => void;
  future: boolean;
  joinChoice: JoinChoice;
  canBook: boolean;
}) {
  const t = useTranslations("Sessions.addAttendee");
  const tErrors = useTranslations("Sessions.errors");
  const tAdded = useTranslations("Students.addedNotPlaced");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(addNewAttendeeAction, IDLE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: (status) => (status === "created" ? tToast("studentAddedToSession") : null) });
  const [dismissedWarning, setDismissedWarning] = useState<object | null>(null);
  const [dismissedMatch, setDismissedMatch] = useState<string | null>(null);
  const [joinAs, setJoinAs] = useState<JoinAs>(future && !canBook && joinChoice === "enabled" ? "enrol" : "session");
  // BUG2 (note 4) — "full" is about joining this session, or about the class: it goes when the choice changes.
  const { answer, question } = useSlotAnswer(state, { joinAs });

  useEffect(() => {
    if (state.status === "created") onDone();
  }, [state.status, onDone]);

  const match =
    state.status === "matchFound" &&
    state.match &&
    state.match.userId !== dismissedMatch
      ? state.match
      : null;
  const warning = answer.gradeWarning && dismissedWarning !== state ? answer.gradeWarning : null;
  const samePerson = useSamePerson(state, pending);
  const registered = state.registeredOnly ?? null;
  // The warning's answer goes with the person already confirmed, or the match would be asked again.
  const linkUserId = match?.userId ?? (warning ? state.match?.userId : null) ?? null;

  // Not a `<form action>`: React empties one when it answers, and a refusal or a question keeps what was typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => formAction(formData));
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-xl border border-border p-4"
      noValidate
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <MutationIdField />
      {samePerson.fields}
      <SlotQuestionField question={question} />
      {linkUserId ? <input type="hidden" name="linkUserId" value={linkUserId} /> : null}

      {warning ? (
        <GradeWarningStep warning={warning} pending={pending} asSubmit takeFocus onCancel={() => setDismissedWarning(state)} />
      ) : null}
      {registered || (answer.error && !answer.gradeWarning) ? (
        <PlaceRefusal answer={answer} registered={registered !== null} place="session">
          {!answer.error
            ? null
            : answer.error === "sessionFull" && answer.errorDate
              ? tErrors("sessionFullOn", { date: answer.errorDate })
              : tErrors(answer.error)}
        </PlaceRefusal>
      ) : null}

      {/* While the question is open the fields wait for its answer; Cancel gives them back. */}
      <div inert={warning !== null} className="flex flex-col gap-4 inert:opacity-60">
      {/* Registered: what was typed is saved. Hidden, not unmounted — it is sent with the next try. */}
      <div className={cn("flex flex-col gap-4", registered && "hidden")}>
      <PersonFields idPrefix="new-attendee" values={prefill} fieldErrors={state.fieldErrors} autoFocus />
      <ContactFields
        idPrefix="new-attendee"
        values={prefill}
        fieldErrors={state.fieldErrors}
        afterEmail={
          <>
            <GradeField
              idPrefix="new-attendee"
              gradeId={offeredValue(newStudent.grades, newStudent.study.gradeId)}
              grades={newStudent.grades}
              fieldErrors={state.fieldErrors}
              noneLabel={newStudent.noneLabel}
            />
            <EducationSystemField
              idPrefix="new-attendee"
              educationSystemId={offeredValue(newStudent.systems, newStudent.study.educationSystemId)}
              systems={newStudent.systems}
              fieldErrors={state.fieldErrors}
              noneLabel={newStudent.noneLabel}
            />
          </>
        }
      />
      </div>

      {joinChoice !== "hidden" ? (
        <JoinChoiceSelector
          value={joinAs}
          onChange={setJoinAs}
          future={future}
          sessionDisabled={future && !canBook}
          enrolDisabled={joinChoice === "noPermission"}
        />
      ) : null}
      </div>

      {samePerson.panel}
      {warning || samePerson.panel ? null : match ? (
        <MatchPanel
          match={match}
          linkLabel={t("linkAsStudent")}
          blocked={false}
          onCancel={() => setDismissedMatch(match.userId)}
          pending={pending}
        />
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <SubmitButton className="w-full sm:w-auto" pending={pending}>
            {registered ? tAdded("tryAgain") : t("add")}
          </SubmitButton>
          {registered ? (
            <LinkButton href={ROUTES.centerStudent(registered.studentProfileId)} className="w-full sm:w-auto">
              {tAdded("open")}
            </LinkButton>
          ) : null}
          <Button type="button" onClick={onDone} variant="outline" className="h-11 px-4 sm:w-auto">
            {registered ? tAdded("close") : t("cancel")}
          </Button>
        </div>
      )}
    </form>
  );
}
