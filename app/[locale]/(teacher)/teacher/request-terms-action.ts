"use server";

import { assistantActionScope, scopeBranches } from "@/lib/auth/assistant-context";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { requestTerms, type RequestTerms } from "@/lib/db/request-terms";
import { requestRefusal, teacherRequestStanding } from "@/lib/db/teacher-requests";
import { MAX_PRICE_PIASTRES, parseEgpToPiastres } from "@/lib/money";
import { requestTermsSchema } from "@/lib/validation/teacher";

/**
 * The branch's cut and the live split beside a request's price (AA4, T20/T55;
 * D-AA4-12). Read only, and answered only where this request could be sent: the
 * signed-in teacher passes `requestRefusal` at that branch, or — on an
 * assistant's page — the branch is one they may file at for this teacher
 * (`requests.manage`). Anyone else gets null, as does a price that is not an
 * amount yet (the form's own error says so on submit).
 */
export async function requestTermsAction(input: {
  centerId: string;
  educationSystemId: string;
  price: string;
  teacherId?: string;
}): Promise<RequestTerms | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const parsed = requestTermsSchema.safeParse(input);
  if (!parsed.success) return null;
  const { centerId, educationSystemId, price, teacherId } = parsed.data;

  if (teacherId) {
    const scope = await assistantActionScope(teacherId);
    if (!scope || !scopeBranches(scope, "requests.manage").some((branch) => branch.centerId === centerId)) return null;
  } else if (requestRefusal(await teacherRequestStanding(prisma, centerId, user.id))) {
    return null;
  }
  return requestTerms(prisma, {
    centerId,
    educationSystemId,
    price: price === "" ? null : parseEgpToPiastres(price, MAX_PRICE_PIASTRES),
  });
}
