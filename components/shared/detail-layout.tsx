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
 * `top` and `below` are full-width rows above and under both columns, for a card
 * that is a long list of its own (a roster): inside `main` it would make that
 * column several times taller than `side` and strand the right third blank.
 * Z15 (D-Z15): `stickySide` is gone. It capped the side column at the viewport's
 * height and let it scroll inside itself, but its cards are flex items that
 * shrink — `Card` is `overflow-hidden` — so a taller column did not scroll, it
 * **clipped every card** (the class page's Key facts and Sessions cards were cut
 * off at 100% and had to be zoomed out to read). Every card now flows with the
 * page's own scroll.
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
  top,
  main,
  side,
  below,
  split = "xl",
  className,
}: {
  /** A full-width row above both columns (Z15: the session page's roster). */
  top?: ReactNode;
  main: ReactNode;
  side: ReactNode;
  below?: ReactNode;
  split?: "lg" | "xl";
  className?: string;
}) {
  const xl = split === "xl";
  return (
    <div className={cn("flex flex-col gap-6", className)}>
      {top}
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
            xl && "md:grid md:grid-cols-2 md:items-start xl:flex xl:flex-col xl:items-stretch [&>*:last-child:nth-child(odd)]:col-span-2",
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
  description?: ReactNode;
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
