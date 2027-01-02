import type { Prisma, PrismaClient } from "@prisma/client";

import { ACCOUNT_TABS, EVERYONES_TABS, type AccountTab, type OfferTab } from "../account-tabs.ts";
import { premiumStatus } from "../auth/premium.ts";
import { hasDefaultSubject } from "./account.ts";
import { showsStudyDetails } from "./account-study.ts";
import { effectiveAssistantLinks } from "./assistants.ts";
import { familyViewsOf } from "./parents.ts";
import { hasSignatureRow } from "./signatures.ts";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Which tabs of Account this person has (BUG9, D-BUG9-6), in their order. Each
 * condition is the one its section already had, asked in the same place, so a tab
 * that is there is never empty and one that is not there held nothing for them.
 *
 * "Teacher" asks `hasDefaultSubject` alone: whoever has the portal history
 * (`hasTeacherMembership`) has a subject too.
 */
export async function accountTabsFor(db: Db, user: Parameters<typeof showsStudyDetails>[1]): Promise<AccountTab[]> {
  const [family, study, teacher, signature] = await Promise.all([
    familyViewsOf(db, user.id),
    showsStudyDetails(db, user),
    hasDefaultSubject(db, user),
    hasSignatureRow(db, user.id),
  ]);
  const own: Partial<Record<AccountTab, boolean>> = {
    family: family.showParentView || family.showStudentView,
    study,
    teacher,
    signature,
  };
  return ACCOUNT_TABS.filter((tab) => EVERYONES_TABS.includes(tab) || own[tab] === true);
}

/**
 * Which of the two offers this person has not taken (UP1, D-UP1-7), asked as the
 * sections ask it: no assistant role that works now, no premium now or already
 * given for later. Words only, and only about themselves.
 */
export async function accountOffersFor(
  db: PrismaClient,
  user: { id: string } & Parameters<typeof premiumStatus>[0],
  now: Date = new Date(),
): Promise<OfferTab[]> {
  const links = await effectiveAssistantLinks(db, user.id, now);
  const status = premiumStatus(user, now).kind;
  return [...(links.length === 0 ? (["assistants"] as const) : []), ...(status === "none" || status === "expired" ? (["premium"] as const) : [])];
}
