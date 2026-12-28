import { ClipboardPen } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { SessionKind } from "@/lib/session-label";

/**
 * Says what kind of session a row is (R5, docs/04-design-system.md §11.14):
 * a **One-time** session (no class — `brand`, it stands on its own) or an
 * **Extra session** added by hand to a class (`neutral`). A session the
 * class's own schedule made shows nothing — that is the normal case.
 * Never a semantic status colour: those mean present/late/absent/upcoming.
 * Y16 (D-Y16): a **Revision** (on a class or one-time) — `brand`, like a
 * one-time session: it is open to anyone, not the class's own meeting.
 * BUG7 (D-BUG7-9): an **Exam** — the one kind with a colour of its own, orange,
 * the calendar's, and an icon.
 */
export function SessionKindBadge({ kind, className }: { kind: SessionKind | undefined; className?: string }) {
  const t = useTranslations("Sessions.kind");
  if (!kind || kind === "class") return null;
  if (kind === "exam") {
    return (
      <Badge variant="exam" className={className}>
        <ClipboardPen aria-hidden />
        {t(kind)}
      </Badge>
    );
  }
  return (
    <Badge variant={kind === "oneOff" || kind === "revision" ? "brand" : "neutral"} className={className}>
      {t(kind)}
    </Badge>
  );
}
