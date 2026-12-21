import { Prisma } from "@prisma/client";
import type { PrismaClient, WorkbookKind } from "@prisma/client";

// Relative imports on purpose — `npm run check:workbooks` exercises this
// module directly, outside the Next.js runtime.
import type { EarningsPeriodChoice } from "../validation/earnings.ts";
import { rangeInstants } from "./analytics.ts";
import { moneyNumber } from "./money-sums.ts";
import { sourceRange, type EarningsSource } from "./teacher-earnings.ts";
import { teacherStudentsAmong, workbookFigures } from "./workbooks.ts";

/**
 * **The teacher's own workbooks and code cards, everywhere (AA8, T48,
 * D-AA8-8, D-AA8-9)** — the read behind Teacher → Workbooks: every product of
 * theirs at every branch in view that lets them see their own
 * (`workbook.own.view`) and in every PERSONAL workspace they own (Z8). Each
 * place is its own query pinned to its `centerId` **and** `teacherId = me`,
 * unioned in memory — never one query across centres (CLAUDE.md rule 1).
 *
 * - **Now** (a balance, D-Y13 item 13): on hand, and at a branch the
 *   teacher's position (owed / paid ahead / settled). A workspace product is
 *   always settled: the cut is 0 and nothing is paid out (rule 15).
 * - **In the period**: copies or cards sold, revenue and the teacher's
 *   share, from the frozen sale snapshots (rule 2), non-voided only. The
 *   period is resolved per place and clamped to the teacher's window, as
 *   Earnings does (`sourceRange`).
 * - **Sales**: the period's sales, newest first. At a branch a buyer is
 *   named only when they are the teacher's student there (the
 *   TEACHER_STUDENTS rule, `teacherStudentsAmong`); anyone else reads as "a
 *   student", a walk-in as "walk-in", and a walk-in's typed name is never
 *   shown. In the teacher's own workspace every buyer is theirs. Never a
 *   phone, an email or any other contact.
 *
 * No `Settlement` reads any of it, and a workspace sale never reaches one
 * (rule 15 — unchanged).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** A place the teacher's products are read at: a branch or one of their workspaces (Earnings' own shape). */
export type ProductPlace = EarningsSource;

export type TeacherProductLine = {
  id: string;
  title: string;
  kind: WorkbookKind;
  active: boolean;
  deleted: boolean;
  /** Piastres per copy or card, current. */
  price: number;
  onHand: number;
  /** A branch product: owed (> 0), paid ahead (< 0) or settled (0). A workspace product: always 0. */
  position: number;
  /** In the period: copies or cards in non-voided sales, their amount and the teacher's share. */
  sold: number;
  revenue: number;
  share: number;
};

export type PlaceProducts = {
  place: ProductPlace;
  /** The period as this place reads it, after the window; null when the window leaves none of it. */
  range: { start: Date; end: Date } | null;
  clampedFrom: Date | null;
  products: TeacherProductLine[];
  totals: { sold: number; revenue: number; share: number; onHand: number; owed: number; paidAhead: number };
};

type PeriodAgg = { workbookId: string; sold: bigint; revenue: bigint; share: bigint };

/** The period's sums per product at one place (64-bit, from the frozen snapshots). */
async function periodSums(
  db: Db,
  centerId: string,
  teacherId: string,
  range: { start: Date; end: Date } | null,
  timeZone: string,
): Promise<Map<string, { sold: number; revenue: number; share: number }>> {
  const result = new Map<string, { sold: number; revenue: number; share: number }>();
  if (!range) return result;
  const instants = rangeInstants({ from: range.start, to: range.end }, timeZone);
  const rows = await db.$queryRaw<PeriodAgg[]>`
    SELECT s."workbookId",
           COALESCE(SUM(s."quantity"), 0)::bigint AS "sold",
           COALESCE(SUM(s."amount"), 0)::bigint AS "revenue",
           COALESCE(SUM(s."teacherShareSnapshot"), 0)::bigint AS "share"
    FROM "WorkbookSale" s
    WHERE s."centerId" = ${centerId} AND s."teacherId" = ${teacherId} AND NOT s."voided"
      ${instants.gte ? Prisma.sql`AND s."soldAt" >= ${instants.gte}` : Prisma.empty}
      ${instants.lt ? Prisma.sql`AND s."soldAt" < ${instants.lt}` : Prisma.empty}
    GROUP BY s."workbookId"`;
  for (const row of rows) {
    result.set(row.workbookId, { sold: moneyNumber(row.sold), revenue: moneyNumber(row.revenue), share: moneyNumber(row.share) });
  }
  return result;
}

/**
 * One place's products for the teacher: every live product of theirs, plus a
 * deleted one that sold in the period (so the rows add up to the totals).
 */
export async function teacherProductsAt(
  db: Db,
  place: ProductPlace,
  teacherId: string,
  choice: EarningsPeriodChoice,
  options: { kind?: WorkbookKind } = {},
  now: Date = new Date(),
): Promise<PlaceProducts> {
  const { range, clampedFrom } = sourceRange(choice, place, now);
  const sums = await periodSums(db, place.centerId, teacherId, range, place.timeZone);
  const books = await db.workbook.findMany({
    where: {
      centerId: place.centerId,
      teacherId,
      ...(options.kind ? { kind: options.kind } : {}),
      OR: [{ deletedAt: null }, { id: { in: [...sums.keys()] } }],
    },
    orderBy: [{ active: "desc" }, { title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, kind: true, active: true, deletedAt: true, price: true },
  });
  const figures = await workbookFigures(db, place.centerId, books.map((book) => book.id));
  const workspace = place.kind === "WORKSPACE";
  const products = books.map((book): TeacherProductLine => {
    const figure = figures.get(book.id);
    const period = sums.get(book.id);
    return {
      id: book.id,
      title: book.title,
      kind: book.kind,
      active: book.active,
      deleted: book.deletedAt !== null,
      price: book.price,
      onHand: figure?.onHand ?? 0,
      position: workspace ? 0 : (figure?.position ?? 0),
      sold: period?.sold ?? 0,
      revenue: period?.revenue ?? 0,
      share: period?.share ?? 0,
    };
  });
  const totals = { sold: 0, revenue: 0, share: 0, onHand: 0, owed: 0, paidAhead: 0 };
  for (const line of products) {
    totals.sold += line.sold;
    totals.revenue += line.revenue;
    totals.share += line.share;
    totals.onHand += line.onHand;
    if (line.position > 0) totals.owed += line.position;
    if (line.position < 0) totals.paidAhead -= line.position;
  }
  return { place, range, clampedFrom, products, totals };
}

export type TeacherSaleLine = {
  id: string;
  placeId: string;
  placeKind: ProductPlace["kind"];
  placeName: string;
  /** The place's time zone (the sale's time is shown in it). */
  timeZone: string;
  workbookId: string;
  title: string;
  kind: WorkbookKind;
  soldAt: Date;
  quantity: number;
  amount: number;
  share: number;
  voided: boolean;
  /** Who bought, as the teacher may see it (D-AA8-9). */
  buyer:
    | { kind: "student"; name: { firstName: string | null; lastName: string | null; firstNameAr: string | null; lastNameAr: string | null; user: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null } } }
    | { kind: "otherStudent" }
    | { kind: "walkIn"; name: string | null };
};

/** The most sales one place contributes to the Sales tab, and the most the tab shows. */
export const TEACHER_SALES_PER_PLACE = 200;
export const TEACHER_SALES_SHOWN = 200;

/** One place's sales of the teacher's products in the period, newest first. */
export async function teacherSalesAt(
  db: Db,
  place: ProductPlace,
  teacherId: string,
  choice: EarningsPeriodChoice,
  options: { kind?: WorkbookKind } = {},
  now: Date = new Date(),
): Promise<TeacherSaleLine[]> {
  const { range } = sourceRange(choice, place, now);
  if (!range) return [];
  const instants = rangeInstants({ from: range.start, to: range.end }, place.timeZone);
  const rows = await db.workbookSale.findMany({
    where: {
      centerId: place.centerId,
      teacherId,
      soldAt: { ...(instants.gte ? { gte: instants.gte } : {}), ...(instants.lt ? { lt: instants.lt } : {}) },
      ...(options.kind ? { workbook: { kind: options.kind } } : {}),
    },
    orderBy: [{ soldAt: "desc" }, { id: "desc" }],
    take: TEACHER_SALES_PER_PLACE,
    select: {
      id: true,
      workbookId: true,
      soldAt: true,
      quantity: true,
      amount: true,
      teacherShareSnapshot: true,
      voided: true,
      buyerName: true,
      studentProfileId: true,
      workbook: { select: { title: true, kind: true } },
      studentProfile: {
        select: {
          firstName: true,
          lastName: true,
          firstNameAr: true,
          lastNameAr: true,
          user: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
        },
      },
    },
  });
  const workspace = place.kind === "WORKSPACE";
  const named = workspace
    ? null
    : await teacherStudentsAmong(
        db,
        place.centerId,
        teacherId,
        rows.flatMap((row) => (row.studentProfileId ? [row.studentProfileId] : [])),
      );
  return rows.map((row): TeacherSaleLine => {
    let buyer: TeacherSaleLine["buyer"];
    if (row.studentProfileId && row.studentProfile) {
      buyer = workspace || named?.has(row.studentProfileId) ? { kind: "student", name: row.studentProfile } : { kind: "otherStudent" };
    } else {
      // A walk-in's typed name is staff's free text at a branch: only the teacher's own workspace shows it.
      buyer = { kind: "walkIn", name: workspace ? row.buyerName : null };
    }
    return {
      id: row.id,
      placeId: place.centerId,
      placeKind: place.kind,
      placeName: place.name,
      timeZone: place.timeZone,
      workbookId: row.workbookId,
      title: row.workbook.title,
      kind: row.workbook.kind,
      soldAt: row.soldAt,
      quantity: row.quantity,
      amount: row.amount,
      share: row.teacherShareSnapshot,
      voided: row.voided,
      buyer,
    };
  });
}

/** The sales of several places merged, newest first, at most `TEACHER_SALES_SHOWN`. */
export function mergeTeacherSales(perPlace: TeacherSaleLine[][]): { rows: TeacherSaleLine[]; capped: boolean } {
  const all = perPlace.flat().sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime() || (a.id < b.id ? 1 : -1));
  return { rows: all.slice(0, TEACHER_SALES_SHOWN), capped: all.length > TEACHER_SALES_SHOWN || perPlace.some((rows) => rows.length >= TEACHER_SALES_PER_PLACE) };
}

/** Totals across places (the page's overall line). */
export function sumPlaces(places: PlaceProducts[]): PlaceProducts["totals"] {
  const total = { sold: 0, revenue: 0, share: 0, onHand: 0, owed: 0, paidAhead: 0 };
  for (const entry of places) {
    for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += entry.totals[key];
  }
  return total;
}
