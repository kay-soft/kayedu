"use client";

import { useState, type ReactNode } from "react";
import { Ban, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { AnswerMessage } from "@/components/shared/answer-message";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { IDLE_PEOPLE_STATE, type PeopleActionState } from "@/lib/validation/people";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

/** What the card offers: the page worked it out from what is recorded. `none`: only the reason. */
export type DeleteCardOffer = "delete" | "deactivate" | "none";

/**
 * The danger zone at the foot of a student or teacher page (R10b, docs/04 §5
 * "Detail page"): the one destructive control, set apart from Save instead of
 * sharing a row with it. A two-step confirmation, and the same server actions
 * as everywhere, which re-check the permission and the history.
 *
 * UP2 (D-UP2-3): `children` say what will really happen before anything is
 * pressed, and the button says the same: **Delete** with no history,
 * **Deactivate** with some, and no button once the person is deactivated and
 * cannot be deleted. A record that got its first history while the page was
 * open is refused, changes nothing, and the page is drawn again with the truth.
 *
 * The page renders this only to a role holding the delete permission.
 */
export function DeleteRecordCard({
  offer,
  deleteAction,
  deactivateAction,
  idField,
  recordId,
  title,
  deactivatedToast,
  children,
}: {
  offer: DeleteCardOffer;
  deleteAction: (state: PeopleActionState, formData: FormData) => Promise<PeopleActionState>;
  deactivateAction: (state: PeopleActionState, formData: FormData) => Promise<PeopleActionState>;
  /** The hidden field the actions read the record's id from. */
  idField: "studentProfileId" | "membershipId";
  recordId: string;
  title: string;
  /** What is said once the person is deactivated. */
  deactivatedToast: string;
  children: ReactNode;
}) {
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("People.errors");
  const tToast = useTranslations("Toasts");
  const locale = useLocale();
  const [state, formAction] = useGuardedActionState(
    (previous: PeopleActionState, formData: FormData) =>
      formData.get("act") === "deactivate" ? deactivateAction(previous, formData) : deleteAction(previous, formData),
    IDLE_PEOPLE_STATE,
  );
  useActionFeedback(state, {
    success: (status) => (status === "deleted" ? tToast("deleted") : deactivatedToast),
    redirected: () => tToast("deleted"),
  });
  // What was being confirmed: another offer arriving from the server closes the step.
  const [confirming, setConfirming] = useState<DeleteCardOffer | null>(null);
  const deactivating = offer === "deactivate";

  return (
    <section
      data-delete-offer={offer}
      className="flex flex-col gap-4 rounded-xl border border-danger/30 bg-surface p-4 sm:p-6 lg:flex-row lg:items-start lg:justify-between"
    >
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-text-primary">{title}</h2>
        <div className="mt-1 max-w-prose text-sm text-text-secondary">{children}</div>
      </div>

      {offer === "none" ? null : (
        <form action={formAction} className="flex shrink-0 flex-col gap-3 lg:max-w-sm lg:items-end">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name={idField} value={recordId} />
          <input type="hidden" name="act" value={offer} />

          {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}

          {confirming === offer ? (
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <SubmitButton variant="destructive" className="w-full sm:w-auto">
                {deactivating ? tCommon("deactivateYes") : tCommon("deleteYes")}
              </SubmitButton>
              <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={() => setConfirming(null)}>
                {tCommon("cancel")}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="destructive" className="h-11 w-full gap-2 px-4 lg:w-auto" onClick={() => setConfirming(offer)}>
              {deactivating ? <Ban className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
              {deactivating ? tCommon("deactivate") : tCommon("delete")}
            </Button>
          )}
        </form>
      )}
    </section>
  );
}
