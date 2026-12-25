import type { ReactNode } from "react";

import { BackLink } from "@/components/shared/back-link";
import { cn } from "@/lib/utils";

/**
 * Several header actions (UI1, docs/04 §19.2): two across on a phone, where each
 * had taken a full row, and one wrapping row from `sm`. A long label takes two lines
 * on a phone, never past the button's edge.
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center",
        "max-sm:[&>*]:min-w-0 max-sm:[&>*]:px-2",
        "max-sm:[&_:is(a,button)]:h-auto max-sm:[&_:is(a,button)]:min-h-11 max-sm:[&_:is(a,button)]:px-2 max-sm:[&_:is(a,button)]:leading-tight max-sm:[&_:is(a,button)]:whitespace-normal",
      )}
    >
      {children}
    </div>
  );
}

/**
 * The page header every screen opens with (docs/04-design-system.md §5 "Page
 * header"): a 24px/700 title, an optional one-line description under it, and
 * the page's actions on the end edge.
 *
 * Below `sm` the actions drop under the title. From `sm` they sit beside it
 * **only while the title keeps 18rem** (UI1, docs/04 §19.2): the row wraps by
 * itself, so three buttons at 768px go under the title instead of crushing it. Actions are passed
 * as a node — a `LinkButton`, a dialog trigger, an `ActionBar` — and are laid
 * out here, so no page hand-rolls its own flex row beside the title.
 *
 * **Detail pages (R10b, §5 "Detail page")** add three optional slots so the
 * four of them open identically: `back` is the way to the list (`BackLink`, a
 * ghost arrow-and-label above the title, mirrored in Arabic, returning to the
 * list as it was left — navigation is not a verb, so it stays out of the action bar), `leading` is an avatar beside the
 * title, and `meta` is the row of status badges and key facts under the
 * description. The verbs go in `action` as one `ActionBar`.
 *
 * `headingLevel` 2 (Z8) is for a view drawn under another page header — a
 * workspace tab, whose layout owns the page’s h1.
 */
export function PageHeader({
  title,
  description,
  action,
  leading,
  meta,
  back,
  compactOnPhone,
  className,
  headingLevel = 1,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  /** An avatar or photo drawn beside the title (detail pages). */
  leading?: ReactNode;
  /** Badges and key facts under the description (detail pages). */
  meta?: ReactNode;
  /** The link back to the list, already translated. */
  back?: { href: string; label: string };
  /** Hide the description below `sm` — the desk, where the search must start high (docs/04 §14.5). */
  compactOnPhone?: boolean;
  className?: string;
  /** 2 under another page’s h1 (a workspace tab); 1 by default. */
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {back ? <BackLink href={back.href} label={back.label} /> : null}

      {/* The actions sit beside the title from sm; the row wraps by itself when
          the title would get less than 18rem (UI1, docs/04 §19.2). */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-6">
        <div className="flex min-w-0 items-start gap-4 sm:flex-[1_1_18rem]">
          {leading}
          <div className="min-w-0 flex-1">
            <Heading
              className={cn(
                "leading-tight text-balance text-text-primary",
                headingLevel === 2 ? "text-lg font-semibold" : "text-xl font-bold md:text-2xl",
              )}
            >
              {title}
            </Heading>
            {description ? (
              <p className={cn("mt-1 max-w-[80ch] text-sm text-pretty text-text-secondary", compactOnPhone && "hidden sm:block")}>
                {description}
              </p>
            ) : null}
            {meta ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text-secondary">
                {meta}
              </div>
            ) : null}
          </div>
        </div>
        {action ? (
          <div className="flex w-full max-w-full flex-wrap items-center gap-2 sm:w-auto">{action}</div>
        ) : null}
      </div>
    </div>
  );
}
