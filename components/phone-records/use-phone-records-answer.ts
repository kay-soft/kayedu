"use client";

import { useTranslations } from "next-intl";

import { useDepartingActionState } from "@/lib/ui/action-feedback";
import { IDLE_PHONE_RECORDS_STATE, type PhoneRecordsState } from "@/lib/validation/phone-records";

const DONE = {
  yes: "yesDone",
  child: "childDone",
  no: "noDone",
  undone: "account.undone",
  also: "account.alsoDone",
  sent: "share.sent",
  notSent: "share.notSent",
} as const satisfies Record<NonNullable<PhoneRecordsState["status"]>, string>;

/** One answer of GO3: every one of them leaves the page with its control, so it is said as it arrives. */
export function usePhoneRecordsAnswer(action: (state: PhoneRecordsState, formData: FormData) => Promise<PhoneRecordsState>) {
  const t = useTranslations("PhoneRecords");
  const [, dispatch, pending] = useDepartingActionState(action, IDLE_PHONE_RECORDS_STATE, {
    success: (status) => t(DONE[status as keyof typeof DONE]),
    error: (key) => t(`errors.${key as NonNullable<PhoneRecordsState["error"]>}`),
  });
  return [dispatch, pending] as const;
}
