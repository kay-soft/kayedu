"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCurrentUser, getSessionClaims } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { recordYearDecision } from "@/lib/db/school-year";
import { presentGradeBlockers } from "@/lib/grade-blockers";
import { YEAR_PROMPT_LATER_COOKIE, YEAR_PROMPT_NO_SESSION } from "@/lib/ui/year-prompt-cookie";
import {
  yearDecisionSchema,
  yearLaterSchema,
  type YearDecisionState,
} from "@/lib/validation/school-year";

/**
 * The year-end prompt (Y18, D-Y18) — from the dialog at sign-in and from
 * Account → Study details. The acting user is always the session's. "Move"
 * changes the account grade only (`User.gradeId`; no branch record — the
 * two-layer rule) and records MOVED; "Stay" records STAYED. Both re-derive the
 * prompt on the server and refuse one that is no longer owed (`notPending`).
 * Not money, permissions or attendance: no audit row, like the rest of the
 * account grade.
 */
export async function decideYearAction(_state: YearDecisionState, formData: FormData): Promise<YearDecisionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "failed" };

  const parsed = yearDecisionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notPending" };
  const { locale, systemId, yearKey, decision } = parsed.data;

  const result = await recordYearDecision(prisma, user.id, { systemId, yearKey, decision });
  if (!result.ok) {
    return result.error === "classesRunning"
      ? { error: "classesRunning", blockers: presentGradeBlockers(result.blockers, locale) }
      : { error: result.error };
  }

  revalidatePath(`/${locale}`, "layout");
  return { status: result.decision === "MOVED" ? "moved" : "stayed" };
}

/**
 * "Remind me later": writes nothing to the database — only a cookie naming this
 * sign-in, so the dialog asks again at the next one. With `next` (a class's My
 * classes page, from a blocked Move's Leave class link) the student is taken
 * there with the dialog out of the way.
 */
export async function remindYearLaterAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const parsed = yearLaterSchema.safeParse(Object.fromEntries(formData));
  const claims = await getSessionClaims();
  const store = await cookies();
  store.set(YEAR_PROMPT_LATER_COOKIE, claims.sessionId ?? YEAR_PROMPT_NO_SESSION, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  // Setting a cookie in a Server Action already re-renders the page without the dialog.
  if (parsed.success && parsed.data.next) redirect(`/${parsed.data.locale}${parsed.data.next}`);
}
