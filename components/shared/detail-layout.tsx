import type { ReactNode } from "react";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * The body of every detail page (R10b, docs/04-design-system.md §5 "Detail
 * page"): a **main** column (two thirds from `lg`) and a **side** column (one
 * third) of cards, one column below `lg`.
 *
 * Reading order below `lg` is main, then side, then `below` — so what a person
 * came to the page to do comes first and the reference cards follow. Put the
 * work in `main` (the record, the roster, the schedule) and the facts and
 * secondary tools in `side`.
 *
 * `below` is a full-width row under both columns for a card that is a long
 * list of its own (a class's roster): it would otherwise make `main` several
 * times taller than `side` and strand the right third blank. `stickySide`
 * keeps the side column in view beside a long `main` (the class page); the column
 * scrolls itself if it is ever taller than the viewport. U2: that inner
 * scroll is why the session page no longer uses it — its receipt's lower
 * sections must be reachable by the page's own scroll. Use `stickySide` only
 * for a side column that is short.
 *
 * **`split` (Y4, docs/04 §15; the default moved to `xl` in Y23).** Where the
 * two columns start: `xl` (the default) or `lg`. At 1024–1279px (a 1280px
 * screen at 125% zoom) a third of the content is ~230px, too narrow for a
 * card, so there the side cards sit **under** the main column in a two-up
 * grid instead of squeezing beside it. Y4 did this for the class page alone;
 * the session, student, teacher and workspace-session pages had the same
 * clipped third, so Y23 made `xl` the rule. `lg` stays available for a page
 * whose side column is only a line or two.
 */
export function DetailLayout({
  main,
  side,
  below,
  stickySide,
  split = "xl",
  className,
}: {
  main: ReactNode;
  side: ReactNode;
  below?: ReactNode;
  stickySide?: boolean;
  split?: "lg" | "xl";
  className?: string;
}) {
  const xl = split === "xl";
  return (
    <div className={cn("flex flex-col gap-6", className)}>
      <div
        className={cn(
          "grid gap-6",
          xl
            ? "xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start"
            : "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start",
        )}
      >
        <div className="flex min-w-0 flex-col gap-6">{main}</div>
        <aside
          className={cn(
            "flex min-w-0 flex-col gap-6",
            // Under the main column (before the split) the side cards share rows.
            // At xl the column stretches its cards again: `items-start` in a flex
            // column shrinks a card to its content, and a card whose rows are
            // container queries (DetailRow, @container) then collapses to a sliver.
            xl && "md:grid md:grid-cols-2 md:items-start xl:flex xl:flex-col xl:items-stretch",
            // The padding/negative margin give the cards' ring room inside the
            // scroll box, which would otherwise clip it.
            stickySide &&
              (xl
                ? "xl:sticky xl:top-24 xl:-m-1 xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto xl:p-1"
                : "lg:sticky lg:top-24 lg:-m-1 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:p-1"),
            // U2 — printed, the column is never a capped scroll box: a page
            // prints every card in full.
            stickySide && "print:static print:m-0 print:max-h-none print:overflow-visible print:p-0",
          )}
        >
          {side}
        </aside>
      </div>
      {below}
    </div>
  );
}

/**
 * One card on a detail page: title, optional one-line description, an optional
 * control on the header's end edge, then the body. Padding, radius and border
 * come from `Card`, so every card on every detail page matches.
 */
export function DetailCard({
  title,
  description,
  icon,
  action,
  children,
  className,
  contentClassName,
}: {
  title: string;
  description?: string;
  /** A lucide icon element; drawn muted beside the title. */
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {icon ? (
            <span aria-hidden className="text-text-muted [&_svg]:size-4">
              {icon}
            </span>
          ) : null}
          {title}
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent className={cn("flex flex-col gap-4", contentClassName)}>
        {children}
      </CardContent>
    </Card>
  );
}
