"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { classLabels } from "@/lib/db/staff-add";
import { endTermClasses } from "@/lib/db/term-classes";
import { formatDay, formatTime } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { dayMarker } from "@/lib/scheduling";
import { localeSchema } from "@/lib/validation/auth";

const schema = z.object({ locale: localeSchema, termId: z.string().trim().min(1).max(64) });

export type EndTermClassesState =
  | {
      ok: true;
      classes: number;
      sessionsDeleted: number;
      sessionsCancelled: number;
      /** Sessions kept because they hold payments, ready to show and link. */
      withPayments: { sessionId: string; label: string; when: string }[];
    }
  | { ok: false; error: "forbidden" | "notFound" };

/**
 * "End this term's classes now" (AA5, T13, D-AA5-3): deactivates every active
 * class linked to the term. It sits on Settings → Terms, so it needs that
 * page's `center.settings.edit`, and it ends classes, so it needs
 * `class.manage` too. The classes and the audit rows are the data layer's
 * (`endTermClasses`, one `deactivateClass` each).
 */
export async function endTermClassesAction(input: unknown): Promise<EndTermClassesState> {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx) || !ctxCan(ctx, "center.settings.edit") || !ctxCan(ctx, "class.manage")) {
    return { ok: false, error: "forbidden" };
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "notFound" };
  const { locale, termId } = parsed.data;
  const centerId = ctx.center.id;

  const result = await endTermClasses(prisma, centerId, termId, { actorUserId: ctx.user.id });
  if (!result.ok) return result;

  const withPayments = await Promise.all(
    result.withPayments.map(async (session) => ({
      sessionId: session.sessionId,
      label: (await classLabels(prisma, centerId, locale, [session.classGroupId]))[0] ?? "—",
      when: `${formatDay(dayMarker(session.date), locale)} · ${formatTime(session.startTime, locale)}`,
    })),
  );
  for (const path of [ROUTES.centerSettingsTerms, ROUTES.centerClasses, ROUTES.centerSessions, ROUTES.centerReception]) {
    revalidatePath(`/${locale}${path}`);
  }
  return {
    ok: true,
    classes: result.classes,
    sessionsDeleted: result.sessionsDeleted,
    sessionsCancelled: result.sessionsCancelled,
    withPayments,
  };
}
