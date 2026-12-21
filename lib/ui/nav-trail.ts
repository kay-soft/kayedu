/**
 * Where the person came from, inside the app (AA1, D-AA1) — what the one Back
 * control (`components/shared/back-link.tsx`) reads to return to a list **as it
 * was left**, filters included. Kept in memory by `NavigationTrail` (the root
 * layout); a reload forgets it and Back falls back to the list's plain URL.
 *
 * Pure and free of imports, so `check:design` runs the rules directly.
 */
export type Visit = {
  /** The pathname without its locale ("/sessions"). */
  path: string;
  /** Pathname and query without the locale — what a soft navigation takes. */
  href: string;
  /** The address bar as it is, locale included: two visits are the same entry only when this is equal. */
  raw: string;
};

export type Trail = {
  current: Visit | null;
  /** The last visit on another page — where this one was opened from. */
  from: Visit | null;
  /** The address this page was opened at; a filter or tab on it moves the address, not the page. */
  arrivedAt: string | null;
  /** Reached with the browser's own Back or Forward: the entry behind is then not `from`. */
  popped: boolean;
};

export const EMPTY_TRAIL: Trail = { current: null, from: null, arrivedAt: null, popped: false };

/** The trail after arriving at `visit`. */
export function nextTrail(trail: Trail, visit: Visit, popped: boolean): Trail {
  if (trail.current?.path === visit.path) return { ...trail, current: visit };
  return { current: visit, from: trail.current, arrivedAt: visit.raw, popped };
}

export type BackStep = { kind: "history" } | { kind: "href"; href: string } | null;

/**
 * How Back reaches the list at `listPath`: one step back in the browser's
 * history when the list is the entry right behind (its filters and scroll come
 * back with it), the list's remembered address when this page has moved on
 * since (a tab, the other language, the browser's Back), and null — the link's
 * own plain URL — when the person did not come from that list.
 */
export function backStep(trail: Trail, listPath: string): BackStep {
  if (!trail.from || trail.from.path !== listPath) return null;
  if (!trail.popped && trail.current?.raw === trail.arrivedAt) return { kind: "history" };
  return { kind: "href", href: trail.from.href };
}

let trail: Trail = EMPTY_TRAIL;

export function recordVisit(visit: Visit, popped: boolean): void {
  trail = nextTrail(trail, visit, popped);
}

export function readTrail(): Trail {
  return trail;
}
