import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/client";
import { presentNotifications } from "@/lib/notifications/present";
import { accessNoticeTextsSchema } from "@/lib/validation/notifications";

/**
 * The sentences of the access-change toast (Y2, D-Y02) — "You no longer have
 * access to <branch>" / "Your role at <branch> is now <role>" — for the ids
 * the proxy flagged (`?locale=en&ids=a.b`).
 *
 * A route handler, not a Server Action, on purpose: an action posts to the
 * current page's URL, and the page that flags a lost role is exactly the one
 * that then redirects (to the Dashboard, to the landing), so the action's
 * answer came back as that redirect. Under `/api`, the proxy's matcher skips
 * it. The ids are trusted for nothing: only the signed-in person's own
 * `ACCESS_CHANGED` rows answer. Nothing is marked read — the inbox keeps them.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const parsed = accessNoticeTextsSchema.safeParse({
    locale: url.searchParams.get("locale"),
    ids: (url.searchParams.get("ids") ?? "").split(".").filter(Boolean),
  });
  const headers = { "Cache-Control": "no-store" };
  if (!parsed.success) return NextResponse.json({ texts: [] }, { headers });

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ texts: [] }, { headers });

  const rows = await prisma.notification.findMany({
    where: { id: { in: parsed.data.ids }, userId: user.id, kind: "ACCESS_CHANGED", dismissedAt: null },
    orderBy: { createdAt: "asc" },
  });
  const presented = await presentNotifications(rows, parsed.data.locale);
  return NextResponse.json({ texts: presented.map((item) => item.text) }, { headers });
}
