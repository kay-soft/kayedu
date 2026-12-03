import type { NotificationKind, Prisma, PrismaClient } from "@prisma/client";

// Relative imports on purpose: `check:notifications` exercises this module
// directly, outside the Next.js runtime.
import {
  PREMIUM_REMINDER_LOOKBACK_DAYS,
  BILLING_DUE_SOON_DAYS,
  BILLING_TIMEZONE,
  billingToday,
  daysFromTo,
  premiumBilling,
  shiftDay,
  type PremiumBilling,
} from "../billing.ts";
import { BILLING_NOTICE_KINDS, dedupeKeys, isIdsOnlyPayload } from "../notifications/kinds.ts";
import { zonedDateTimeToUtc } from "../scheduling.ts";
import { organizationStandings, type OrganizationStanding } from "./billing.ts";
import { notify, type NotificationInput } from "./notifications.ts";

/**
 * **Billing reminders (Y21, D-Y21 item 4)** — every one computed on read
 * (rule 12: no cron, no queue), the D-W32 "soon" pattern: when a person's bell
 * or inbox renders, what they are owed right now is worked out from the plan,
 * the payments and `premiumUntil`, and the missing rows are inserted with ON
 * CONFLICT DO NOTHING on `(userId, dedupeKey)`. A key carries the period's
 * `day`, so each reminder rings once per period. Payloads hold an id and that
 * day only (D-20). No `centerId`: billing is KayEdu's, not a branch's.
 *
 * Who hears what:
 *  - **the platform admin** — each centre organization due soon (or due,
 *    inside its grace) and each overdue one; each premium teacher whose
 *    premium ends within 7 days, or ended within the last 30;
 *  - **an organization's OWNERs** (an OWNER relation at one of its accessible
 *    branches — never a support-mode relation) — "due on <date>" from 7 days
 *    before, and "overdue" once past the grace;
 *  - **the premium teacher** — "Premium ends on <date>" from 7 days before the
 *    end, and "Premium ended" from the day after its last day (for 30 days).
 *
 * The read-time re-check (`hiddenBillingNoticeIds`) hides — never deletes — a
 * reminder that no longer holds: the period was paid or premium renewed (the
 * subject's current day is another), the reader is no longer an Owner there
 * or no longer an admin, or a "soon" one has turned overdue.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Who the reader is, for billing: resolved by the caller once per request. */
export type BillingReader = {
  userId: string;
  isPlatformAdmin: boolean;
  /** Organizations where the reader holds a real OWNER relation (no support mode). */
  ownerOrganizationIds: readonly string[];
  premiumUntil: Date | null;
};

const ORG_SOON: ReadonlySet<string> = new Set(["DUE_SOON", "DUE"]);

/** The admin's scan of premium ends worth a bell: from 30 days ago to 7 days ahead (plus a day's margin each side). */
function premiumScanWindow(today: string): { gte: Date; lte: Date } {
  return {
    gte: zonedDateTimeToUtc(shiftDay(today, -PREMIUM_REMINDER_LOOKBACK_DAYS - 1), 0, BILLING_TIMEZONE),
    lte: zonedDateTimeToUtc(shiftDay(today, BILLING_DUE_SOON_DAYS + 2), 0, BILLING_TIMEZONE),
  };
}

/** A premium end still worth ringing about: due soon, or ended at most 30 days ago. */
function premiumRingable(premium: PremiumBilling, today: string): boolean {
  if (premium.status === "PAID_UP") return false;
  return daysFromTo(premium.nextDue, today) <= PREMIUM_REMINDER_LOOKBACK_DAYS;
}

/** What the reader is owed right now — pure, given the standings. */
export function wantedBillingNotices(
  reader: BillingReader,
  standings: ReadonlyMap<string, OrganizationStanding>,
  premiumTeachers: readonly { userId: string; premiumUntil: Date | null }[],
  today: string,
): NotificationInput[] {
  const out: NotificationInput[] = [];
  const push = (kind: NotificationKind, payload: Record<string, string>, dedupeKey: string) =>
    out.push({ userId: reader.userId, kind, centerId: null, payload, dedupeKey });

  if (reader.isPlatformAdmin) {
    for (const found of standings.values()) {
      const dayKey = found.due.nextDue;
      if (ORG_SOON.has(found.standing.status)) {
        push("BILLING_ORG_DUE_SOON", { organizationId: found.organizationId, day: dayKey }, dedupeKeys.billingOrgDueSoon(found.organizationId, dayKey));
      } else if (found.standing.status === "OVERDUE") {
        push("BILLING_ORG_OVERDUE", { organizationId: found.organizationId, day: dayKey }, dedupeKeys.billingOrgOverdue(found.organizationId, dayKey));
      }
    }
    for (const teacher of premiumTeachers) {
      const premium = premiumBilling(teacher.premiumUntil, today);
      if (!premium || !premiumRingable(premium, today)) continue;
      const payload = { userId: teacher.userId, day: premium.endDay };
      if (premium.status === "OVERDUE") push("BILLING_PREMIUM_OVERDUE", payload, dedupeKeys.billingPremiumOverdue(teacher.userId, premium.endDay));
      else push("BILLING_PREMIUM_DUE_SOON", payload, dedupeKeys.billingPremiumDueSoon(teacher.userId, premium.endDay));
    }
  }

  for (const organizationId of reader.ownerOrganizationIds) {
    const found = standings.get(organizationId);
    if (!found) continue;
    const dayKey = found.due.nextDue;
    if (ORG_SOON.has(found.standing.status)) {
      push("SUBSCRIPTION_DUE_SOON", { organizationId, day: dayKey }, dedupeKeys.subscriptionDueSoon(organizationId, dayKey));
    } else if (found.standing.status === "OVERDUE") {
      push("SUBSCRIPTION_OVERDUE", { organizationId, day: dayKey }, dedupeKeys.subscriptionOverdue(organizationId, dayKey));
    }
  }

  const own = premiumBilling(reader.premiumUntil, today);
  if (own && premiumRingable(own, today)) {
    if (own.status === "DUE_SOON") push("PREMIUM_ENDING_SOON", { day: own.endDay }, dedupeKeys.premiumEndingSoon(own.endDay));
    else push("PREMIUM_ENDED", { day: own.endDay }, dedupeKeys.premiumEnded(own.endDay));
  }
  return out;
}

/** The standings a reader needs: every organization for an admin, their own for an Owner, none otherwise. */
function standingsFor(db: Db, reader: BillingReader, now: Date): Promise<Map<string, OrganizationStanding>> {
  if (reader.isPlatformAdmin) return organizationStandings(db, null, now);
  return organizationStandings(db, reader.ownerOrganizationIds, now);
}

/** The premium ends an admin's bell looks at (bounded, indexed on `premiumUntil`). */
function premiumTeachersFor(db: Db, reader: BillingReader, today: string) {
  if (!reader.isPlatformAdmin) return Promise.resolve([]);
  return db.user
    .findMany({
      where: { premiumUntil: premiumScanWindow(today) },
      select: { id: true, premiumUntil: true },
      orderBy: { premiumUntil: "asc" },
      take: 500,
    })
    .then((rows) => rows.map((row) => ({ userId: row.id, premiumUntil: row.premiumUntil })));
}

/**
 * Inserts the billing reminders the reader is owed and does not have yet.
 * Nothing to read for a person who is none of admin, Owner or premium.
 */
export async function syncBillingNotices(db: Db, reader: BillingReader, now: Date): Promise<number> {
  if (!reader.isPlatformAdmin && reader.ownerOrganizationIds.length === 0 && reader.premiumUntil === null) return 0;
  const today = billingToday(now);
  const [standings, premiumTeachers] = await Promise.all([standingsFor(db, reader, now), premiumTeachersFor(db, reader, today)]);
  const wanted = wantedBillingNotices(reader, standings, premiumTeachers, today);
  if (wanted.length === 0) return 0;
  const existing = await db.notification.findMany({
    where: { userId: reader.userId, dedupeKey: { in: wanted.map((row) => row.dedupeKey) } },
    select: { dedupeKey: true },
  });
  const have = new Set(existing.map((row) => row.dedupeKey));
  return notify(db as Prisma.TransactionClient, wanted.filter((row) => !have.has(row.dedupeKey)));
}

const ADMIN_ORG_KINDS: ReadonlySet<NotificationKind> = new Set(["BILLING_ORG_DUE_SOON", "BILLING_ORG_OVERDUE"]);
const OWNER_KINDS: ReadonlySet<NotificationKind> = new Set(["SUBSCRIPTION_DUE_SOON", "SUBSCRIPTION_OVERDUE"]);
const ADMIN_PREMIUM_KINDS: ReadonlySet<NotificationKind> = new Set(["BILLING_PREMIUM_DUE_SOON", "BILLING_PREMIUM_OVERDUE"]);
const SOON_KINDS: ReadonlySet<NotificationKind> = new Set(["BILLING_ORG_DUE_SOON", "SUBSCRIPTION_DUE_SOON", "BILLING_PREMIUM_DUE_SOON", "PREMIUM_ENDING_SOON"]);

/**
 * The billing half of the read-time re-check: the ids of the reader's billing
 * reminders that no longer hold. One read of their own billing rows; then, only
 * if they have any, the current standing of what those rows name.
 */
export async function hiddenBillingNoticeIds(
  db: Db,
  reader: BillingReader,
  now: Date,
  options: { unreadOnly?: boolean } = {},
): Promise<string[]> {
  const notices = await db.notification.findMany({
    where: { userId: reader.userId, kind: { in: [...BILLING_NOTICE_KINDS] }, ...(options.unreadOnly ? { readAt: null } : {}) },
    select: { id: true, kind: true, payload: true },
  });
  if (notices.length === 0) return [];
  const today = billingToday(now);

  const orgIds = new Set<string>();
  const userIds = new Set<string>();
  for (const notice of notices) {
    if (!isIdsOnlyPayload(notice.kind, notice.payload)) continue;
    if (notice.payload.organizationId) orgIds.add(notice.payload.organizationId);
    if (notice.payload.userId) userIds.add(notice.payload.userId);
  }
  const [standings, premiumRows] = await Promise.all([
    organizationStandings(db, [...orgIds], now),
    userIds.size > 0 && reader.isPlatformAdmin
      ? db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, premiumUntil: true } })
      : Promise.resolve([]),
  ]);
  const premiumById = new Map(premiumRows.map((row) => [row.id, premiumBilling(row.premiumUntil, today)]));
  const ownPremium = premiumBilling(reader.premiumUntil, today);
  const owners = new Set(reader.ownerOrganizationIds);

  const hidden = (kind: NotificationKind, payload: Record<string, string>): boolean => {
    if (ADMIN_ORG_KINDS.has(kind) || OWNER_KINDS.has(kind)) {
      if (ADMIN_ORG_KINDS.has(kind) && !reader.isPlatformAdmin) return true;
      if (OWNER_KINDS.has(kind) && !owners.has(payload.organizationId)) return true;
      const found = standings.get(payload.organizationId);
      if (!found || found.due.nextDue !== payload.day) return true;
      return SOON_KINDS.has(kind) && found.standing.status === "OVERDUE";
    }
    const premium = ADMIN_PREMIUM_KINDS.has(kind) ? (reader.isPlatformAdmin ? premiumById.get(payload.userId) : null) : ownPremium;
    if (!premium || premium.endDay !== payload.day) return true;
    if (kind === "PREMIUM_ENDING_SOON") return premium.status !== "DUE_SOON" && premium.status !== "PAID_UP";
    return SOON_KINDS.has(kind) && premium.status === "OVERDUE";
  };

  return notices
    .filter((notice) => !isIdsOnlyPayload(notice.kind, notice.payload) || hidden(notice.kind, notice.payload))
    .map((notice) => notice.id);
}
