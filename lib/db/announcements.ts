import type { PlatformAnnouncementAudience, Prisma, PrismaClient, Role } from "@prisma/client";

// Relative imports on purpose: `check:admin`, `check:notifications` and the
// seed exercise this module directly, outside the Next.js runtime.
import {
  announcementReaches,
  announcementTextError,
  type AnnouncementReader,
  type AnnouncementText,
} from "../announcements.ts";
import { dedupeKeys, isIdsOnlyPayload } from "../notifications/kinds.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { notify } from "./notifications.ts";
import { BRANCH_ONLY } from "./center-kind.ts";
import { ACCESSIBLE_LIFECYCLE_STATES, PLATFORM_ORGANIZATION } from "./platform.ts";
import { runInTransaction } from "./session-lifecycle.ts";

/**
 * **KayEdu announcements (Y22, D-Y22)** — the one module that writes
 * `PlatformAnnouncement` and turns it into in-app notices.
 *
 * - **Publish / unpublish** — platform admin only (re-checked here, the
 *   `lib/db/billing.ts` shape), one transaction with the audit row
 *   (`platform.announcement.publish` / `.unpublish`) carrying ids, the
 *   audience and the languages — never the title or the body (D-20).
 *   An announcement is never edited or deleted (a trigger allows only the
 *   unpublish, once).
 * - **Delivery is computed on read** (rule 12; the D-W32 / D-Y21 pattern):
 *   when a person's bell or inbox renders, every published announcement since
 *   they signed up that reaches them (`announcementReaches`, `lib/announcements.ts`)
 *   and has no notice yet gets one — `PLATFORM_ANNOUNCEMENT`, payload
 *   `{announcementId}`, deduplicated per announcement on `(userId, dedupeKey)`.
 *   Nothing is written at publish: no fan-out.
 * - **The re-check** (`hiddenAnnouncementNoticeIds`) hides — never deletes —
 *   an **unread** notice whose announcement was unpublished or no longer
 *   reaches the reader. A read notice stays.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const ANNOUNCEMENT_AUDIT_ACTIONS = {
  publish: "platform.announcement.publish",
  unpublish: "platform.announcement.unpublish",
} as const;

/** The most announcements one read looks at — a platform publishes a handful a month. */
const SCAN_CAP = 200;
const STAFF_ROLES: readonly Role[] = ["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT"];
/** A branch or workspace a relation still counts at: accessible and not deleted (any kind — the kind is read per relation). */
const LIVE_CENTER = {
  deletedAt: null,
  lifecycleState: { in: [...ACCESSIBLE_LIFECYCLE_STATES] },
} satisfies Prisma.CenterWhereInput;

export type AnnouncementWriteError =
  | "forbidden"
  | "organizationNotFound"
  | "announcementNotFound"
  | "alreadyUnpublished"
  | "missingLanguage"
  | "incompleteLanguage"
  | "tooLong";

export type AnnouncementWriteResult = { ok: true; id: string } | { ok: false; error: AnnouncementWriteError };

export type AnnouncementInput = AnnouncementText & {
  audience: PlatformAnnouncementAudience;
  organizationId: string | null;
};

const clean = (value: string | null) => {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

// ── Publish / unpublish ──────────────────────────────────────────────────────

/** Publishes an announcement now. Audited ids, the audience and the languages only. */
export function publishAnnouncement(
  db: Db,
  input: { actorUserId: string | null | undefined; announcement: AnnouncementInput; now?: Date },
): Promise<AnnouncementWriteResult> {
  return runInTransaction(db, async (tx): Promise<AnnouncementWriteResult> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const text = {
      titleAr: clean(input.announcement.titleAr),
      titleEn: clean(input.announcement.titleEn),
      bodyAr: clean(input.announcement.bodyAr),
      bodyEn: clean(input.announcement.bodyEn),
    };
    const textError = announcementTextError(text);
    if (textError) return { ok: false, error: textError };
    const audience = input.announcement.audience;
    let organizationId: string | null = null;
    if (audience === "ORGANIZATION") {
      const organization = input.announcement.organizationId
        ? await tx.organization.findFirst({ where: { id: input.announcement.organizationId, ...PLATFORM_ORGANIZATION }, select: { id: true } })
        : null;
      if (!organization) return { ok: false, error: "organizationNotFound" };
      organizationId = organization.id;
    }
    const row = await tx.platformAnnouncement.create({
      data: { ...text, audience, organizationId, publishedById: input.actorUserId!, ...(input.now ? { publishedAt: input.now } : {}) },
      select: { id: true },
    });
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: ANNOUNCEMENT_AUDIT_ACTIONS.publish,
      entityType: "PlatformAnnouncement",
      entityId: row.id,
      after: {
        audience,
        organizationId,
        languages: [text.titleAr ? "ar" : null, text.titleEn ? "en" : null].filter((lang): lang is string => lang !== null),
      },
    });
    return { ok: true, id: row.id };
  });
}

/** Unpublishes an announcement: unread notices of it disappear on the next read; read ones stay. */
export function unpublishAnnouncement(
  db: Db,
  input: { actorUserId: string | null | undefined; announcementId: string; now?: Date },
): Promise<AnnouncementWriteResult> {
  const now = input.now ?? new Date();
  return runInTransaction(db, async (tx): Promise<AnnouncementWriteResult> => {
    if (!(await isPlatformAdminUser(tx, input.actorUserId))) return { ok: false, error: "forbidden" };
    const row = await tx.platformAnnouncement.findUnique({
      where: { id: input.announcementId },
      select: { id: true, audience: true, organizationId: true, publishedAt: true, unpublishedAt: true },
    });
    if (!row) return { ok: false, error: "announcementNotFound" };
    if (row.unpublishedAt) return { ok: false, error: "alreadyUnpublished" };
    const at = now.getTime() < row.publishedAt.getTime() ? row.publishedAt : now;
    const { count } = await tx.platformAnnouncement.updateMany({
      where: { id: row.id, unpublishedAt: null },
      data: { unpublishedAt: at, unpublishedById: input.actorUserId! },
    });
    if (count !== 1) return { ok: false, error: "alreadyUnpublished" };
    await writeAuditRow(tx, {
      centerId: null,
      actorUserId: input.actorUserId ?? null,
      action: ANNOUNCEMENT_AUDIT_ACTIONS.unpublish,
      entityType: "PlatformAnnouncement",
      entityId: row.id,
      before: { unpublishedAt: null },
      after: { audience: row.audience, organizationId: row.organizationId, unpublishedAt: at.toISOString() },
    });
    return { ok: true, id: row.id };
  });
}

// ── The admin's list ─────────────────────────────────────────────────────────

export type AnnouncementRow = AnnouncementText & {
  id: string;
  audience: PlatformAnnouncementAudience;
  organization: { id: string; name: string; nameEn: string | null } | null;
  publishedAt: Date;
  publishedBy: { firstName: string; lastName: string };
  unpublishedAt: Date | null;
  unpublishedBy: { firstName: string; lastName: string } | null;
};

/** Every announcement, newest first (at most 200). Platform admin only. */
export async function listAnnouncements(
  db: Db,
  input: { actorUserId: string | null | undefined },
): Promise<{ ok: true; rows: AnnouncementRow[] } | { ok: false; error: "forbidden" }> {
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return { ok: false, error: "forbidden" };
  const rows = await db.platformAnnouncement.findMany({
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    take: SCAN_CAP,
    select: {
      id: true,
      titleAr: true,
      titleEn: true,
      bodyAr: true,
      bodyEn: true,
      audience: true,
      publishedAt: true,
      unpublishedAt: true,
      organization: { select: { id: true, name: true, nameEn: true } },
      publishedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
      unpublishedBy: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
    },
  });
  return { ok: true, rows };
}

// ── Who the reader is, for announcements ────────────────────────────────────

/**
 * The reader's audience facts in one read of their own account: live
 * memberships, live student profiles (with each centre's kind and
 * organization) and whether they have an ACTIVE child link. A support-mode
 * relation is never a membership, so it never makes an admin an Owner here.
 */
export async function announcementReader(db: Db, userId: string): Promise<AnnouncementReader | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      createdAt: true,
      memberships: {
        where: { active: true, removedAt: null, center: LIVE_CENTER },
        select: { role: true, center: { select: { kind: true, organizationId: true } } },
      },
      studentProfiles: {
        where: { active: true, center: LIVE_CENTER },
        select: { center: { select: { kind: true, organizationId: true } } },
      },
      _count: { select: { familyLinksAsParent: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!user) return null;
  // Rule 13: the one BRANCH spelling — a workspace membership makes no one an Owner, staff or an organization member.
  const atBranch = (row: { center: { kind: string } }) => row.center.kind === BRANCH_ONLY.kind;
  const branchMemberships = user.memberships.filter(atBranch);
  return {
    userId,
    createdAt: user.createdAt,
    owner: branchMemberships.some((row) => row.role === "OWNER"),
    staff: branchMemberships.some((row) => STAFF_ROLES.includes(row.role)),
    teacher: user.memberships.some((row) => row.role === "TEACHER"),
    student: user.studentProfiles.length > 0,
    parent: user._count.familyLinksAsParent > 0,
    organizationIds: [
      ...new Set([...branchMemberships, ...user.studentProfiles.filter(atBranch)].map((row) => row.center.organizationId)),
    ],
  };
}

// ── Delivery, computed on read ──────────────────────────────────────────────

/**
 * Inserts a `PLATFORM_ANNOUNCEMENT` notice for every live announcement
 * published since the reader signed up that reaches them and that they have
 * no notice for yet. One indexed read of the announcements when none is new;
 * the reader's facts only when one is.
 */
export async function syncAnnouncementNotices(
  db: Db,
  reader: { userId: string; createdAt: Date },
  now: Date,
): Promise<number> {
  const candidates = await db.platformAnnouncement.findMany({
    where: { unpublishedAt: null, publishedAt: { gte: reader.createdAt, lte: now } },
    select: { id: true, audience: true, organizationId: true, publishedAt: true },
    orderBy: { publishedAt: "desc" },
    take: SCAN_CAP,
  });
  if (candidates.length === 0) return 0;
  const existing = await db.notification.findMany({
    where: { userId: reader.userId, dedupeKey: { in: candidates.map((row) => dedupeKeys.platformAnnouncement(row.id)) } },
    select: { dedupeKey: true },
  });
  const have = new Set(existing.map((row) => row.dedupeKey));
  const fresh = candidates.filter((row) => !have.has(dedupeKeys.platformAnnouncement(row.id)));
  if (fresh.length === 0) return 0;
  const facts = await announcementReader(db, reader.userId);
  if (!facts) return 0;
  return notify(
    db as Prisma.TransactionClient,
    fresh
      .filter((row) => announcementReaches(row, facts))
      .map((row) => ({
        userId: reader.userId,
        kind: "PLATFORM_ANNOUNCEMENT" as const,
        centerId: null,
        payload: { announcementId: row.id },
        dedupeKey: dedupeKeys.platformAnnouncement(row.id),
      })),
  );
}

/**
 * The announcement half of the read-time re-check: the reader's **unread**
 * announcement notices whose announcement was unpublished, is gone, or no
 * longer reaches them. A read notice is never hidden.
 */
export async function hiddenAnnouncementNoticeIds(db: Db, userId: string): Promise<string[]> {
  const notices = await db.notification.findMany({
    where: { userId, kind: "PLATFORM_ANNOUNCEMENT", readAt: null },
    select: { id: true, kind: true, payload: true },
  });
  if (notices.length === 0) return [];
  const ids = [
    ...new Set(
      notices
        .filter((notice) => isIdsOnlyPayload(notice.kind, notice.payload))
        .map((notice) => (notice.payload as Record<string, string>).announcementId),
    ),
  ];
  const [rows, facts] = await Promise.all([
    db.platformAnnouncement.findMany({
      where: { id: { in: ids } },
      select: { id: true, audience: true, organizationId: true, publishedAt: true, unpublishedAt: true },
    }),
    announcementReader(db, userId),
  ]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return notices
    .filter((notice) => {
      if (!isIdsOnlyPayload(notice.kind, notice.payload)) return true;
      const row = byId.get(notice.payload.announcementId);
      return !row || row.unpublishedAt !== null || !facts || !announcementReaches(row, facts);
    })
    .map((notice) => notice.id);
}
