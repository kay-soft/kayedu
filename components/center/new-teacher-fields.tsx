"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { lookupPersonByPhoneAction } from "@/app/[locale]/(center)/teachers/actions";
import { ContactFields } from "@/components/center/contact-fields";
import { DefaultSubjectField } from "@/components/center/default-subject-field";
import { MatchPanel } from "@/components/center/match-panel";
import { PersonFields } from "@/components/center/person-fields";
import { PhoneLookupField } from "@/components/center/phone-lookup-field";
import { SectionHeader } from "@/components/shared/section-header";
import { ToggleRow } from "@/components/settings/toggle-row";
import type { MatchCandidate } from "@/lib/validation/people";
import { useDraftState } from "@/lib/client/form-draft";

/**
 * The fields of "add a teacher", shared by the Add teacher dialog
 * (`TeacherForm`) and the class dialog's "New teacher" (R6) — one set of
 * components and one zod schema (`teacherCreateSchema`), not a fork: the phone
 * lookup, the local name, the contact fields, and the duplicate-match flow.
 *
 * If the phone or email already belongs to someone on the platform, the
 * action returns the match (`serverMatch`) instead of writing anything: the
 * `MatchPanel` names them, and its "Use this person" button re-submits the
 * enclosing form carrying `linkUserId`, which links a **membership** at this
 * centre to the existing person (spec §5) — never a second identity. The
 * phone lookup does the same up front and pre-fills the form. The parent is
 * told, through `onPendingChange`, while a match is waiting to be confirmed so
 * it can hold its own submit back.
 */
export function NewTeacherFields({
  idPrefix,
  fieldErrors,
  serverMatch,
  showHeader = true,
  onPendingChange,
  pending,
  lookupBranchId,
  openToRequests,
  subjects,
  onDefaultSubjectChange,
}: {
  /** BUG3 (note 16): the subjects this branch offers, for **Default subject**. */
  subjects: { value: string; label: string }[];
  /** The class dialog fills its own empty subject from it. */
  onDefaultSubjectChange?: (subjectId: string) => void;
  /**
   * AA2 (T52): the target branch takes requests from any teacher, so "Trusted
   * teacher" shows on and cannot be changed here. What is stored is still the
   * default (trusted), and decides once the setting is off.
   */
  openToRequests: boolean;
  /**
   * F1: the branch the Add teacher form targets, when it is not the active
   * one — the phone lookup runs there (the action re-resolves it).
   */
  lookupBranchId?: string;
  idPrefix: string;
  /** Keys under `People.errors`. */
  fieldErrors?: Record<string, string>;
  serverMatch?: MatchCandidate | null;
  showHeader?: boolean;
  onPendingChange?: (pending: boolean) => void;
  /** The enclosing form is submitting — shown on the match panel's button. */
  pending?: boolean;
}) {
  const t = useTranslations("Teachers");
  const [dismissedMatch, setDismissedMatch] = useState<string | null>(null);
  const [linkedMatch, setLinkedMatch] = useDraftState<MatchCandidate | null>(`${idPrefix}.linkedMatch`, null);

  const match = serverMatch && serverMatch.userId !== dismissedMatch ? serverMatch : null;
  const linkUserId = linkedMatch?.userId ?? match?.userId ?? null;
  const [trusted, setTrusted] = useDraftState(`${idPrefix}.trusted`, true);
  // The flag is written only when a membership is created; someone who already
  // teaches here keeps theirs, so the switch is not offered (U1).
  const linksExistingTeacher = (linkedMatch ?? match)?.existingHere === "teacher";

  useEffect(() => {
    onPendingChange?.(match !== null);
  }, [match, onPendingChange]);

  return (
    <div className="flex flex-col gap-3">
      {/* Present once staff confirm the match — this is what links. */}
      {linkUserId ? <input type="hidden" name="linkUserId" value={linkUserId} /> : null}

      {!linkedMatch ? (
        <PhoneLookupField
          lookup={lookupBranchId ? (phone) => lookupPersonByPhoneAction(phone, lookupBranchId) : lookupPersonByPhoneAction}
          onMatch={setLinkedMatch}
        />
      ) : null}

      {showHeader ? (
        <SectionHeader title={t("contactTitle")} description={t("contactDescription")} />
      ) : null}
      <PersonFields
        key={`person-${linkedMatch?.userId ?? "new"}`}
        idPrefix={idPrefix}
        values={
          linkedMatch?.name
            ? {
                firstName: linkedMatch.name.split(" ")[0],
                lastName: linkedMatch.name.split(" ").slice(1).join(" "),
              }
            : undefined
        }
        fieldErrors={fieldErrors}
      />
      <ContactFields
        key={`contact-${linkedMatch?.userId ?? "new"}`}
        idPrefix={idPrefix}
        values={linkedMatch ? { phone: linkedMatch.phone ?? "", email: linkedMatch.email ?? "" } : undefined}
        fieldErrors={fieldErrors}
        atLeastOneRequired
        // R10b: the match reads straight after the phone that produced it.
        belowPhone={
          match ? (
            <MatchPanel
              match={match}
              linkLabel={t("linkAsTeacher")}
              blocked={match.existingHere === "teacher"}
              onCancel={() => setDismissedMatch(match.userId)}
              pending={pending}
            />
          ) : null
        }
      />

      {linksExistingTeacher ? null : (
        <>
          <DefaultSubjectField
            id={`${idPrefix}-defaultSubjectId`}
            subjects={subjects}
            error={fieldErrors?.defaultSubjectId}
            onValueChange={onDefaultSubjectChange}
          />
          {/* An explicit value, so an untouched form posts "true", not nothing. */}
          <input type="hidden" name="isTrustedTeacher" value={trusted ? "true" : "false"} />
          <ToggleRow
            name={`${idPrefix}-trusted`}
            label={t("trusted.createLabel")}
            description={openToRequests ? t("trusted.openHint") : t("trusted.createDescription")}
            checked={openToRequests || trusted}
            onCheckedChange={setTrusted}
            disabled={openToRequests}
          />
        </>
      )}
    </div>
  );
}
