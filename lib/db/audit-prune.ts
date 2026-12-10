import { Prisma, type PrismaClient } from "@prisma/client";

// Relative imports on purpose — `npm run check:security` and `check:admin`
// call the prune directly, outside the Next.js runtime.
import {
  AUDIT_PRUNE_ACTION,
  AUDIT_PRUNE_BATCH_SIZE,
  AUDIT_PRUNE_INTERVAL_HOURS,
  auditRetentionCutoffs,
  thirtyDaySqlPatterns,
} from "../audit-retention.ts";
import { writeAuditRow } from "./audit-row.ts";

/**
 * The audit log's retention prune (Z10, D-Z10 item 3).
 *
 * **No cron (rule 12).** It runs lazily: a read of the admin console or of an
 * Audit trail page calls `maybePruneAuditLog` after the response
 * (`schedulePruneAfterResponse`, lib/db/audit-prune-after.ts), and it does
 * anything only when the last finished prune is more than 24 hours old. One
 * row (`AuditPruneMarker`) is claimed under a transaction-level advisory lock,
 * so two readers never prune at once; the claim is a 15-minute lease, so a run
 * that crashed — or stopped at its batch cap — is picked up again by a later
 * read.
 *
 * **What it deletes** (lib/audit-retention.ts is the one list):
 * - 30-day tier: a row written by a branch's own person (`actorKind = USER`)
 *   whose action is on the 30-day list, older than 30 days;
 * - 5-year tier: any other row older than 5 years.
 * An action on neither list is kept 5 years; a support-mode row is kept 5
 * years whatever its action.
 *
 * **How.** Batches of 5,000, each its own transaction that opts in to the
 * existing maintenance path (`kayedu.audit_maintenance = 'on'`,
 * transaction-local) — the only DELETE the append-only trigger allows; the
 * trigger is not loosened. Each run writes one `audit.prune` row (counts per
 * tier, no centre, no actor — ids and counts only, D-20); KayEdu reads it on
 * /admin/audit.
 *
 * **A failure never breaks a page**: `maybePruneAuditLog` catches and logs.
 */

type Db = PrismaClient;

/** The lease on a claimed run: a run that never finishes is retried after this. */
const PRUNE_LEASE_MINUTES = 15;
/** At most this many batches per tier in one run (a page's `after` work stays short). */
const MAX_BATCHES_PER_TIER = 20;
/** The advisory lock's key (`hashtext` of a fixed name). */
const PRUNE_LOCK_NAME = "kayedu.audit_prune";

export type AuditPruneCounts = {
  thirtyDay: number;
  fiveYear: number;
  /** False when a tier hit its batch cap — the next due read continues. */
  complete: boolean;
};

/** Gates only: restrict a prune to one centre's rows (a fixture), never the app. */
export type AuditPruneScope = { centerId: string };

function routineCondition(): Prisma.Sql {
  const { exact, like } = thirtyDaySqlPatterns();
  return Prisma.sql`("actorKind" = 'USER' AND ("action" = ANY(${exact}::text[]) OR "action" LIKE ANY(${like}::text[])))`;
}

function scopeCondition(scope: AuditPruneScope | undefined): Prisma.Sql {
  return scope ? Prisma.sql`AND "centerId" = ${scope.centerId}` : Prisma.empty;
}

async function deleteBatch(db: Db, condition: Prisma.Sql): Promise<number> {
  const [, deleted] = await db.$transaction([
    db.$executeRaw`SELECT set_config('kayedu.audit_maintenance', 'on', true)`,
    db.$executeRaw`DELETE FROM "AuditLog" WHERE "id" IN (
      SELECT "id" FROM "AuditLog" WHERE ${condition} LIMIT ${AUDIT_PRUNE_BATCH_SIZE}
    )`,
  ]);
  return deleted;
}

async function drain(db: Db, condition: Prisma.Sql): Promise<{ deleted: number; complete: boolean }> {
  let deleted = 0;
  for (let batch = 0; batch < MAX_BATCHES_PER_TIER; batch += 1) {
    const count = await deleteBatch(db, condition);
    deleted += count;
    if (count < AUDIT_PRUNE_BATCH_SIZE) return { deleted, complete: true };
  }
  return { deleted, complete: false };
}

/**
 * Deletes every row past its tier at `now`. Called by `maybePruneAuditLog`;
 * the gates call it directly with a fixture `scope`. Writes no audit row
 * itself (the caller does, once per run).
 */
export async function pruneAuditLog(
  db: Db,
  input: { now?: Date; scope?: AuditPruneScope } = {},
): Promise<AuditPruneCounts> {
  const now = input.now ?? new Date();
  const { routine, kept } = auditRetentionCutoffs(now);
  const scope = scopeCondition(input.scope);
  const thirty = await drain(db, Prisma.sql`${routineCondition()} AND "createdAt" < ${routine} ${scope}`);
  const five = await drain(db, Prisma.sql`NOT ${routineCondition()} AND "createdAt" < ${kept} ${scope}`);
  return { thirtyDay: thirty.deleted, fiveYear: five.deleted, complete: thirty.complete && five.complete };
}

/**
 * Claims today's run if one is due: under `pg_try_advisory_xact_lock` (a
 * second reader gets `false` at once and skips), the marker row is read and,
 * when the last finished prune is over 24 hours old and no other run holds a
 * live lease, `lastStartedAt` is set. Returns whether this caller won.
 */
export async function claimAuditPrune(db: Db, now: Date): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${PRUNE_LOCK_NAME})) AS locked`;
    if (!lock?.locked) return false;
    await tx.$executeRaw`INSERT INTO "AuditPruneMarker" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING`;
    const [marker] = await tx.$queryRaw<{ lastStartedAt: Date | null; lastFinishedAt: Date | null }[]>`
      SELECT "lastStartedAt", "lastFinishedAt" FROM "AuditPruneMarker" WHERE "id" = 1 FOR UPDATE`;
    if (!auditPruneDue(marker ?? { lastStartedAt: null, lastFinishedAt: null }, now)) return false;
    await tx.auditPruneMarker.update({ where: { id: 1 }, data: { lastStartedAt: now } });
    return true;
  });
}

/** Due when the last finished prune is over 24 hours old and no run holds a live lease. */
export function auditPruneDue(
  marker: { lastStartedAt: Date | null; lastFinishedAt: Date | null },
  now: Date,
): boolean {
  const hour = 60 * 60 * 1000;
  const finishedLongAgo =
    marker.lastFinishedAt === null || now.getTime() - marker.lastFinishedAt.getTime() >= AUDIT_PRUNE_INTERVAL_HOURS * hour;
  if (!finishedLongAgo) return false;
  const leaseFree =
    marker.lastStartedAt === null ||
    (marker.lastFinishedAt !== null && marker.lastFinishedAt >= marker.lastStartedAt) ||
    now.getTime() - marker.lastStartedAt.getTime() >= PRUNE_LEASE_MINUTES * 60 * 1000;
  return leaseFree;
}

/**
 * The lazy entry point: claim, prune, record, release. Never throws — a
 * failed prune is logged and retried by a later read once the lease lapses.
 * Returns the counts when this call ran a prune, `null` when it was not due
 * (or another reader holds it, or it failed).
 */
export async function maybePruneAuditLog(db: Db, now: Date = new Date()): Promise<AuditPruneCounts | null> {
  try {
    if (!(await claimAuditPrune(db, now))) return null;
    const counts = await pruneAuditLog(db, { now });
    // One row per run (at most one a day once caught up), with the marker's
    // finish on the same transaction.
    await db.$transaction(async (tx) => {
      await writeAuditRow(tx, {
        centerId: null,
        actorUserId: null,
        action: AUDIT_PRUNE_ACTION,
        entityType: "AuditPruneMarker",
        entityId: "1",
        after: { thirtyDay: counts.thirtyDay, fiveYear: counts.fiveYear, complete: counts.complete },
      });
      if (counts.complete) await tx.auditPruneMarker.update({ where: { id: 1 }, data: { lastFinishedAt: now } });
    });
    return counts;
  } catch (error) {
    console.error("[audit-prune] the retention prune failed; a later read retries it", error);
    return null;
  }
}
