/**
 * Which nav item the current route belongs to — exactly one, or none (Y1,
 * D-Y01). An item matches when the path is its `href` or sits under it; when
 * several match, the **longest href wins**, so a root item such as the parent
 * portal's `/parent` is never lit while its sibling `/parent/calendar` is the
 * page being viewed. A pure function, shared by every shell.
 */
export function activeNavHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathname !== href && !pathname.startsWith(`${href}/`)) continue;
    if (best === null || href.length > best.length) best = href;
  }
  return best;
}
