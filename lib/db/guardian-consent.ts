import type { GuardianConsentMethod, Prisma, PrismaClient } from "@prisma/client";

// Relative imports: `check:people` and `check:parent` run this outside Next.
import { guardianConsentState, type GuardianConsentState } from "../guardian-consent.ts";
import { writeAuditRow } from "./audit-row.ts";
import { activeChildLinks } from "./parents.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

type Tx = Prisma.TransactionClient;

/**
 * **The one writer of a guardian's consent (GO1, D-GO1-7).** One branch's own
 * record of one student (`StudentProfile`), always inside its `centerId`; it
 * never touches another branch's record or the account. Two people write it:
 *
 * - **staff** holding `student.manage` (checked by the action) — whether it is
 *   needed, that a signed paper was received, or that a recorded consent is
 *   taken back;
 * - **a linked parent**, from their own account, for a child on their own list
 *   (`confirmConsentAsParent`).
 *
 * Every change is audited `student.consent` on the same transaction: the
 * student's record id, yes/no and the method — never a name (D-20).
 */
export type ConsentResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: "notFound" | "alreadyReceived" | "notReceived" | "notNeeded" };

const CONSENT_SELECT = {
  id: true,
  guardianConsentNeeded: true,
  guardianConsentMethod: true,
  user: { select: { declaredUnder15: true } },
} satisfies Prisma.StudentProfileSelect;

type ConsentRow = Prisma.StudentProfileGetPayload<{ select: typeof CONSENT_SELECT }>;

/** Reads this branch's record under a row lock, so two answers at once are taken one after the other. */
async function lockRecord(tx: Tx, centerId: string, studentProfileId: string): Promise<ConsentRow | null> {
  await tx.$queryRaw`SELECT "id" FROM "StudentProfile" WHERE "id" = ${studentProfileId} AND "centerId" = ${centerId} FOR UPDATE`;
  return tx.studentProfile.findFirst({ where: scopedWhere(centerId, { id: studentProfileId }), select: CONSENT_SELECT });
}

async function write(
  tx: Tx,
  input: { centerId: string; actorUserId: string; row: ConsentRow },
  data: {
    guardianConsentNeeded?: boolean | null;
    guardianConsentMethod?: GuardianConsentMethod | null;
    guardianConsentAt?: Date | null;
    guardianConsentByUserId?: string | null;
  },
): Promise<void> {
  const { row } = input;
  await tx.studentProfile.updateMany({ where: scopedWhere(input.centerId, { id: row.id }), data });
  const snapshot = (value: Pick<ConsentRow, "guardianConsentNeeded" | "guardianConsentMethod">) => ({
    needed: value.guardianConsentNeeded,
    method: value.guardianConsentMethod,
  });
  await writeAuditRow(tx, {
    centerId: input.centerId,
    actorUserId: input.actorUserId,
    action: "student.consent",
    entityType: "StudentProfile",
    entityId: row.id,
    before: snapshot(row),
    after: snapshot({
      guardianConsentNeeded: data.guardianConsentNeeded === undefined ? row.guardianConsentNeeded : data.guardianConsentNeeded,
      guardianConsentMethod: data.guardianConsentMethod === undefined ? row.guardianConsentMethod : data.guardianConsentMethod,
    }),
  });
}

export type StaffConsentChange = "needed" | "notNeeded" | "received" | "removed";

/** Staff's four answers on the student's page. The caller has checked `student.manage`. */
export async function changeConsentAsStaff(
  db: PrismaClient,
  input: { centerId: string; actorUserId: string; studentProfileId: string; change: StaffConsentChange },
  now: Date = new Date(),
): Promise<ConsentResult> {
  return db.$transaction(async (tx): Promise<ConsentResult> => {
    const row = await lockRecord(tx, input.centerId, input.studentProfileId);
    if (!row) return { ok: false, error: "notFound" };
    const target = { centerId: input.centerId, actorUserId: input.actorUserId, row };
    switch (input.change) {
      case "needed":
      case "notNeeded": {
        const needed = input.change === "needed";
        if (row.guardianConsentNeeded === needed) return { ok: true, changed: false };
        await write(tx, target, { guardianConsentNeeded: needed });
        return { ok: true, changed: true };
      }
      case "received":
        if (row.guardianConsentMethod) return { ok: false, error: "alreadyReceived" };
        await write(tx, target, {
          guardianConsentMethod: "SIGNED_PAPER",
          guardianConsentAt: now,
          guardianConsentByUserId: input.actorUserId,
        });
        return { ok: true, changed: true };
      case "removed":
        if (!row.guardianConsentMethod) return { ok: false, error: "notReceived" };
        await write(tx, target, { guardianConsentMethod: null, guardianConsentAt: null, guardianConsentByUserId: null });
        return { ok: true, changed: true };
    }
  }, WRITE_TRANSACTION_OPTIONS);
}

/**
 * The parent portal's one write: a linked parent confirms for one child at one
 * branch. The child is looked up on **the signed-in parent's own list** (an
 * ACTIVE link, an active record at a reachable branch), never trusted from the
 * form, and a teacher's private workspace is not a branch record. Only a
 * consent the branch is still waiting for can be confirmed; a parent cannot
 * take one back here (they ask the branch, which records it).
 */
export async function confirmConsentAsParent(
  db: PrismaClient,
  input: { parentUserId: string; studentProfileId: string },
  now: Date = new Date(),
): Promise<ConsentResult> {
  return db.$transaction(async (tx): Promise<ConsentResult> => {
    const links = await activeChildLinks(tx, input.parentUserId);
    const child = links
      .flatMap((link) => link.studentUser.studentProfiles)
      // ADD7 (D-ADD7-4): a consent is the branch's own record, so never from a parent who is here through a teacher's number only.
      .find((profile) => profile.id === input.studentProfileId && profile.center.kind === "BRANCH" && profile.onlyTeachers === null);
    if (!child) return { ok: false, error: "notFound" };
    const centerId = child.center.id;
    const row = await lockRecord(tx, centerId, child.id);
    if (!row) return { ok: false, error: "notFound" };
    const state = guardianConsentState(row);
    if (state === "received") return { ok: false, error: "alreadyReceived" };
    if (state !== "missing") return { ok: false, error: "notNeeded" };
    await write(tx, { centerId, actorUserId: input.parentUserId, row }, {
      guardianConsentMethod: "PARENT_PORTAL",
      guardianConsentAt: now,
      guardianConsentByUserId: input.parentUserId,
    });
    return { ok: true, changed: true };
  }, WRITE_TRANSACTION_OPTIONS);
}

/** What the parent portal shows for one child at one branch. */
export async function consentForChild(
  db: PrismaClient | Tx,
  centerId: string,
  studentProfileId: string,
): Promise<{ state: GuardianConsentState; at: Date | null; method: GuardianConsentMethod | null } | null> {
  const row = await db.studentProfile.findFirst({
    where: scopedWhere(centerId, { id: studentProfileId }),
    select: { ...CONSENT_SELECT, guardianConsentAt: true },
  });
  return row ? { state: guardianConsentState(row), at: row.guardianConsentAt, method: row.guardianConsentMethod } : null;
}
