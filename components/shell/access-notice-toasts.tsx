"use client";

import { useEffect } from "react";
import { useLocale } from "next-intl";

import { notify } from "@/components/ui/toast";
import { usePathname } from "@/lib/i18n/navigation";
import { logBestEffort } from "@/lib/log";
import { ACCESS_NOTICE_FLASH_COOKIE, ACCESS_NOTICE_MAX } from "@/lib/ui/access-notice-cookie";

const ID = /^[0-9a-f-]{36}$/;

/** The flagged ids — left in place until they have been shown. */
function flaggedIds(): string[] {
  const entry = document.cookie.split("; ").find((part) => part.startsWith(`${ACCESS_NOTICE_FLASH_COOKIE}=`));
  if (!entry) return [];
  return decodeURIComponent(entry.slice(ACCESS_NOTICE_FLASH_COOKIE.length + 1))
    .split(".")
    .filter((id) => ID.test(id))
    .slice(0, ACCESS_NOTICE_MAX);
}

function clearFlag() {
  document.cookie = `${ACCESS_NOTICE_FLASH_COOKIE}=; path=/; max-age=0`;
}

/**
 * Ids already asked for in this page's life. The flag is cleared only once the
 * toasts are up: a page that leaves (a redirect to the Dashboard, the landing)
 * before the answer arrives leaves the flag for the next one, and a client
 * navigation — same module, same set — never asks twice.
 */
const asked = new Set<string>();

/** How long a toast must have been up before its flag is spent. */
const SHOWN_AFTER_MS = 1500;

/**
 * True while this document is being redirected elsewhere: a page that
 * redirected after it began streaming (the Dashboard redirect of a page the new
 * role cannot open) carries Next's `<meta id="__next-page-redirect"
 * http-equiv="refresh" content="1;url=…">`, and is about to be replaced —
 * possibly by a full load that would wipe a toast raised here. The destination
 * shows it instead. Once a client navigation has reached the target, the tag
 * (if it lingers) names the current path and no longer counts.
 */
function redirectingAway(): boolean {
  const content = document.getElementById("__next-page-redirect")?.getAttribute("content") ?? "";
  const target = content.split("url=")[1];
  if (!target) return false;
  return new URL(target, window.location.href).pathname !== window.location.pathname;
}

/**
 * **The access-change toast (Y2, D-Y02).** Mounted once, beside the toast
 * layer, in the root layout. On every navigation it looks for the proxy's
 * flag (`kayedu_access_notice`): when the person's access changed since they
 * last saw it, it asks the server for the sentences — "You no longer have
 * access to <branch>", "Your role at <branch> is now <role>" — and raises one
 * info toast each. No flag, no request: nothing is polled.
 */
export function AccessNoticeToasts() {
  const pathname = usePathname();
  const locale = useLocale();

  useEffect(() => {
    if (redirectingAway()) return;
    const ids = flaggedIds().filter((id) => !asked.has(id));
    if (ids.length === 0) return;
    for (const id of ids) asked.add(id);
    // A route handler, not a Server Action: an action would post to this page,
    // which may itself be redirecting (see app/api/access-notices/route.ts).
    fetch(`/api/access-notices?locale=${locale}&ids=${ids.join(".")}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`access notices: ${response.status}`);
        const { texts } = (await response.json()) as { texts: string[] };
        for (const text of texts) notify("info", text);
        // Cleared once the toasts have been on screen a moment: a page that
        // is replaced sooner (a redirect while the answer was on its way can
        // reload the document) leaves the flag for the next page to show.
        window.setTimeout(clearFlag, SHOWN_AFTER_MS);
      })
      .catch((error: unknown) => {
        // Not shown: the next navigation may ask again.
        for (const id of ids) asked.delete(id);
        logBestEffort("access notice toast")(error);
      });
  }, [pathname, locale]);

  return null;
}
