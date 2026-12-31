import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { getCurrentUser } from "@/lib/auth/session";
import { teacherActionScope } from "@/lib/auth/teacher-scope";
import { ctxCan } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { ownRequestPlace } from "@/lib/db/own-requests";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * Where "Your request was accepted" leads (BUG5, note 31): the list that shows
 * that request. Sessions → Requested for a session they asked for; Classes → My
 * requests for a class, at a branch they teach at; the Branches page for one
 * they only asked, and for bringing their own students (ADD6). Their own request, or "not found".
 */
export default async function TeacherRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const [user, { id }, locale] = await Promise.all([getCurrentUser(), params, getLocale()]);
  if (!user) return redirect({ href: ROUTES.login, locale });
  const place = await ownRequestPlace(prisma, user.id, id);
  if (!place) notFound();
  const scope = await teacherActionScope();
  const branch = scope?.contexts.find((ctx) => ctx.center.id === place!.centerId);
  const href = !scope || place!.kind === "branch"
    ? ROUTES.teacherCenters
    : place!.kind === "session"
      ? `${ROUTES.teacherSessions}?tab=requested`
      : branch && ctxCan(branch, "changeRequest.create")
        ? `${ROUTES.teacherClasses}?tab=requests`
        : ROUTES.teacherCenters;
  redirect({ href, locale });
}
