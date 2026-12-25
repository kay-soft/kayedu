import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";

import { appOrigin } from "@/lib/app-origin";
import { verifyCurrentPassword } from "@/lib/auth/account";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { clientIp } from "@/lib/auth/request-ip";
import { getAuthUser, getCurrentUser } from "@/lib/auth/session";
import { moneyReadOnly } from "@/lib/auth/support";
import { ctxCan, getTenantContext } from "@/lib/auth/tenant";
import { readBodyWithin } from "@/lib/body-limit";
import { centerExport, recordExport, spendExportBudget } from "@/lib/db/center-export";
import { prisma } from "@/lib/db/client";
import { reportServerError } from "@/lib/monitoring/server";
import { allowedOrigins, isSameOriginRequest } from "@/lib/same-origin";
import { dateKey, centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { passwordSignsIn } from "@/lib/supabase/password-probe";
import { EXPORT_ERRORS, centerExportSchema } from "@/lib/validation/center-export";
import { XLSX_CONTENT_TYPE, xlsxStream } from "@/lib/xlsx-stream";

/**
 * **An Owner's copy of one branch's data (GO4, OD-4)** — `POST` with the
 * password (JSON: `password`, `locale`, `from`, `to`), answered by one Excel
 * file. What is in it is `lib/db/center-export.ts`'s; who may have it is
 * decided here, in this order, and nothing is read before all of it passes:
 *
 * same origin → signed in → one branch, not Whole Management → never KayEdu in
 * support mode → the Owner (`center.data.export`, no matrix cell) → their
 * password, counted with every other password check → the export limits →
 * the audit row. Then the file leaves in pieces as it is read.
 */

const MAX_BODY_BYTES = 8 * 1024;

function refuse(error: (typeof EXPORT_ERRORS)[number], status: number) {
  return NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const allowed = allowedOrigins(request.headers, appOrigin() ?? undefined, request.nextUrl.protocol);
  if (!isSameOriginRequest({ origin, secFetchSite: request.headers.get("sec-fetch-site") }, allowed)) return refuse("forbidden", 403);

  const [authUser, user] = await Promise.all([getAuthUser(), getCurrentUser()]);
  if (!authUser || !user) return refuse("signInRequired", 401);
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return refuse("pickBranch", 400);
  if (moneyReadOnly(ctx)) return refuse("supportNoExport", 403);
  if (!ctxCan(ctx, "center.data.export")) return refuse("forbidden", 403);

  let json: unknown;
  try {
    const body = await readBodyWithin(request, MAX_BODY_BYTES);
    json = body && JSON.parse(new TextDecoder().decode(body));
  } catch {
    return refuse("badInput", 400);
  }
  const input = centerExportSchema.safeParse(json);
  if (!input.success) return refuse("badInput", 400);
  const { password, locale, from, to } = input.data;

  const wrong = await verifyCurrentPassword(
    { verifyPassword: passwordSignsIn },
    { user: ctx.user, authEmail: authUser.email ?? null, ip: await clientIp() },
    password,
  );
  if (wrong && !wrong.ok) {
    if (wrong.error === "rateLimited") return refuse("tooManyTries", 429);
    return wrong.fieldErrors ? refuse("wrongPassword", 400) : refuse("failed", 400);
  }
  if (!(await spendExportBudget(ctx.center.id, ctx.user.id))) return refuse("tooManyExports", 429);

  const range = { from, to };
  const timeZone = centreTimeZone(ctx.settings);
  const t = await getTranslations({ locale, namespace: "DataExportFile" });
  const { sheets } = await centerExport(prisma, { centerId: ctx.center.id, locale, timeZone, range, text: (key) => t(key) });
  await recordExport(prisma, { centerId: ctx.center.id, actorUserId: ctx.user.id, range });

  const file = xlsxStream(sheets, { rightToLeft: locale === "ar" });
  return new NextResponse(streamOf(file), {
    headers: {
      "content-type": XLSX_CONTENT_TYPE,
      "content-disposition": `attachment; filename="kayedu-data-${dateKey(todayInTimezone(timeZone))}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}

/** Read only as fast as it is sent; one that stops half-way is reported, and never looks finished to the page. */
function streamOf(file: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await file.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          console.error(`[kayedu] data export stopped: ${error instanceof Error ? error.name : "unknown"}`);
          await reportServerError(error, { route: "/api/center-export", routeType: "route", method: "POST" });
          controller.error(error);
        }
      },
      async cancel() {
        await file.return(undefined);
      },
    },
    { highWaterMark: 0 },
  );
}
