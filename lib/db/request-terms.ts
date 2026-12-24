import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:teacher-requests`' home, `check:approvals`,
// runs this module outside the Next.js runtime.
import { systemDefaults, type SystemCut } from "../catalog.ts";
import { centerCutError, splitShare } from "../money.ts";
import { centerEducationSystemById, isOffered, isOfferedEverywhere } from "./catalog.ts";

/**
 * What a teacher's class or session request is told and held to before a
 * branch sees it (AA4): the branch's cut for the chosen education system, and
 * the catalog rule.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type RequestTerms = {
  /** The branch's default price on this system, piastres; null = none set. */
  usualPrice: number | null;
  /** Its default cut; null = it sets one when it approves. */
  cut: SystemCut | null;
  /** The teacher's price split by that cut — null until there is both, or when the cut is above the price. */
  split: { price: number; branchTakes: number; teacherReceives: number } | null;
  /** A fixed cut that is more than the price typed (the branch could not save it). */
  cutAbovePrice: boolean;
};

const NOTHING: RequestTerms = { usualPrice: null, cut: null, split: null, cutAbovePrice: false };

/**
 * T20 / T55 (D-AA4-12) — "This branch's cut for IGCSE: 50 EGP per student. You
 * set 200 EGP → the branch takes 50 EGP → you receive 150 EGP." The cut is the
 * branch's own default for the system, else the catalog's (`systemDefaults`),
 * and the split is `lib/money.ts`'s — worked out **here, on the server**, never
 * in the browser (CLAUDE.md rule 3). A preview: the branch sets the real price
 * and cut when it approves. AA14 (U4): the request keeps the cut it showed
 * (`shownCut`), so a different one goes back to the teacher to confirm. A
 * system the branch has not picked has no default yet. The caller has already
 * checked that this teacher may ask this branch.
 */
export async function requestTerms(
  db: Db,
  input: { centerId: string; educationSystemId: string; price: number | null },
): Promise<RequestTerms> {
  const system = await centerEducationSystemById(db, input.centerId, input.educationSystemId);
  if (!system || !system.active || !system.catalogActive) return NOTHING;
  const { price: usualPrice, cut } = systemDefaults(system);
  if (!cut || input.price === null || input.price <= 0) return { ...NOTHING, usualPrice, cut };
  const cutAbovePrice = centerCutError(input.price, cut.type, cut.value) === "fixedAbovePrice";
  if (cutAbovePrice) return { usualPrice, cut, split: null, cutAbovePrice };
  const { centerShare, teacherShare } = splitShare(input.price, cut.type, cut.value);
  return {
    usualPrice,
    cut,
    split: { price: input.price, branchTakes: centerShare, teacherReceives: teacherShare },
    cutAbovePrice: false,
  };
}

/** The branch's default cut on a system, as a teacher is shown it before asking; null = none, the branch sets one. */
export async function defaultCut(db: Db, centerId: string, educationSystemId: string | null): Promise<SystemCut | null> {
  if (!educationSystemId) return null;
  return (await requestTerms(db, { centerId, educationSystemId, price: null })).cut;
}

export type RequestCatalogPick = {
  educationSystemId: string | null;
  gradeId: string | null;
  subjectId: string | null;
};

/**
 * The catalog rule every request passes (R8, AA4 `isOffered`), naming the field
 * that fails: each entry on its own (picked here and on offer), then the three
 * together against the branch's limits. `centerId` null — a branch where the
 * teacher is not a member yet — holds the pick to the global catalog only: its
 * form offers nothing narrower, and the branch decides at approval.
 */
export async function requestCatalogRefusal(
  db: Db,
  centerId: string | null,
  pick: RequestCatalogPick,
): Promise<Record<string, string> | null> {
  const offered = (system: string | null, grade: string | null, subject: string | null) =>
    centerId ? isOffered(db, centerId, system, grade, subject) : isOfferedEverywhere(db, system, grade, subject);
  const { educationSystemId, gradeId, subjectId } = pick;
  if (!(await offered(educationSystemId, null, null))) return { educationSystemId: "notFound" };
  if (!(await offered(null, gradeId, null))) return { gradeId: "notFound" };
  if (!(await offered(null, null, subjectId))) return { subjectId: "notFound" };
  return (await offered(educationSystemId, gradeId, subjectId)) ? null : { subjectId: "subjectNotInGrade" };
}
