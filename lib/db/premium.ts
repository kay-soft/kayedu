import type { Prisma, PrismaClient } from "@prisma/client";

import {
  hasPremiumPeriod,
  isPremium,
  premiumEndDayError,
  premiumFromForDay,
  premiumStartDayError,
  premiumToday,
  premiumUntilForDay,
  type PremiumDateError,
  type PremiumStartError,
} from "../auth/premium.ts";
import { normalizeEmail } from "../identity.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * The platform admin's premium control (W6, D-W14, D-W35) — **the only code
 * that writes `User.premiumUntil`, `User.premiumFrom` and
 * `User.premiumYearlyUntil`**. Every function starts by loading the
 * acting user fresh and refusing `forbidden` unless they are a platform admin,
 * whatever the caller checked first: a centre owner, a teacher or anyone else
 * calling it directly gets nothing, not even whether the email exists. The
 * Server Actions in `app/[locale]/(admin)/admin/teachers/actions.ts` also run
 * `requirePlatformAdmin()`; this is the second, structural lock (the
 * `lib/db/catalog-admin.ts` shape).
 *
 * - **Lookup** is by exact email only (trimmed, lower-cased — the one
 *   `normalizeEmail`, the rule every stored email was written under). No list,
 *   no partial match, no browsing. An unknown email is `account: null`, one
 *   neutral answer.
 * - **Grant** (no period now or ahead — never premium, or expired), **Extend**
 *   (a period that has not ended, and the new end strictly later than the
 *   current one) and **Revoke** (any stored end → both columns null). The end
 *   date follows `premiumEndDayError` (today or later, no later
 *   than `premiumLatestEndDay`, Cairo).
 * - **The start (AA2, D-AA2)** is optional on both: a grant without one starts
 *   today; an extension without one keeps the stored start. A future start on
 *   a **running** premium is refused (`startWhileActive`): one account holds
 *   one period, so it would switch premium off until that day. A period that
 *   has not started yet may move its start and keep its end.
 * - **Yearly (BUG6, D-BUG6-2)** is how far the premium is a yearly plan. A
 *   grant or an extension marked yearly (a 12-month payment, or the admin's own
 *   tick) is yearly to its new end. An extension that is not marked keeps what
 *   was there, so a month added to a yearly plan takes nothing away; a grant
 *   starts again and a revoke clears it. A running premium can be marked yearly
 *   without a later end.
 * - Each write is one transaction: re-check → conditional update (lost to a
 *   concurrent change → `stale`, nothing written) → `AuditLog`
 *   `platform.premium.grant|extend|revoke`, no centre (premium belongs to no
 *   tenant), carrying the user's id and the new instants only (grant and
 *   extend: start and end, and the yearly end when it changed; revoke: the end) —
 *   never the email or a name (D-20).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type PremiumAccount = {
  userId: string;
  firstName: string;
  lastName: string;
  /** Z12 (D-Z12): the Arabic name pair (null when none yet). */
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  premiumFrom: Date | null;
  premiumUntil: Date | null;
  /** BUG6: how far it is a yearly plan; null = not yearly. */
  premiumYearlyUntil: Date | null;
};

export type PremiumLookupResult = { ok: true; account: PremiumAccount | null } | { ok: false; error: "forbidden" };

export type PremiumWriteError =
  | "forbidden"
  | "accountNotFound"
  | "alreadyPremium"
  | "notPremium"
  | "notLater"
  | "startWhileActive"
  | "stale"
  | PremiumDateError
  | PremiumStartError;

export type PremiumWriteResult = { ok: true; account: PremiumAccount } | { ok: false; error: PremiumWriteError };

export const PREMIUM_AUDIT_ACTIONS = {
  grant: "platform.premium.grant",
  extend: "platform.premium.extend",
  revoke: "platform.premium.revoke",
} as const;

const ACCOUNT_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  email: true,
  premiumFrom: true,
  premiumUntil: true,
  premiumYearlyUntil: true,
} as const;

function toAccount(row: {
  id: string;
  firstName: string;
  lastName: string;
  firstNameAr: string | null;
  lastNameAr: string | null;
  email: string | null;
  premiumFrom: Date | null;
  premiumUntil: Date | null;
  premiumYearlyUntil: Date | null;
}): PremiumAccount {
  return { userId: row.id, firstName: row.firstName, lastName: row.lastName, firstNameAr: row.firstNameAr, lastNameAr: row.lastNameAr, email: row.email, premiumFrom: row.premiumFrom, premiumUntil: row.premiumUntil, premiumYearlyUntil: row.premiumYearlyUntil };
}

/** One account by its exact email, for a platform admin; `null` for no match (or a blank email). */
export async function findPremiumAccountByEmail(
  db: Db,
  input: { actorUserId: string | null | undefined; email: string },
): Promise<PremiumLookupResult> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const email = normalizeEmail(input.email);
  if (!email) return { ok: true, account: null };
  const row = await db.user.findUnique({ where: { email }, select: ACCOUNT_SELECT });
  return { ok: true, account: row ? toAccount(row) : null };
}

/** One account by id, for a platform admin — the page's re-read after a write or a refusal. */
export async function findPremiumAccountById(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string },
): Promise<PremiumLookupResult> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const row = await db.user.findUnique({ where: { id: input.userId }, select: ACCOUNT_SELECT });
  return { ok: true, account: row ? toAccount(row) : null };
}

type Kind = keyof typeof PREMIUM_AUDIT_ACTIONS;

async function writePremium(
  db: Db,
  kind: Kind,
  input: { actorUserId: string | null | undefined; userId: string; startDay?: string; endDay?: string; yearly?: boolean; now?: Date },
): Promise<PremiumWriteResult> {
  const now = input.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<PremiumWriteResult> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };

    let next: Date | null = null;
    if (kind !== "revoke") {
      const dateError = premiumEndDayError(input.endDay ?? "", now);
      if (dateError) return { ok: false, error: dateError };
      next = premiumUntilForDay(input.endDay!);
      const startError = input.startDay ? premiumStartDayError(input.startDay, input.endDay!) : null;
      if (startError) return { ok: false, error: startError };
    }

    const current = await tx.user.findUnique({ where: { id: input.userId }, select: { premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true } });
    if (!current) return { ok: false, error: "accountNotFound" };
    // Running, or granted and starting later (AA2): either is extended, never granted over.
    const held = hasPremiumPeriod(current, now);
    const running = isPremium(current, now);
    if (kind === "grant" && held) return { ok: false, error: "alreadyPremium" };

    // Yearly to the new end when marked; an unmarked extension keeps what was there.
    const nextYearly = kind === "revoke" ? null : input.yearly ? next : kind === "extend" ? current.premiumYearlyUntil : null;
    const yearlyMoved = nextYearly?.getTime() !== current.premiumYearlyUntil?.getTime();

    let nextFrom: Date | null = null;
    if (kind === "grant") nextFrom = premiumFromForDay(input.startDay || premiumToday(now));
    if (kind === "extend") {
      if (!held) return { ok: false, error: "notPremium" };
      nextFrom = input.startDay ? premiumFromForDay(input.startDay) : current.premiumFrom;
      if (running && nextFrom !== null && nextFrom.getTime() > now.getTime()) return { ok: false, error: "startWhileActive" };
      const later = next!.getTime() - current.premiumUntil!.getTime();
      const startMoved = nextFrom?.getTime() !== current.premiumFrom?.getTime();
      if (later < 0 || (later === 0 && !yearlyMoved && (running || !startMoved))) return { ok: false, error: "notLater" };
    }
    if (kind === "revoke" && current.premiumUntil === null) return { ok: false, error: "notPremium" };

    // Conditional on the values just read: a concurrent change makes this a no-op.
    const { count } = await tx.user.updateMany({
      where: {
        id: input.userId,
        premiumFrom: current.premiumFrom,
        premiumUntil: current.premiumUntil,
        premiumYearlyUntil: current.premiumYearlyUntil,
      },
      data: { premiumFrom: nextFrom, premiumUntil: next, premiumYearlyUntil: nextYearly },
    });
    if (count !== 1) return { ok: false, error: "stale" };

    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: PREMIUM_AUDIT_ACTIONS[kind],
      entityType: "User",
      entityId: input.userId,
      after: {
        ...(kind === "revoke" ? {} : { premiumFrom: nextFrom ? nextFrom.toISOString() : null, ...(yearlyMoved && nextYearly ? { premiumYearlyUntil: nextYearly.toISOString() } : {}) }),
        premiumUntil: next ? next.toISOString() : null,
      },
    });

    const row = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: ACCOUNT_SELECT });
    return { ok: true, account: toAccount(row) };
  });
}

/** Grant premium to an account with no current period, from `startDay` (today when omitted) to the end of `endDay` (Cairo). `yearly` marks it a yearly plan. */
export function grantPremium(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; startDay?: string; endDay: string; yearly?: boolean; now?: Date },
): Promise<PremiumWriteResult> {
  return writePremium(db, "grant", input);
}

/** Move a premium period's end to a later `endDay`, and its start when `startDay` is given. `yearly` makes it yearly to that end. */
export function extendPremium(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; startDay?: string; endDay: string; yearly?: boolean; now?: Date },
): Promise<PremiumWriteResult> {
  return writePremium(db, "extend", input);
}

/** End premium now (or call off one that has not started): every column → null. */
export function revokePremium(
  db: Db,
  input: { actorUserId: string | null | undefined; userId: string; now?: Date },
): Promise<PremiumWriteResult> {
  return writePremium(db, "revoke", input);
}
