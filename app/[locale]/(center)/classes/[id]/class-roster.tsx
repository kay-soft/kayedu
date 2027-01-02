"use client";

import { Ban, ShieldOff, UserMinus, UserX, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  blockEnrollmentAction,
  removeEnrollmentAction,
  unblockEnrollmentAction,
} from "@/app/[locale]/(center)/classes/actions";
import { ROSTER_SEARCH_INPUT_ID } from "@/components/center/search-input-ids";
import { EnrolForm } from "@/components/center/enrol-form";
import { PrivateStudentBadge } from "@/components/center/private-student";
import { ContactButton } from "@/components/student-contact/contact-button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { Ltr } from "@/components/shared/ltr";
import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { IDLE_CLASS_STATE } from "@/lib/validation/classes";
import { EmptyState } from "@/components/shared/empty-state";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { newestAnswer } from "@/lib/ui/answers";
import { useKeepPlace } from "@/lib/ui/keep-place";

/**
 * Z15 — the lists are card grids that follow the roster card's own width (a
 * container query): one column below 36rem, two to 56rem, three after, so a
 * class of a hundred is a third as tall and nothing is stretched across a
 * 1900px page with two buttons at its far end.
 */
const ROSTER_GRID = "grid grid-cols-1 gap-2 @xl:grid-cols-2 @4xl:grid-cols-3";

export type RosterRow = {
  enrollmentId: string;
  studentProfileId: string;
  name: string;
  studentCode: string;
  /** ADD6: a teacher's private student: whose. The branch has no contact for them. */
  privateOf?: string[];
};

export type BlockedRow = {
  blockId: string;
  studentProfileId: string | null;
  name: string;
  studentCode: string | null;
  reason: string | null;
};

export type EnrollCandidate = {
  studentProfileId: string;
  name: string;
  studentCode: string;
};

/**
 * A class's roster (spec §5 "Reservations / enrollment", "Blocking"): who is
 * actively enrolled and who is blocked from this specific class. Adding to it
 * is `EnrolCandidates` below — capacity and duplicate-enrollment are enforced
 * server-side in `enrollStudentAction`, never trusted from the form. Y8: each
 * candidate's Enrol is the shared `EnrolForm`, with the grade warning step in
 * the row itself and its own errors under it.
 */
export function ClassRoster({
  classGroupId,
  roster,
  blocked,
  canContact,
}: {
  classGroupId: string;
  roster: RosterRow[];
  blocked: BlockedRow[];
  /** ADD3: `student.manage`, which shows a student's phone. */
  canContact: boolean;
}) {
  const t = useTranslations("Classes.roster");
  const tErrors = useTranslations("Classes.errors");
  const locale = useLocale();

  const [removeState, removeAction] = useGuardedActionState(
    removeEnrollmentAction,
    IDLE_CLASS_STATE,
  );
  const [blockState, blockAction] = useGuardedActionState(
    blockEnrollmentAction,
    IDLE_CLASS_STATE,
  );
  const [unblockState, unblockAction] = useGuardedActionState(
    unblockEnrollmentAction,
    IDLE_CLASS_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(removeState, { success: tToast("enrollmentRemoved") });
  useActionFeedback(blockState, { success: tToast("studentBlocked") });
  useActionFeedback(unblockState, { success: tToast("studentUnblocked") });

  const answer = newestAnswer(removeState, blockState, unblockState);
  const error = answer.error;
  // BUG3 (note 8): removing, blocking and unblocking keep the place in the list.
  const rosterRef = useKeepPlace<HTMLUListElement>(roster.length, ROSTER_SEARCH_INPUT_ID);
  const blockedRef = useKeepPlace<HTMLUListElement>(blocked.length, ROSTER_SEARCH_INPUT_ID);

  return (
    <div className="@container flex flex-col gap-6">
      {error ? <AnswerMessage answer={answer}>{tErrors(error)}</AnswerMessage> : null}

      <div>
        <p className="mb-2 text-sm font-medium text-text-primary">
          {t("activeTitle", { count: roster.length })}
        </p>
        {roster.length === 0 ? (
          <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />
        ) : (
          <ul ref={rosterRef} className={ROSTER_GRID}>
            {roster.map((row) => (
              <li
                key={row.enrollmentId}
                className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-border p-3"
              >
                <div className="min-w-0 flex-[1_1_7rem]">
                  <Link
                    href={ROUTES.centerStudent(row.studentProfileId)}
                    title={row.name}
                    className="block truncate text-[13px] leading-5 font-medium text-brand hover:underline"
                  >
                    {row.name}
                  </Link>
                  <p className="text-xs text-text-secondary">
                    <Ltr>{row.studentCode}</Ltr>
                  </p>
                  {row.privateOf ? <PrivateStudentBadge teachers={row.privateOf} className="mt-1" /> : null}
                </div>

                {/* Remove ends an enrolment and Block is a sanction: both ask
                    first, and say what follows (docs/04 §14.6). UI1: rare verbs, so
                    quiet ones beside the name, not two filled buttons per student. */}
                <div className="-me-2 flex shrink-0">
                  {canContact && !row.privateOf ? <ContactButton studentProfileId={row.studentProfileId} name={row.name} place={{ kind: "class", classGroupId }} icon /> : null}
                  <ConfirmAction
                    label={t("remove")}
                    icon={<UserMinus className="size-4" aria-hidden />}
                    variant="ghost"
                    triggerClassName="px-2 text-text-secondary"
                    title={t("removeConfirm.title", { name: row.name })}
                    description={t("removeConfirm.body")}
                    action={removeAction}
                    fields={{ locale, enrollmentId: row.enrollmentId }}
                  />
                  <ConfirmAction
                    label={t("block")}
                    icon={<Ban className="size-4" aria-hidden />}
                    variant="ghost"
                    triggerClassName="px-2 text-danger-fg"
                    title={t("blockConfirm.title", { name: row.name })}
                    description={t("blockConfirm.body")}
                    action={blockAction}
                    fields={{ locale, classGroupId, studentProfileId: row.studentProfileId }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-border pt-4">
        <p className="mb-2 text-sm font-medium text-text-primary">
          {t("blockedTitle", { count: blocked.length })}
        </p>
        {blocked.length === 0 ? (
          <EmptyState compact icon={<ShieldOff />} title={t("blockedEmpty")} description={t("blockedEmptyHint")} />
        ) : (
          <ul ref={blockedRef} className={ROSTER_GRID}>
            {blocked.map((row) => (
              <li
                key={row.blockId}
                className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] leading-5 font-medium text-text-primary" title={row.name}>
                    {row.studentProfileId ? (
                      <Link
                        href={ROUTES.centerStudent(row.studentProfileId)}
                        className="text-brand hover:underline"
                      >
                        {row.name}
                      </Link>
                    ) : (
                      row.name
                    )}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                    {row.studentCode ? <span dir="ltr">{row.studentCode}</span> : null}
                    {row.reason ? <span>{row.reason}</span> : null}
                  </p>
                </div>
                <form action={unblockAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="blockId" value={row.blockId} />
                  <SubmitButton variant="outline" className="w-full">
                    <UserX className="size-4" />
                    {t("unblock")}
                  </SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Who the roster search found, directly under the search (BUG3, note 8: they
 * had been under the whole roster, so a pick showed nothing where the person
 * was looking). They come from the address on the server — no client fetching.
 */
export function EnrolCandidates({
  classGroupId,
  candidates,
  query,
}: {
  classGroupId: string;
  candidates: EnrollCandidate[];
  query: string;
}) {
  const t = useTranslations("Classes.roster");
  const listRef = useKeepPlace<HTMLUListElement>(candidates.length, ROSTER_SEARCH_INPUT_ID);
  if (query.trim().length === 0) return null;

  return (
    <div className="@container">
      <p className="mb-2 text-sm font-medium text-text-primary">{t("candidatesTitle")}</p>
      {candidates.length === 0 ? <p className="text-sm text-text-muted">{t("noCandidates")}</p> : null}
      <ul ref={listRef} className={candidates.length === 0 ? "hidden" : ROSTER_GRID}>
        {candidates.map((candidate) => (
          <li
            key={candidate.studentProfileId}
            className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3 has-[[role=alertdialog]]:col-span-full"
          >
            <div className="min-w-0">
              <p className="truncate text-[13px] leading-5 font-medium text-text-primary" title={candidate.name}>
                {candidate.name}
              </p>
              <p className="text-xs text-text-muted" dir="ltr">
                {candidate.studentCode}
              </p>
            </div>
            {/* Grows to the row's full width when the grade warning opens in it. */}
            <EnrolForm
              studentProfileId={candidate.studentProfileId}
              classGroupId={classGroupId}
              source="class"
              className="shrink-0 has-[[role=alertdialog]]:basis-full"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
