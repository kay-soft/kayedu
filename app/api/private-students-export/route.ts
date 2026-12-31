import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { appOrigin } from "@/lib/app-origin";
import { getCurrentUser } from "@/lib/auth/session";
import { teacherActionScope } from "@/lib/auth/teacher-scope";
import { readBodyWithin } from "@/lib/body-limit";
import { prisma } from "@/lib/db/client";
import { ownStudentsSheet, recordOwnExport } from "@/lib/db/private-contact-list";
import { fileStream } from "@/lib/file-stream";
import { checkRateLimits } from "@/lib/rate-limit";
import { allowedOrigins, isSameOriginRequest } from "@/lib/same-origin";
import { DEFAULT_TIMEZONE, dateKey, todayInTimezone } from "@/lib/scheduling";
import { XLSX_CONTENT_TYPE, xlsxStream } from "@/lib/xlsx-stream";

/**
 * **A teacher's own private students, as one Excel file** (ADD7, D-ADD7-20): the
 * contacts on "My private students" and nothing else, for the account that is signed in.
 *
 * Same origin → signed in → the limit → the audit row (a count) → the file, in pieces.
 * No id is taken from the request: nobody can ask for somebody else's list.
 */
const schema = z.object({ locale: z.enum(["ar", "en"]) });

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const allowed = allowedOrigins(request.headers, appOrigin() ?? undefined, request.nextUrl.protocol);
  if (!isSameOriginRequest({ origin: request.headers.get("origin"), secFetchSite: request.headers.get("sec-fetch-site") }, allowed)) return refuse("failed", 403);
  const user = await getCurrentUser();
  if (!user) return refuse("failed", 401);
  let json: unknown;
  try {
    const body = await readBodyWithin(request, 1024);
    json = body && JSON.parse(new TextDecoder().decode(body));
  } catch {
    return refuse("failed", 400);
  }
  const input = schema.safeParse(json);
  if (!input.success) return refuse("failed", 400);
  const { locale } = input.data;
  if (!(await checkRateLimits([{ name: "ownContactsExportPerUser", key: user.id }]))) return refuse("rateLimited", 429);

  const [scope, t] = await Promise.all([teacherActionScope(), getTranslations({ locale, namespace: "OwnStudents.file" })]);
  await recordOwnExport(prisma, user.id);
  const sheet = ownStudentsSheet(prisma, {
    teacherUserId: user.id,
    teachesAt: (scope?.contexts ?? []).map((ctx) => ctx.center.id),
    locale,
    text: (key) => t(key),
  });
  return new NextResponse(fileStream(xlsxStream([sheet], { rightToLeft: locale === "ar" }), "/api/private-students-export"), {
    headers: {
      "content-type": XLSX_CONTENT_TYPE,
      "content-disposition": `attachment; filename="kayedu-my-students-${dateKey(todayInTimezone(DEFAULT_TIMEZONE))}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
