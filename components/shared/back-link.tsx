"use client";

import type { MouseEvent } from "react";
import { ArrowLeft } from "lucide-react";

import { LinkButton } from "@/components/shared/link-button";
import { useRouter } from "@/lib/i18n/navigation";
import { backStep, readTrail } from "@/lib/ui/nav-trail";
import { cn } from "@/lib/utils";

/**
 * The one Back control (AA1, D-AA1; docs/04 §5 "Detail page"): a ghost
 * arrow-and-label at the top, start side, of every detail page — `PageHeader`
 * draws it from its `back` prop; a page with no header of its own renders it.
 *
 * It is a real link to the list, so it opens in a new tab and works without
 * JavaScript. A plain click, when the person came here from that very list,
 * goes back to it as they left it (`lib/ui/nav-trail.ts`) — filters, page and
 * scroll position. The arrow mirrors in Arabic.
 */
export function BackLink({ href, label, className }: { href: string; label: string; className?: string }) {
  const router = useRouter();

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const step = backStep(readTrail(), href.split(/[?#]/)[0]);
    if (!step) return;
    event.preventDefault();
    if (step.kind === "history") router.back();
    else router.push(step.href);
  }

  return (
    <LinkButton
      href={href}
      variant="ghost"
      onClick={onClick}
      data-back-link
      className={cn("-ms-3 w-fit text-text-secondary hover:text-text-primary", className)}
    >
      <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
      {label}
    </LinkButton>
  );
}
