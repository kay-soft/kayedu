import type { ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";

/**
 * A session's title on a student's or a parent's schedule, opening the
 * session's own page (BUG5, note 29): a 44px target on a phone. Not fetched
 * ahead of the press: a schedule lists up to a hundred of them.
 */
export function SessionTitleLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="inline-flex min-h-11 items-center rounded-sm text-sm font-semibold break-words text-text-primary focus-ring hover:text-brand hover:underline md:min-h-0"
    >
      {children}
    </Link>
  );
}
