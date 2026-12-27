"use client";

import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { addNewAttendeeAction } from "@/app/[locale]/(center)/sessions/actions";
import { useRequestCheckIn } from "@/app/[locale]/(center)/sessions/[id]/session-check-in-provider";
import type { JoinChoice } from "@/app/[locale]/(center)/reception/actions";
import { ContactFields } from "@/components/center/contact-fields";
import { JoinChoiceSelector } from "@/components/center/join-choice-selector";
import { MatchPanel } from "@/components/center/match-panel";
import { PersonFields } from "@/components/center/person-fields";
import { FormMessage } from "@/components/shared/form-message";
import { SlotQuestionField, useSlotAnswer } from "@/components/shared/slot-question";
import { SubmitButton } from "@/components/shared/submit-button";
import { IDLE_SESSION_STATE } from "@/lib/validation/sessions";
import { Button } from "@/components/ui/button";
import { useGuardedActionState } from "@/lib/ui/action-feedback";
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
 * A brand-new registration has no grade here, so it has no grade check.
 */
export function AddAttendeePanel({
  sessionId,
  candidates,
  hasQuery,
  canCheckIn,
  future = false,
  joinChoice = "hidden",
  canBook = true,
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
}) {
  const t = useTranslations("Sessions.addAttendee");
  const [showNewForm, setShowNewForm] = useState(false);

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

      {showNewForm ? (
        <NewAttendeeForm
          sessionId={sessionId}
          onDone={() => setShowNewForm(false)}
          future={future}
          joinChoice={joinChoice}
          canBook={canBook}
        />
      ) : (
        <Button type="button" onClick={() => setShowNewForm(true)} variant="outline" className="h-11 px-4 border-dashed w-fit">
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
  onDone,
  future,
  joinChoice,
  canBook,
}: {
  sessionId: string;
  onDone: () => void;
  future: boolean;
  joinChoice: JoinChoice;
  canBook: boolean;
}) {
  const t = useTranslations("Sessions.addAttendee");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(addNewAttendeeAction, IDLE_SESSION_STATE);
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

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-xl border border-border p-4"
      noValidate
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <SlotQuestionField question={question} />
      {match ? <input type="hidden" name="linkUserId" value={match.userId} /> : null}

      {answer.error ? (
        <FormMessage>
          {answer.error === "sessionFull" && answer.errorDate
            ? tErrors("sessionFullOn", { date: answer.errorDate })
            : tErrors(answer.error)}
        </FormMessage>
      ) : null}

      <PersonFields idPrefix="new-attendee" fieldErrors={state.fieldErrors} autoFocus />
      <ContactFields idPrefix="new-attendee" fieldErrors={state.fieldErrors} />

      {joinChoice !== "hidden" ? (
        <JoinChoiceSelector
          value={joinAs}
          onChange={setJoinAs}
          future={future}
          sessionDisabled={future && !canBook}
          enrolDisabled={joinChoice === "noPermission"}
        />
      ) : null}

      {match ? (
        <MatchPanel
          match={match}
          linkLabel={t("linkAsStudent")}
          blocked={false}
          onCancel={() => setDismissedMatch(match.userId)}
        />
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <SubmitButton className="w-full sm:w-auto">{t("add")}</SubmitButton>
          <Button type="button" onClick={onDone} variant="outline" className="h-11 px-4 sm:w-auto">
            {t("cancel")}
          </Button>
        </div>
      )}
    </form>
  );
}
