import type { CatalogEntryKind } from "./catalog.ts";

/**
 * A branch's request for a missing catalog entry (BUG4, D-BUG4-3): what the
 * form, the server and `lib/db/catalog-requests.ts` share.
 */

/** The reason, and each message of the exchange (the database's CHECK holds the same number). */
export const CATALOG_REQUEST_TEXT_MAX = 500;

export type CatalogRequestDraft = { kind: CatalogEntryKind; nameEn: string; nameAr: string; reason: string };

export type CatalogRequestTextError = "nameEnRequired" | "nameArRequired" | "reasonRequired" | "tooLong";
