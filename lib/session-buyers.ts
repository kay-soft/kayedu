import { matchesPerson, searchRank } from "./search.ts";

/**
 * **Who the Sell dialog offers when a session is chosen (BUG3, D-BUG3-13).**
 * The session's own students come first — those who attended, then the others,
 * each by name — and typing filters them. The branch-wide search still runs
 * beside it, so any student of the branch can be found by code, name or phone.
 *
 * Pure and import-light: the dialog runs it, and `check:workbooks` tests it.
 * The list itself is read by `lib/db/session-buyers.ts`.
 */

/** A student as the Sell dialog lists and keeps them. */
export type Buyer = {
  id: string;
  /** The name in the page's language. */
  primary: string;
  /** The student's code. */
  secondary?: string;
};

/** A student of the chosen session. */
export type SessionBuyer = Buyer & {
  /** The name in the other language: typed, it finds them too; never shown. */
  altLabel: string | null;
  secondary: string;
  /** Checked in: Present or Late. */
  attended: boolean;
};

export type BuyerGroups = {
  attended: SessionBuyer[];
  others: SessionBuyer[];
  /** Found by the branch-wide search and not of this session. */
  branch: Buyer[];
};

const person = (buyer: SessionBuyer) => ({ names: [buyer.primary, buyer.altLabel], codes: [buyer.secondary] });

/**
 * What the dialog shows for `query`. A student of the session whom only the
 * branch search found (by phone, which the list does not carry) is shown in
 * their own group, never twice.
 */
export function buyerGroups(query: string, session: readonly SessionBuyer[], found: readonly Buyer[]): BuyerGroups {
  const foundIds = new Set(found.map((row) => row.id));
  const shown = session.filter((row) => foundIds.has(row.id) || matchesPerson(query, person(row)));
  const ofSession = new Set(session.map((row) => row.id));
  return {
    attended: shown.filter((row) => row.attended),
    others: shown.filter((row) => !row.attended),
    branch: found.filter((row) => !ofSession.has(row.id)),
  };
}

/**
 * Who Enter picks: the student whose code was typed in full, wherever they
 * are listed, else the first one shown. Nothing typed picks nobody.
 */
export function typedBuyer(query: string, groups: BuyerGroups): Buyer | null {
  if (query.trim() === "") return null;
  const shown: Buyer[] = [...groups.attended, ...groups.others, ...groups.branch];
  return shown.find((row) => searchRank(query, { names: [], codes: [row.secondary] }) === 0) ?? shown[0] ?? null;
}
