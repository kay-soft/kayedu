import type { CatalogRequestStatus, CatalogRequestStep, Prisma, PrismaClient } from "@prisma/client";

import { CATALOG_REQUEST_TEXT_MAX, type CatalogRequestDraft, type CatalogRequestTextError } from "../catalog-requests.ts";
import { CATALOG_NAME_MAX, catalogNameKey, normalizeCatalogName, type CatalogEntryKind } from "../catalog.ts";
import { LIMITS } from "../limits.ts";
import { dedupeKeys } from "../notifications/kinds.ts";
import { writeAuditRow } from "./audit-row.ts";
import { isPlatformAdminUser } from "./catalog-admin.ts";
import { notify } from "./notifications.ts";
import { branchLeadIds } from "./request-offers.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import { scopedWhere } from "./tenant-scope.ts";

/**
 * **A branch asks KayEdu for a missing catalog entry (BUG4, D-BUG4-3)** — the
 * only writer of `CatalogRequest` and `CatalogRequestEntry`.
 *
 * - The branch says which list, the name in both languages and why. KayEdu
 *   answers: **Added** (after adding it by hand on the same page), **Reject**
 *   or **Ask for changes** with a message. After changes asked, the branch
 *   edits it and sends it again.
 * - Asking adds nothing to the catalog and picks nothing: `catalog-admin.ts`
 *   stays the only writer of a catalog row.
 * - Every line of the exchange is a `CatalogRequestEntry`, never edited or
 *   deleted; the request itself holds what it asks for now. The line that
 *   closes a request is written before its status (the trigger refuses any line
 *   on a closed one).
 * - At most `openCatalogRequests` wait at one branch, counted under the
 *   branch's own lock.
 * - Both sides are told in the same transaction: every KayEdu admin when a
 *   branch sends; the branch's Owners, Managers and whoever sent it when KayEdu
 *   answers. The audit rows carry ids, the kind and the state — the names and
 *   the messages stay on the request (D-20).
 */

type Tx = Prisma.TransactionClient;

/** Open: it still counts towards the branch's limit, and KayEdu may still answer it. */
export const OPEN_CATALOG_REQUEST: CatalogRequestStatus[] = ["WAITING", "CHANGES_ASKED"];

/** How many answered requests a branch's own list shows under its open ones. */
export const CLOSED_CATALOG_REQUESTS_SHOWN = 20;
export const ADMIN_CATALOG_REQUESTS_PAGE_SIZE = 20;

export type SendCatalogRequestResult =
  | { ok: true; id: string }
  | { ok: false; error: "notFound" | "notWaiting" }
  | { ok: false; error: "tooManyOpen"; limit: number }
  | { ok: false; error: CatalogRequestTextError | "alreadyInCatalog" | "alreadyAsked"; field: "nameEn" | "nameAr" | "reason" };

type CleanDraft = { kind: CatalogEntryKind; nameEn: string; nameAr: string; reason: string };

/** The names and the reason as they are kept, or what is wrong with them. */
function clean(draft: CatalogRequestDraft): { ok: true; value: CleanDraft } | Extract<SendCatalogRequestResult, { field: string }> {
  const nameEn = normalizeCatalogName(draft.nameEn);
  const nameAr = normalizeCatalogName(draft.nameAr);
  const reason = draft.reason.trim();
  if (!nameEn) return { ok: false, error: "nameEnRequired", field: "nameEn" };
  if (nameEn.length > CATALOG_NAME_MAX) return { ok: false, error: "tooLong", field: "nameEn" };
  if (!nameAr) return { ok: false, error: "nameArRequired", field: "nameAr" };
  if (nameAr.length > CATALOG_NAME_MAX) return { ok: false, error: "tooLong", field: "nameAr" };
  if (!reason) return { ok: false, error: "reasonRequired", field: "reason" };
  if (reason.length > CATALOG_REQUEST_TEXT_MAX) return { ok: false, error: "tooLong", field: "reason" };
  return { ok: true, value: { kind: draft.kind, nameEn, nameAr, reason } };
}

/** The active entries of one list — what a request must not ask for again, and what KayEdu checks "Added" against. */
function activeEntries(db: Tx | PrismaClient, kind: CatalogEntryKind): Promise<{ nameEn: string; nameAr: string }[]> {
  const read = { where: { active: true }, select: { nameEn: true, nameAr: true } };
  if (kind === "EDUCATION_SYSTEM") return db.catalogEducationSystem.findMany(read);
  return kind === "GRADE" ? db.catalogGrade.findMany(read) : db.catalogSubject.findMany(read);
}

const sameName = (a: { nameEn: string; nameAr: string }, b: { nameEn: string; nameAr: string }): "nameEn" | "nameAr" | null =>
  catalogNameKey(a.nameEn) === catalogNameKey(b.nameEn) ? "nameEn" : catalogNameKey(a.nameAr) === catalogNameKey(b.nameAr) ? "nameAr" : null;

/** Already in the catalog, or already asked for by this branch: refused beside the name that says so. */
async function alreadyThere(tx: Tx, centerId: string, draft: CleanDraft, exceptId: string | null) {
  for (const entry of await activeEntries(tx, draft.kind)) {
    const field = sameName(entry, draft);
    if (field) return { ok: false as const, error: "alreadyInCatalog" as const, field };
  }
  const open = await tx.catalogRequest.findMany({
    where: scopedWhere(centerId, { kind: draft.kind, status: { in: OPEN_CATALOG_REQUEST }, ...(exceptId ? { id: { not: exceptId } } : {}) }),
    select: { nameEn: true, nameAr: true },
  });
  for (const entry of open) {
    const field = sameName(entry, draft);
    if (field) return { ok: false as const, error: "alreadyAsked" as const, field };
  }
  return null;
}

/** One branch's requests, one at a time — the limit is counted under it. */
async function lockBranchRequests(tx: Tx, centerId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`catalog-requests:${centerId}`}, 0))`;
}

async function tellKayEdu(tx: Tx, centerId: string, requestId: string, at: Date): Promise<void> {
  const admins = await tx.user.findMany({ where: { isPlatformAdmin: true, bannedAt: null }, select: { id: true } });
  await notify(
    tx,
    admins.map(({ id }) => ({
      userId: id,
      kind: "CATALOG_REQUEST_SENT" as const,
      centerId,
      payload: { catalogRequestId: requestId },
      dedupeKey: dedupeKeys.catalogRequest("sent", requestId, at),
    })),
  );
}

export async function sendCatalogRequest(
  db: PrismaClient,
  input: { centerId: string; actorUserId: string; draft: CatalogRequestDraft; now?: Date; limit?: number },
): Promise<SendCatalogRequestResult> {
  const { centerId, actorUserId } = input;
  const now = input.now ?? new Date();
  const limit = input.limit ?? LIMITS.openCatalogRequests.default;
  const draft = clean(input.draft);
  if (!draft.ok) return draft;
  const { kind, nameEn, nameAr, reason } = draft.value;

  return db.$transaction(async (tx): Promise<SendCatalogRequestResult> => {
    await lockBranchRequests(tx, centerId);
    const open = await tx.catalogRequest.count({ where: scopedWhere(centerId, { status: { in: OPEN_CATALOG_REQUEST } }) });
    if (open >= limit) return { ok: false, error: "tooManyOpen", limit };
    const there = await alreadyThere(tx, centerId, draft.value, null);
    if (there) return there;

    const request = await tx.catalogRequest.create({
      data: { centerId, kind, nameEn, nameAr, reason, requestedBy: actorUserId, createdAt: now, lastEntryAt: now },
      select: { id: true },
    });
    await tx.catalogRequestEntry.create({
      data: { centerId, requestId: request.id, step: "SENT", kind, nameEn, nameAr, message: reason, actorUserId, createdAt: now },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "catalog.request.send",
      entityType: "CatalogRequest",
      entityId: request.id,
      after: { kind, status: "WAITING" },
    });
    await tellKayEdu(tx, centerId, request.id, now);
    return { ok: true, id: request.id };
  }, WRITE_TRANSACTION_OPTIONS);
}

type LockedRequest = { id: string; centerId: string; status: CatalogRequestStatus; kind: CatalogEntryKind; requestedBy: string };

async function lockRequest(tx: Tx, id: string): Promise<LockedRequest | null> {
  const [row] = await tx.$queryRaw<LockedRequest[]>`
    SELECT "id", "centerId", "status", "kind", "requestedBy" FROM "CatalogRequest" WHERE "id" = ${id} FOR UPDATE`;
  return row ?? null;
}

/** After "Ask for changes": what it asks for now, and the exchange goes on. */
export async function resendCatalogRequest(
  db: PrismaClient,
  input: { centerId: string; actorUserId: string; requestId: string; draft: CatalogRequestDraft; now?: Date },
): Promise<SendCatalogRequestResult> {
  const { centerId, actorUserId, requestId } = input;
  const now = input.now ?? new Date();
  const draft = clean(input.draft);
  if (!draft.ok) return draft;
  const { kind, nameEn, nameAr, reason } = draft.value;

  return db.$transaction(async (tx): Promise<SendCatalogRequestResult> => {
    await lockBranchRequests(tx, centerId);
    const row = await lockRequest(tx, requestId);
    if (!row || row.centerId !== centerId) return { ok: false, error: "notFound" };
    if (row.status !== "CHANGES_ASKED") return { ok: false, error: "notWaiting" };
    const there = await alreadyThere(tx, centerId, draft.value, requestId);
    if (there) return there;

    await tx.catalogRequestEntry.create({
      data: { centerId, requestId, step: "RESENT", kind, nameEn, nameAr, message: reason, actorUserId, createdAt: now },
    });
    await tx.catalogRequest.update({
      where: { id: requestId },
      data: { kind, nameEn, nameAr, reason, status: "WAITING", lastEntryAt: now },
    });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: "catalog.request.resend",
      entityType: "CatalogRequest",
      entityId: requestId,
      before: { kind: row.kind, status: row.status },
      after: { kind, status: "WAITING" },
    });
    await tellKayEdu(tx, centerId, requestId, now);
    return { ok: true, id: requestId };
  }, WRITE_TRANSACTION_OPTIONS);
}

export type CatalogRequestAnswer = "ADDED" | "REJECTED" | "CHANGES_ASKED";

export type AnswerCatalogRequestResult =
  | { ok: true; centerId: string }
  | { ok: false; error: "forbidden" | "notFound" | "alreadyAnswered" | "messageRequired" | "tooLong" };

/** Plain strings, so `check:audit-retention` reads the actions from the source. */
const ANSWER_AUDIT = {
  ADDED: "catalog.request.added",
  REJECTED: "catalog.request.reject",
  CHANGES_ASKED: "catalog.request.changes",
} as const;

const ANSWER = {
  ADDED: { kind: "CATALOG_REQUEST_ADDED", key: "added" },
  REJECTED: { kind: "CATALOG_REQUEST_REJECTED", key: "rejected" },
  CHANGES_ASKED: { kind: "CATALOG_REQUEST_CHANGES", key: "changes" },
} as const satisfies Record<CatalogRequestAnswer, { kind: string; key: string }>;

/**
 * KayEdu's answer. A request already closed is refused, so two admins cannot
 * both answer it; one waiting for the branch's changes can still be closed, but
 * not asked for changes twice in a row.
 */
export async function answerCatalogRequest(
  db: PrismaClient,
  input: { actorUserId: string; requestId: string; answer: CatalogRequestAnswer; message: string | null; now?: Date },
): Promise<AnswerCatalogRequestResult> {
  const { actorUserId, requestId, answer } = input;
  const now = input.now ?? new Date();
  const message = input.message?.trim() || null;
  if (!message && answer !== "ADDED") return { ok: false, error: "messageRequired" };
  if (message && message.length > CATALOG_REQUEST_TEXT_MAX) return { ok: false, error: "tooLong" };

  return db.$transaction(async (tx): Promise<AnswerCatalogRequestResult> => {
    if (!(await isPlatformAdminUser(tx, actorUserId))) return { ok: false, error: "forbidden" };
    const row = await lockRequest(tx, requestId);
    if (!row) return { ok: false, error: "notFound" };
    if (!OPEN_CATALOG_REQUEST.includes(row.status) || row.status === answer) return { ok: false, error: "alreadyAnswered" };

    const { centerId } = row;
    await tx.catalogRequestEntry.create({
      data: { centerId, requestId, step: answer satisfies CatalogRequestStep, message, actorUserId, createdAt: now },
    });
    await tx.catalogRequest.update({ where: { id: requestId }, data: { status: answer, lastEntryAt: now } });
    await writeAuditRow(tx, {
      centerId,
      actorUserId,
      action: ANSWER_AUDIT[answer],
      entityType: "CatalogRequest",
      entityId: requestId,
      before: { kind: row.kind, status: row.status },
      after: { kind: row.kind, status: answer },
    });
    // Its Owners and Managers, and whoever sent it — hidden from someone who no longer reaches the branch.
    const told = new Set([...(await branchLeadIds(tx, centerId)), row.requestedBy]);
    await notify(
      tx,
      [...told].map((userId) => ({
        userId,
        kind: ANSWER[answer].kind,
        centerId,
        payload: { catalogRequestId: requestId },
        dedupeKey: dedupeKeys.catalogRequest(ANSWER[answer].key, requestId, now),
      })),
    );
    return { ok: true, centerId };
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Reads ──────────────────────────────────────────────────────────────────

const requestSelect = {
  id: true,
  kind: true,
  nameEn: true,
  nameAr: true,
  reason: true,
  status: true,
  createdAt: true,
  lastEntryAt: true,
  entries: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    select: { id: true, step: true, kind: true, nameEn: true, nameAr: true, message: true, createdAt: true },
  },
} satisfies Prisma.CatalogRequestSelect;

/** One request with its whole exchange. Never says who at the branch, or who at KayEdu, wrote a line. */
export type CatalogRequestView = Prisma.CatalogRequestGetPayload<{ select: typeof requestSelect }>;

/** This branch's own requests: every open one, then the latest answered ones. */
export async function listCenterCatalogRequests(db: PrismaClient, centerId: string): Promise<{ open: CatalogRequestView[]; closed: CatalogRequestView[] }> {
  const [open, closed] = await Promise.all([
    db.catalogRequest.findMany({
      where: scopedWhere(centerId, { status: { in: OPEN_CATALOG_REQUEST } }),
      orderBy: [{ lastEntryAt: "desc" }, { id: "asc" }],
      select: requestSelect,
    }),
    db.catalogRequest.findMany({
      where: scopedWhere(centerId, { status: { notIn: OPEN_CATALOG_REQUEST } }),
      orderBy: [{ lastEntryAt: "desc" }, { id: "asc" }],
      take: CLOSED_CATALOG_REQUESTS_SHOWN,
      select: requestSelect,
    }),
  ]);
  return { open, closed };
}

/** `/admin/catalog`'s number: requests KayEdu has to answer. */
export function countWaitingCatalogRequests(db: PrismaClient): Promise<number> {
  return db.catalogRequest.count({ where: { status: "WAITING" } });
}

export type AdminCatalogRequest = CatalogRequestView & {
  center: { id: string; name: string; nameEn: string | null; organization: { name: string; nameEn: string | null } };
  /** An active entry of that list with one of these names is in the catalog now. */
  inCatalog: boolean;
};

/** Every branch's requests, for KayEdu: waiting ones oldest first; the rest newest first. */
export async function listAdminCatalogRequests(
  db: PrismaClient,
  input: { actorUserId: string; state: "waiting" | "changes" | "closed"; page: number },
): Promise<{ rows: AdminCatalogRequest[]; total: number; counts: Record<"waiting" | "changes" | "closed", number> }> {
  const empty = { rows: [], total: 0, counts: { waiting: 0, changes: 0, closed: 0 } };
  if (!(await isPlatformAdminUser(db, input.actorUserId))) return empty;
  const where: Prisma.CatalogRequestWhereInput =
    input.state === "waiting"
      ? { status: "WAITING" }
      : input.state === "changes"
        ? { status: "CHANGES_ASKED" }
        : { status: { notIn: OPEN_CATALOG_REQUEST } };
  const [rows, groups, systems, grades, subjects] = await Promise.all([
    db.catalogRequest.findMany({
      where,
      orderBy: [{ lastEntryAt: input.state === "waiting" ? "asc" : "desc" }, { id: "asc" }],
      skip: (input.page - 1) * ADMIN_CATALOG_REQUESTS_PAGE_SIZE,
      take: ADMIN_CATALOG_REQUESTS_PAGE_SIZE,
      select: {
        ...requestSelect,
        center: { select: { id: true, name: true, nameEn: true, organization: { select: { name: true, nameEn: true } } } },
      },
    }),
    db.catalogRequest.groupBy({ by: ["status"], _count: { _all: true } }),
    activeEntries(db, "EDUCATION_SYSTEM"),
    activeEntries(db, "GRADE"),
    activeEntries(db, "SUBJECT"),
  ]);
  const entries = { EDUCATION_SYSTEM: systems, GRADE: grades, SUBJECT: subjects };
  const count = (...statuses: CatalogRequestStatus[]) =>
    groups.filter((group) => statuses.includes(group.status)).reduce((sum, group) => sum + group._count._all, 0);
  const counts = { waiting: count("WAITING"), changes: count("CHANGES_ASKED"), closed: count("ADDED", "REJECTED") };
  return {
    rows: rows.map((row) => ({ ...row, inCatalog: entries[row.kind].some((entry) => sameName(entry, row) !== null) })),
    total: counts[input.state],
    counts,
  };
}
