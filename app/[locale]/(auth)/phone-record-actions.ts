"use server";

import { revalidatePath } from "next/cache";

import { clientIp } from "@/lib/auth/request-ip";
import { getCurrentUser } from "@/lib/auth/session";
import { setAlsoStudies } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { answerNotMe, answerThatsMe, undoNotMe } from "@/lib/db/phone-questions";
import { answerShareAsk } from "@/lib/db/student-phone";
import { redirect } from "@/lib/i18n/navigation";
import { checkRateLimits } from "@/lib/rate-limit";
import {
  alsoStudiesSchema,
  phoneRecordSchema,
  phoneShareSchema,
  phoneUndoSchema,
  type PhoneRecordsState,
} from "@/lib/validation/phone-records";

/**
 * The answers to "Is this you?" (GO3, D-GO3) — the questions page and Account.
 * Every action takes the person from the session and never from the form; the
 * record is looked up among the questions open **for that account** only, inside
 * the write's own transaction (`lib/db/phone-questions.ts`), so another person's
 * record, a taken one and one that never existed all answer "gone".
 */
async function caller(): Promise<{ id: string } | null> {
  const user = await getCurrentUser();
  return user ? { id: user.id } : null;
}

/** Per account and, since FIX2 (D-FIX2-8), per network. */
const allowed = async (userId: string): Promise<boolean> =>
  checkRateLimits([
    { name: "phoneAnswerPerUser", key: userId },
    { name: "phoneAnswerPerIp", key: await clientIp() },
  ]);

/** What an answer changes is everywhere she goes: her portals, the switcher, the bell. */
function revalidateAll(locale: string): void {
  revalidatePath(`/${locale}`, "layout");
}

export async function thatsMeAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await caller();
  const parsed = phoneRecordSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "gone" };
  if (!(await allowed(user.id))) return { error: "rateLimited" };
  const { locale, recordId } = parsed.data;
  const result = await answerThatsMe(prisma, { userId: user.id, recordId });
  revalidateAll(locale);
  if (!result.ok) return { error: result.error };
  // A teacher whose history came along is another person from now on (D-GO3-6):
  // this request already read the old one, so what follows is a new request.
  if (result.userId !== user.id) redirect({ href: "/", locale });
  return { status: "yes" };
}

export async function notMeAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await caller();
  const parsed = phoneRecordSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "gone" };
  if (!(await allowed(user.id))) return { error: "rateLimited" };
  const result = await answerNotMe(prisma, { userId: user.id, recordId: parsed.data.recordId });
  revalidateAll(parsed.data.locale);
  return result.ok ? { status: "no" } : { error: result.error };
}

export async function undoNotMeAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await caller();
  const parsed = phoneUndoSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "tooLate" };
  if (!(await allowed(user.id))) return { error: "rateLimited" };
  const result = await undoNotMe(prisma, { userId: user.id, answerId: parsed.data.answerId });
  revalidateAll(parsed.data.locale);
  return result.ok ? { status: "undone" } : { error: result.error };
}

/** "I also study at a center" (D-GO3-8), after its one confirm step. It opens nothing. */
export async function alsoStudiesAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await caller();
  const parsed = alsoStudiesSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "failed" };
  if (!(await allowed(user.id))) return { error: "rateLimited" };
  await setAlsoStudies(prisma, user.id);
  revalidateAll(parsed.data.locale);
  return { status: "also" };
}

/** "Send it to your centers?" (D-GO3-9): asked once, and No tells nobody. */
export async function sharePhoneAction(_state: PhoneRecordsState, formData: FormData): Promise<PhoneRecordsState> {
  const user = await caller();
  const parsed = phoneShareSchema.safeParse(Object.fromEntries(formData));
  if (!user || !parsed.success) return { error: "failed" };
  if (!(await allowed(user.id))) return { error: "rateLimited" };
  const result = await answerShareAsk(prisma, { userId: user.id, send: parsed.data.send });
  revalidateAll(parsed.data.locale);
  if (!result.ok) return { error: result.error };
  return { status: result.sentTo > 0 ? "sent" : "notSent" };
}
