import { z } from "zod";

/**
 * Raw-argument Server Actions (SEC-2c, SEC-52) — the type-aheads and lookups a
 * client component calls with plain arguments instead of a FormData. A Server
 * Action is a public endpoint: whatever its TypeScript signature says, each
 * argument arrives as whatever the caller posted (an object, a number, a
 * 10,000-character string). Each such action parses its arguments here first
 * and answers "nothing" (an empty list, "not found") to anything else — so a
 * crafted value never reaches a Prisma `where`, and an over-long search never
 * fans out into the database.
 */

/** The longest search a type-ahead accepts; longer is refused, not truncated. */
export const SEARCH_QUERY_MAX = 80;

const recordId = z.string().trim().min(1).max(64);
const searchQuery = z.string().trim().max(SEARCH_QUERY_MAX);
const locale = z.enum(["ar", "en"]).catch("en");

/** `(query)` */
export const searchArgs = z.tuple([searchQuery]);
/** `(recordId, query)` — a search bound to one class, session or teacher. */
export const boundSearchArgs = z.tuple([recordId, searchQuery]);
/** `(currentParams, query)` — the teacher session list keeps its own query string. */
export const paramsSearchArgs = z.tuple([z.string().max(500), searchQuery]);
/** `(phone)` — normalized afterwards by `lib/phone.ts`, the one normalizer. */
export const phoneLookupArgs = z.tuple([z.string().max(40)]);
/** `(phone, branchId?)` — F1: the Add teacher lookup, at the branch the form targets. */
export const branchPhoneLookupArgs = z.tuple([z.string().max(40), recordId.optional()]);
/** `(workbookId, studentProfileId, sessionId | null)` — AA8: the Sell dialog's "may this student buy it?" (D-AA8-1). */
export const workbookBuyerArgs = z.tuple([recordId, recordId, recordId.nullable()]);
/** `(workspaceId, workbookId, studentProfileId, sessionId | null)` — Z8: the same question in a PERSONAL workspace. */
export const workspaceWorkbookBuyerArgs = z.tuple([recordId, recordId, recordId, recordId.nullable()]);
/** `(sessionId)` — BUG3: the students of the session a sale is made at. */
export const sessionBuyersArgs = z.tuple([recordId]);
/** `(workspaceId, sessionId)` — BUG3: the same list in a PERSONAL workspace. */
export const workspaceSessionBuyersArgs = z.tuple([recordId, recordId]);
/** `(workspaceId, query)` — Z8: the workspace Sell dialog's buyer search. */
export const workspaceSearchArgs = z.tuple([recordId, searchQuery]);
/** `(sessionId, typedOrScanned, locale)` — reception session mode. */
export const receptionInputArgs = z.tuple([recordId, z.string().max(200), locale]);
/** `(sessionId, studentProfileId, locale)` — reception session mode. */
export const receptionStudentArgs = z.tuple([recordId, recordId, locale]);

/** The parsed arguments, or null when they are not what the action takes. */
export function parseActionArgs<S extends z.ZodType>(schema: S, args: unknown[]): z.output<S> | null {
  const parsed = schema.safeParse(args);
  return parsed.success ? parsed.data : null;
}
