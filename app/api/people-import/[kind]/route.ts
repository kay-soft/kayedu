import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";

import { appOrigin } from "@/lib/app-origin";
import { readBodyWithin } from "@/lib/body-limit";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getCurrentUser } from "@/lib/auth/session";
import { ctxCan, getTenantContext, type TenantContext } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import {
  IMPORT_LIMITS,
  STUDENT_COLUMNS,
  TEACHER_COLUMNS,
  analyseImport,
  buildImportTemplate,
  importFingerprint,
  importLists,
  parseImportFile,
  spendImportBudget,
  writeImport,
  type ImportKind,
  type ImportTexts,
} from "@/lib/db/people-import";
import { ROUTES } from "@/lib/routes";
import { allowedOrigins, isSameOriginRequest } from "@/lib/same-origin";
import { revalidatePath } from "next/cache";

/**
 * Import from Excel (AA9, T3 — `lib/db/people-import.ts`). Under `/api`
 * because a filled template may be 2 MB, over a Server Action's 1 MB body.
 *
 * - `GET  /api/people-import/<students|teachers>?locale=ar` — the template.
 * - `POST /api/people-import/<students|teachers>` — multipart `file`, `locale`,
 *   `mode` ("preview" | "import") and, to import, the previewed `fingerprint`.
 *
 * Every call: a signed-in person at a branch (not Whole Management) holding
 * `student.manage` / `teacher.manage` there. A POST also passes the same-origin
 * test a route handler needs (SEC-52) and spends the import budget (per staff
 * member and per branch). Nothing is written but by `mode=import`.
 */

type Kind = ImportKind;
/** The file at its cap, and the form's own few fields around it. */
const MAX_BODY_BYTES = IMPORT_LIMITS.maxBytes + 64 * 1024;
const PERMISSION = { students: "student.manage", teachers: "teacher.manage" } as const;

function parseKind(value: string): Kind | null {
  return value === "students" || value === "teachers" ? value : null;
}

function parseLocale(value: string | null | undefined): "ar" | "en" {
  return value === "en" ? "en" : "ar";
}

async function importContext(kind: Kind): Promise<{ ctx: TenantContext } | { error: string; status: number }> {
  const user = await getCurrentUser();
  if (!user) return { error: "signInRequired", status: 401 };
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return { error: "pickBranch", status: 400 };
  if (!ctxCan(ctx, PERMISSION[kind])) return { error: "forbidden", status: 403 };
  return { ctx };
}

/** The headers in both languages, the notes and list labels in the template's. */
async function importTexts(kind: Kind, locale: "ar" | "en"): Promise<ImportTexts> {
  const [t, tEn, tAr] = await Promise.all([
    getTranslations({ locale, namespace: "PeopleImport" }),
    getTranslations({ locale: "en", namespace: "PeopleImport" }),
    getTranslations({ locale: "ar", namespace: "PeopleImport" }),
  ]);
  const columns = kind === "students" ? STUDENT_COLUMNS : TEACHER_COLUMNS;
  return {
    locale,
    sheet: t(`sheet.${kind}`),
    listsSheet: t("sheet.lists"),
    headers: Object.fromEntries(columns.map((column) => [column.key, { en: tEn(`columns.${column.key}`), ar: tAr(`columns.${column.key}`) }])),
    notes: Object.fromEntries(columns.map((column) => [column.key, t(`notes.${column.key}`)])),
    listHeaders: { grades: t("lists.grades"), systems: t("lists.systems"), subjects: t("lists.subjects"), yesNo: t("lists.yesNo") },
    yes: { en: tEn("lists.yes"), ar: tAr("lists.yes") },
    no: { en: tEn("lists.no"), ar: tAr("lists.no") },
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const kind = parseKind((await params).kind);
  if (!kind) return NextResponse.json({ error: "notFound" }, { status: 404 });
  const scope = await importContext(kind);
  if ("error" in scope) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const locale = parseLocale(request.nextUrl.searchParams.get("locale"));
  const [texts, lists] = await Promise.all([importTexts(kind, locale), importLists(prisma, scope.ctx.center.id)]);
  const file = await buildImportTemplate(kind, texts, lists);
  const name = `kayedu-${kind}-template.xlsx`;
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const origin = request.headers.get("origin");
  const allowed = allowedOrigins(request.headers, appOrigin() ?? undefined, request.nextUrl.protocol);
  if (!isSameOriginRequest({ origin, secFetchSite: request.headers.get("sec-fetch-site") }, allowed)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const kind = parseKind((await params).kind);
  if (!kind) return NextResponse.json({ error: "notFound" }, { status: 404 });
  // A body far over the cap is refused before it is read (the form also says 2 MB).
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: "tooLarge" }, { status: 413 });

  const scope = await importContext(kind);
  if ("error" in scope) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const { ctx } = scope;

  let form: FormData;
  try {
    // The declared size is only the sender's word: reading stops at the cap (UI2).
    const body = await readBodyWithin(request, MAX_BODY_BYTES);
    if (!body) return NextResponse.json({ error: "tooLarge" }, { status: 413 });
    form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return NextResponse.json({ error: "unreadable" }, { status: 400 });
  }
  const locale = parseLocale(String(form.get("locale") ?? ""));
  const mode = form.get("mode") === "import" ? "import" : "preview";
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "fileMissing" }, { status: 400 });
  if (file.size > IMPORT_LIMITS.maxBytes) return NextResponse.json({ error: "tooLarge" }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fingerprint = importFingerprint(bytes);
  if (mode === "import" && form.get("fingerprint") !== fingerprint) {
    return NextResponse.json({ error: "fileChanged" }, { status: 409 });
  }

  if (!(await spendImportBudget(ctx.center.id, ctx.user.id))) return NextResponse.json({ error: "rateLimited" }, { status: 429 });

  const [texts, lists] = await Promise.all([importTexts(kind, locale), importLists(prisma, ctx.center.id)]);
  const parsed = await parseImportFile(kind, bytes, texts.headers);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, column: parsed.column ?? null }, { status: 400 });

  const analysis = await analyseImport(prisma, {
    kind,
    centerId: ctx.center.id,
    actorUserId: ctx.user.id,
    locale,
    rows: parsed.rows,
    texts,
    lists,
  });

  if (mode === "preview") {
    return NextResponse.json({
      status: "preview",
      fingerprint,
      total: analysis.total,
      valid: analysis.valid,
      errors: analysis.errors,
      duplicates: analysis.duplicates,
    });
  }

  const outcome = await writeImport(prisma, { kind, centerId: ctx.center.id, actorUserId: ctx.user.id, locale, analysis });
  for (const path of kind === "students" ? [ROUTES.centerStudents, ROUTES.centerReception] : [ROUTES.centerTeachers]) {
    revalidatePath(`/${locale}${path}`);
  }
  return NextResponse.json({
    status: "done",
    created: outcome.created,
    failed: outcome.failed,
    skipped: analysis.errors.length > 0 || analysis.duplicates.length > 0
      ? new Set([...analysis.errors, ...analysis.duplicates].map((issue) => issue.row)).size
      : 0,
  });
}
