/**
 * BUG3 (note 8) — moving to the address of the page one is already on
 * (`?q=`, `?studentId=`, `?receipt=`) is a change of what the page shows, not a
 * visit: the scroll position is kept. Next scrolls to the top on every `push`
 * unless told not to. Pure, so the gates can test it.
 */

/** Whether `href` is the page at `pathname` (both without the language), whatever its query. */
export function staysOnPage(href: string, pathname: string): boolean {
  const path = href.split(/[?#]/, 1)[0];
  return path === "" || path === pathname;
}

/** The row to go to after the one at `index` left a list that now holds `count`; null when it is empty. */
export function rowAfterRemoval(index: number, count: number): number | null {
  return count <= 0 ? null : Math.min(Math.max(index, 0), count - 1);
}
