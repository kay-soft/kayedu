import type { Prisma, PrismaClient } from "@prisma/client";

import { clampLimit, isLimitKey, isWithinRange, LIMIT_KEYS, LIMITS, type LimitKey } from "../limits.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **Platform limits (Z11, D-Z11)** — the one writer of `PlatformLimit`, the
 * platform admin's overrides of the registry in `lib/limits.ts`.
 *
 * - **Platform admin only**, re-checked here inside the transaction (the
 *   `lib/db/announcements.ts` / `billing.ts` shape), whatever the caller did.
 * - **Edit** takes a whole number inside the limit's `[min, max]` — anything
 *   else is refused (`outOfRange`), never clamped. The security-floor limits'
 *   max (3× the default) is what keeps them on (D-Z11 item 5).
 * - **Reset to default** deletes the row; an edit **to** the default deletes
 *   it too, so "no row" is the one way to say "the default" (item 2).
 * - Each change writes **`platform.limits.update`** on the same transaction —
 *   `centerId: null`, entity `PlatformLimit` / the key, `before` and `after`
 *   as `{ key, value, isDefault }` (ids and counts only, D-20). No change, no
 *   row. Kept 5 years (`lib/audit-retention.ts`, security).
 * - Per key serialized (`pg_advisory_xact_lock`), so two admins editing the
 *   same limit at once cannot record a wrong `before`.
 *
 * Relative imports on purpose: `check:security` and `check:admin` call it
 * outside the Next.js runtime.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const PLATFORM_LIMIT_AUDIT_ACTION = "platform.limits.update";

export type PlatformLimitError = "forbidden" | "unknownLimit" | "outOfRange";
export type PlatformLimitResult =
  | { ok: true; key: LimitKey; before: number; after: number; changed: boolean }
  | { ok: false; error: PlatformLimitError };

/** One row of the console: what the limit counts, its value in force, default and range. */
export type PlatformLimitRow = {
  key: LimitKey;
  value: number;
  isDefault: boolean;
  updatedAt: Date | null;
  updatedById: string | null;
};

/** Every limit, registry order, with its stored override (if any). Platform admin only. */
export async function listPlatformLimits(
  db: Db,
  input: { actorUserId: string },
): Promise<{ ok: true; rows: PlatformLimitRow[] } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const stored = await db.platformLimit.findMany({ select: { key: true, value: true, updatedAt: true, updatedById: true } });
  const byKey = new Map(stored.map((row) => [row.key, row]));
  return {
    ok: true,
    rows: LIMIT_KEYS.map((key) => {
      const row = byKey.get(key);
      const value = row ? clampLimit(key, row.value) : LIMITS[key].default;
      return {
        key,
        value,
        isDefault: !row,
        updatedAt: row?.updatedAt ?? null,
        updatedById: row?.updatedById ?? null,
      };
    }),
  };
}

/** Set one limit (within its range), or — `value: null` — reset it to the default. */
export async function setPlatformLimit(
  db: Db,
  input: { actorUserId: string; key: string; value: number | null },
): Promise<PlatformLimitResult> {
  const { key } = input;
  if (!isLimitKey(key)) return { ok: false, error: "unknownLimit" };
  if (input.value !== null && !isWithinRange(key, input.value)) return { ok: false, error: "outOfRange" };
  const definition = LIMITS[key];

  return runInTransaction(db, async (tx): Promise<PlatformLimitResult> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`platform-limit:${key}`}))`;
    const existing = await tx.platformLimit.findUnique({ where: { key }, select: { value: true } });
    const before = existing ? clampLimit(key, existing.value) : definition.default;
    const after = input.value ?? definition.default;
    const toDefault = after === definition.default;
    // The stored state already says this (no row for the default; the same row otherwise).
    if (toDefault ? !existing : existing?.value === after) return { ok: true, key, before, after, changed: false };

    if (toDefault) {
      await tx.platformLimit.delete({ where: { key } });
    } else {
      await tx.platformLimit.upsert({
        where: { key },
        create: { key, value: after, updatedById: input.actorUserId },
        update: { value: after, updatedById: input.actorUserId },
      });
    }
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId,
      action: PLATFORM_LIMIT_AUDIT_ACTION,
      entityType: "PlatformLimit",
      entityId: key,
      before: { key, value: before, isDefault: !existing },
      after: { key, value: after, isDefault: toDefault },
    });
    return { ok: true, key, before, after, changed: true };
  });
}
