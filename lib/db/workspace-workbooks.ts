import type { Prisma, PrismaClient, WorkbookBuyerRule, WorkbookKind, WorkbookSale, WorkbookStockKind } from "@prisma/client";

// Relative imports on purpose: `npm run check:workspaces` runs this module
// directly, outside the Next.js runtime. The client is injected.
import { likeSearchToken } from "../like.ts";
import type { WorkbookPurchase } from "../validation/workbooks.ts";
import { WRITE_TRANSACTION_OPTIONS } from "./session-lifecycle.ts";
import {
  attachSessionWorkbook,
  detachSessionWorkbook,
  sellSessionWorkbooksOrThrow,
  SessionWorkbookRefusal,
  type SessionSaleError,
  type SessionWorkbookLinkError,
} from "./session-workbooks.ts";
import { searchWords } from "./students.ts";
import { scopedWhere } from "./tenant-scope.ts";
import {
  addWorkbookCodes,
  createWorkbook,
  deleteWorkbook,
  isClassBuyer,
  recordStockMovement,
  removeWorkbookCodes,
  sellWorkbook,
  updateWorkbook,
  voidWorkbookSale,
  type DeleteWorkbookError,
  type SellWorkbookError,
  type StockMovementError,
  type VoidWorkbookSaleError,
  type WorkbookBuyer,
  type WorkbookConfigError,
} from "./workbooks.ts";
import { authorizeWorkspaceActor, workspacePaymentMethod, type WorkspaceActor } from "./workspace-attendance.ts";
import { WORKSPACE_CUT, type WorkspaceAuthError } from "./workspaces.ts";

/**
 * **Workbooks and codes in a PERSONAL workspace (Z8, D-Z08; docs/02 §18).**
 * Thin wrappers over the **unchanged** Y13–Z7 writers (`lib/db/workbooks.ts`,
 * `lib/db/session-workbooks.ts`), scoped to the workspace's `centerId`. What a
 * wrapper adds is only the workspace's authority and the values a workspace
 * never posts:
 *
 * - **Authority**, re-run from the ids inside the write's own transaction
 *   (`authorizeWorkspaceActor` — W8c/W8d's gate): `workspace.workbooks.manage`
 *   to create, edit, receive, add codes, return / write off, delete and
 *   attach / detach (the owner only — no assistant key stands for it);
 *   `workspace.payments.manage` to sell and void (`payments.workspace` for an
 *   assistant). Every one also needs premium now and the workspace not
 *   archived (`assertWorkspaceWritable`), so a lapsed or archived workspace is
 *   read-only.
 * - **An assistant sells and voids only at a session** (D-Z08 item 4): a sale
 *   carries a session within the assistant's window, and a void names a sale
 *   made at such a session; anything else is forbidden or not-found. Every
 *   audit row it produces carries `onBehalfOfUserId` = the teacher (D-W18).
 * - **Forced values** (D-Z08 item 1): the teacher is the workspace's owner,
 *   the cut is `WORKSPACE_CUT` (PERCENTAGE 0 — the teacher keeps 100 %), and
 *   the method is the hidden Cash (`workspacePaymentMethod`). No teacher
 *   payment, advance or settlement exists here; the writer refuses one too.
 * - **Never on a centre surface** (D-Z08 item 6, CLAUDE.md rule 13): every
 *   read and write filters by the workspace's own `centerId`, which no branch
 *   list, Analytics, roll-up or Explore ever reads.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

type AuthRefusal = { ok: false; error: WorkspaceAuthError };

/** Runs `fn` on one transaction after the workspace gate for `capability`. */
async function inWorkspace<T>(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  capability: "workspace.workbooks.manage" | "workspace.payments.manage",
  now: Date,
  fn: (tx: Tx, auth: { centerId: string; ownerUserId: string; floor: Date | null; onBehalfOfUserId: string | null }) => Promise<T>,
): Promise<T | AuthRefusal> {
  return db.$transaction(async (tx): Promise<T | AuthRefusal> => {
    const auth = await authorizeWorkspaceActor(tx, actor, workspaceId, capability, now);
    if (!auth.ok) return { ok: false, error: auth.error };
    return fn(tx, {
      centerId: auth.access.centerId,
      ownerUserId: auth.access.ownerUserId,
      floor: auth.floor,
      onBehalfOfUserId: auth.onBehalfOfUserId,
    });
  }, WRITE_TRANSACTION_OPTIONS);
}

// ── Products (the owner only) ────────────────────────────────────────────────

export type WorkspaceWorkbookConfig = {
  title: string;
  price: number;
  classGroupId: string | null;
  buyerRule?: WorkbookBuyerRule;
};

/** New workbook or codes product: the owner teaches it, at the forced 0 cut. */
export function workspaceCreateWorkbook(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: WorkspaceWorkbookConfig & { kind?: WorkbookKind; initialCopies?: number | null },
  now: Date = new Date(),
): Promise<{ ok: true; workbookId: string } | { ok: false; error: WorkbookConfigError | WorkspaceAuthError }> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    createWorkbook(tx, {
      ...input,
      ...WORKSPACE_CUT,
      centerId: auth.centerId,
      teacherId: auth.ownerUserId,
      actorUserId: actor.actorUserId,
    }),
  );
}

export function workspaceUpdateWorkbook(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: WorkspaceWorkbookConfig & { workbookId: string; active: boolean },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: WorkbookConfigError | WorkspaceAuthError }> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    updateWorkbook(tx, { ...input, ...WORKSPACE_CUT, centerId: auth.centerId, actorUserId: actor.actorUserId }),
  );
}

type StockResult =
  | { ok: true; movementId: string; onHand: number; active: boolean }
  | { ok: false; error: StockMovementError | WorkspaceAuthError; onHand?: number; lines?: number[] };

/** Receive copies (at a new price, if given), return them, or adjust with a reason. */
export function workspaceRecordStock(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { workbookId: string; kind: WorkbookStockKind; quantity: number; note: string | null; restock: { price: number } | null },
  now: Date = new Date(),
): Promise<StockResult> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    recordStockMovement(tx, {
      centerId: auth.centerId,
      workbookId: input.workbookId,
      kind: input.kind,
      quantity: input.quantity,
      note: input.note,
      restock: input.restock ? { price: input.restock.price, ...WORKSPACE_CUT } : null,
      actorUserId: actor.actorUserId,
    }),
  );
}

/** Add codes (one batch, already parsed) to a codes product. */
export function workspaceAddCodes(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { workbookId: string; codes: readonly string[]; note: string | null; restock: { price: number } | null },
  now: Date = new Date(),
): Promise<StockResult> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    addWorkbookCodes(tx, {
      centerId: auth.centerId,
      workbookId: input.workbookId,
      codes: input.codes,
      note: input.note,
      restock: input.restock ? { price: input.restock.price, ...WORKSPACE_CUT } : null,
      actorUserId: actor.actorUserId,
    }),
  );
}

/** Codes in stock taken out: returned (kept by the teacher) or written off with a reason. */
export function workspaceRemoveCodes(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { workbookId: string; kind: "RETURNED" | "ADJUSTMENT"; codeIds: readonly string[]; note: string | null },
  now: Date = new Date(),
): Promise<StockResult> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    removeWorkbookCodes(tx, { ...input, centerId: auth.centerId, actorUserId: actor.actorUserId }),
  );
}

/** Soft delete: nothing on hand (a workspace product is always settled — D-Z08 item 1). */
export function workspaceDeleteWorkbook(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { workbookId: string },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: DeleteWorkbookError | WorkspaceAuthError; onHand?: number; position?: number }> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, (tx, auth) =>
    deleteWorkbook(tx, { centerId: auth.centerId, workbookId: input.workbookId, actorUserId: actor.actorUserId }),
  );
}

/** Attach a product to one private session, or detach it (D-Z08 item 3). */
export function workspaceLinkSessionWorkbook(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { sessionId: string; workbookId: string; intent: "attach" | "detach" },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: SessionWorkbookLinkError | WorkspaceAuthError }> {
  return inWorkspace(db, actor, workspaceId, "workspace.workbooks.manage", now, async (tx, auth) => {
    const link = { centerId: auth.centerId, sessionId: input.sessionId, workbookId: input.workbookId, actorUserId: actor.actorUserId };
    const result = input.intent === "attach" ? await attachSessionWorkbook(tx, link) : await detachSessionWorkbook(tx, link);
    return result.ok ? { ok: true as const } : result;
  });
}

// ── Selling and voiding (the owner; an assistant at a session) ──────────────

export type WorkspaceSaleResult =
  | { ok: true; sale: WorkbookSale; codes: string[] }
  | { ok: false; error: SellWorkbookError | SessionSaleError | WorkspaceAuthError; onHand?: number };

/**
 * Sells one product, paid in full in the hidden Cash. With a `sessionId` it
 * is Y14's "Sell workbook" on the session page — the session open and today,
 * the product one the session offers, the sale linked to the buyer's roster
 * row if they have one; without one, a sale from the product's own page (the
 * owner only). An assistant always sells at a session within their window.
 */
export async function workspaceSellWorkbook(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: {
    workbookId: string;
    quantity: number;
    buyer: WorkbookBuyer;
    expectedUnitPrice: number;
    sessionId: string | null;
    outsideBuyerConfirmed: boolean;
  },
  now: Date = new Date(),
): Promise<WorkspaceSaleResult> {
  try {
    return await inWorkspace(db, actor, workspaceId, "workspace.payments.manage", now, async (tx, auth): Promise<WorkspaceSaleResult> => {
      const assisting = auth.onBehalfOfUserId !== null;
      if (assisting && !input.sessionId) return { ok: false, error: "forbidden" };
      const method = await workspacePaymentMethod(tx, auth.centerId);
      if (!method) return { ok: false, error: "invalidMethod" };
      if (!input.sessionId) {
        return sellWorkbook(tx, {
          centerId: auth.centerId,
          workbookId: input.workbookId,
          quantity: input.quantity,
          paymentMethodId: method.id,
          buyer: input.buyer,
          expectedUnitPrice: input.expectedUnitPrice,
          outsideBuyerConfirmed: input.outsideBuyerConfirmed,
          actorUserId: actor.actorUserId,
          onBehalfOfUserId: auth.onBehalfOfUserId,
          now,
        });
      }
      const session = await tx.session.findFirst({
        where: scopedWhere(auth.centerId, { id: input.sessionId }),
        select: { id: true, date: true },
      });
      if (!session || (auth.floor && session.date < auth.floor)) return { ok: false, error: "sessionNotFound" };
      const student = input.buyer.kind === "student" ? input.buyer.studentProfileId : null;
      const attendee = student
        ? await tx.sessionAttendee.findFirst({
            where: scopedWhere(auth.centerId, { sessionId: session.id, studentProfileId: student }),
            select: { id: true },
          })
        : null;
      const outcome = await sellSessionWorkbooksOrThrow(tx, {
        centerId: auth.centerId,
        sessionId: session.id,
        purchases: [
          {
            workbookId: input.workbookId,
            quantity: input.quantity,
            expectedUnitPrice: input.expectedUnitPrice,
            outsideConfirmed: input.outsideBuyerConfirmed,
          },
        ],
        paymentMethodId: method.id,
        buyer: input.buyer,
        sessionAttendeeId: attendee?.id ?? null,
        actorUserId: actor.actorUserId,
        onBehalfOfUserId: auth.onBehalfOfUserId,
        now,
      });
      const short = outcome.outOfStock[0];
      if (short) return { ok: false, error: "notEnoughStock", onHand: short.onHand };
      const sale = outcome.sales[0];
      if (!sale) return { ok: false, error: "notOffered" };
      return { ok: true, sale, codes: outcome.codes[sale.id] ?? [] };
    });
  } catch (error) {
    if (error instanceof SessionWorkbookRefusal) return { ok: false, error: error.error };
    throw error;
  }
}

/**
 * Voids a sale (reason required; a codes sale may write its codes off as
 * used). An assistant voids only a sale made at a session within their
 * window — the session page's sales — never one from the product's page.
 */
export function workspaceVoidWorkbookSale(
  db: PrismaClient,
  actor: WorkspaceActor,
  workspaceId: string,
  input: { saleId: string; reason: string; codesUsed: boolean },
  now: Date = new Date(),
): Promise<{ ok: true; workbookId: string; sessionId: string | null } | { ok: false; error: VoidWorkbookSaleError | WorkspaceAuthError }> {
  return inWorkspace(db, actor, workspaceId, "workspace.payments.manage", now, async (tx, auth) => {
    const sale = await tx.workbookSale.findFirst({
      where: scopedWhere(auth.centerId, { id: input.saleId }),
      select: { id: true, sessionId: true, session: { select: { date: true } } },
    });
    if (!sale) return { ok: false as const, error: "notFound" as const };
    if (auth.onBehalfOfUserId !== null && (!sale.session || (auth.floor && sale.session.date < auth.floor))) {
      return { ok: false as const, error: "notFound" as const };
    }
    const result = await voidWorkbookSale(tx, {
      centerId: auth.centerId,
      saleId: sale.id,
      reason: input.reason,
      codesUsed: input.codesUsed,
      actorUserId: actor.actorUserId,
      onBehalfOfUserId: auth.onBehalfOfUserId,
      now,
    });
    return result.ok ? { ok: true as const, workbookId: result.workbookId, sessionId: sale.sessionId } : result;
  });
}

// ── Reads (the pages' own; display only) ────────────────────────────────────

/**
 * The Sell dialog's buyer search in a workspace: the workspace's own active
 * students by local name or student code — **never by phone** (an assistant
 * may lack `students.phones`, D-W41 item 9, and the answer is the same for
 * the teacher) — bounded for a dropdown.
 */
export async function searchWorkspaceBuyers(
  db: Db,
  centerId: string,
  query: string,
): Promise<{ id: string; firstName: string; lastName: string; studentCode: string }[]> {
  const tokens = searchWords(query).map(likeSearchToken).filter(Boolean).slice(0, 5);
  if (tokens.length === 0) return [];
  const rows = await db.studentProfile.findMany({
    where: scopedWhere(centerId, {
      active: true,
      AND: tokens.map((token) => {
        const contains = { contains: token, mode: "insensitive" as const };
        return {
          OR: [
            { studentCode: contains },
            // Z12 (D-Z12): either of the person's names.
            { firstName: contains },
            { lastName: contains },
            { firstNameAr: contains },
            { lastNameAr: contains },
          ],
        };
      }),
    }),
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    take: 8,
    select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, studentCode: true },
  });
  return rows.map((row) => ({ id: row.id, firstName: row.firstName ?? "", lastName: row.lastName ?? "", firstNameAr: row.firstNameAr ?? "", lastNameAr: row.lastNameAr ?? "", studentCode: row.studentCode }));
}

/** Whether a workspace student counts as the product's class's (the Sell dialog's warning). */
export async function isWorkspaceClassBuyer(
  db: Db,
  centerId: string,
  workbookId: string,
  studentProfileId: string,
): Promise<boolean | null> {
  const book = await db.workbook.findFirst({
    where: scopedWhere(centerId, { id: workbookId, deletedAt: null }),
    select: { id: true, classGroupId: true, buyerRule: true },
  });
  if (!book) return null;
  if (book.buyerRule === "ANYONE") return true;
  return isClassBuyer(db, centerId, book, studentProfileId);
}

export type { WorkbookPurchase };
