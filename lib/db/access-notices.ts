import type { Prisma, PrismaClient } from "@prisma/client";

// Relative imports only: `npm run check:permissions` runs these writers
// outside the Next.js runtime, against the real resolution.
import { resolveCenterRelations } from "../auth/relations.ts";
import { dedupeKeys, type AccessChangeValue } from "../notifications/kinds.ts";
import { notify } from "./notifications.ts";

/**
 * **The ACCESS_CHANGED notice (Y2, D-Y02).** A role or access change already
 * applies on the person's very next request (security fix 17, M12) — nothing
 * is signed out. What this adds is *telling them*: a notice, written in the
 * change's own transaction, for every branch where what they reach changed.
 * The shells read the unseen ones as a toast on the next click
 * (`AccessNoticeToasts`), and the inbox keeps them for whoever was away.
 *
 * "What they reach" is the real resolution (`resolveCenterRelations`: active
 * memberships, an Owner's sibling branches, branch grants) read before and
 * after the change on the same transaction — so a demoted Owner hears about
 * every sibling branch, and a change that alters nothing they reach (a
 * teacher membership ending for someone who is also the Owner there… still
 * Owner) writes nothing. Payload: `{ centerId, access }` — the role they act
 * with there now, or "removed". Ids and a closed list only (D-20).
 */

type Tx = Prisma.TransactionClient;

/** Per branch: the role this person would land in there (`roles[0]`), staff or teacher. */
async function reachByBranch(tx: Tx, userId: string): Promise<Map<string, string>> {
  // The resolver only reads; a transaction client is the same surface for it.
  const relations = await resolveCenterRelations(tx as unknown as PrismaClient, userId);
  const reach = new Map<string, string>();
  for (const relation of relations) {
    const role = relation.roles.find((candidate) => candidate !== "STUDENT");
    if (role) reach.set(relation.center.id, role);
  }
  return reach;
}

function accessValue(role: string | undefined): AccessChangeValue {
  switch (role) {
    case "OWNER":
    case "MANAGER":
    case "RECEPTIONIST":
    case "ACCOUNTANT":
    case "TEACHER":
      return role;
    default:
      return "removed";
  }
}

/**
 * Runs `change` on `tx` and writes one ACCESS_CHANGED notice per branch where
 * the person's staff/teacher reach is different afterwards. Returns the
 * change's own result. Pass the change's transaction: the notices commit with
 * it or not at all.
 */
export async function withAccessNotices<T>(
  tx: Tx,
  userId: string,
  change: () => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  const before = await reachByBranch(tx, userId);
  const result = await change();
  const after = await reachByBranch(tx, userId);

  const centerIds = new Set([...before.keys(), ...after.keys()]);
  const inputs = [...centerIds]
    .filter((centerId) => before.get(centerId) !== after.get(centerId))
    .map((centerId) => {
      const access = accessValue(after.get(centerId));
      return {
        userId,
        kind: "ACCESS_CHANGED" as const,
        centerId,
        payload: { centerId, access },
        dedupeKey: dedupeKeys.accessChanged(centerId, access, now),
      };
    });
  await notify(tx, inputs);
  return result;
}

/**
 * The person's unseen access notices since `since` — what the next click
 * toasts. Their own rows only (`userId`), newest last, a handful at most.
 */
export function unseenAccessNotices(
  db: PrismaClient | Tx,
  userId: string,
  since: Date,
  take = 5,
) {
  return db.notification.findMany({
    where: { userId, kind: "ACCESS_CHANGED", createdAt: { gt: since }, dismissedAt: null },
    orderBy: { createdAt: "asc" },
    take,
  });
}
