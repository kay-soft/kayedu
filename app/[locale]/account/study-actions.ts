"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { setAccountGrade } from "@/lib/db/account-study";
import { prisma } from "@/lib/db/client";
import { presentGradeBlockers } from "@/lib/grade-blockers";
import { ROUTES } from "@/lib/routes";
import { studyDetailsSchema, type StudyDetailsState } from "@/lib/validation/account";
import { fieldErrorsFrom } from "@/lib/validation/form";

/**
 * Sets the caller's own account grade and education system (F4, AA4) — from
 * onboarding's "Your studies" (both required) and Account → Study details. The
 * acting user is always the session's, never a form field. It writes
 * `User.gradeId` and `User.educationSystemId` and nothing else: no branch
 * record, no enrolment (`lib/db/account-study.ts`). Not sensitive money/permission
 * data, so no audit row — the same as the rest of the profile.
 *
 * Y18 (D-Y18): refused while classes of the current account grade are running
 * (`classesRunning`, with each class and its Leave class link); a change also
 * answers this year's year-end prompt (CHANGED).
 */
export async function saveStudyDetailsAction(
  _state: StudyDetailsState,
  formData: FormData,
): Promise<StudyDetailsState> {
  const user = await getCurrentUser();
  if (!user) return { error: "failed" };

  const parsed = studyDetailsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };

  const { locale, gradeId, educationSystemId } = parsed.data;
  const result = await setAccountGrade(prisma, user.id, gradeId, undefined, undefined, educationSystemId);
  if (!result.ok) {
    return result.error === "classesRunning"
      ? { error: "classesRunning", blockers: presentGradeBlockers(result.blockers, locale) }
      : { fieldErrors: { [result.field ?? "gradeId"]: "failed" } };
  }

  revalidatePath(`/${locale}${ROUTES.account}`);
  revalidatePath(`/${locale}${ROUTES.studentDiscover}`);
  // The year-end dialog and the bell read the account grade on every page.
  revalidatePath(`/${locale}`, "layout");
  return { status: "saved" };
}
