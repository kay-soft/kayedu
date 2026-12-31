import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";

import { appOrigin } from "@/lib/app-origin";
import { getCurrentUser } from "@/lib/auth/session";
import { teacherBranchContext } from "@/lib/auth/teacher-scope";
import { ctxCan } from "@/lib/auth/tenant";
import { readBodyWithin } from "@/lib/body-limit";
import { prisma } from "@/lib/db/client";
import { IMPORT_LIMITS, buildImportTemplate, checkImportRows, importFingerprint, importLists, parseImportFile } from "@/lib/db/people-import";
import { bringRight } from "@/lib/db/private-right";
import { BRING_MAX, bringManyStudents, countOtherStudy, type StudentToBring } from "@/lib/db/private-students";
import { ownPlace, type OwnPlace, type TeacherActor } from "@/lib/db/teacher-students";
import { importTexts } from "@/lib/people-import-texts";
import { checkRateLimits } from "@/lib/rate-limit";
import { ROUTES } from "@/lib/routes";
import { allowedOrigins, isSameOriginRequest } from "@/lib/same-origin";

/**
 * A teacher's own private students from Excel, into **one class of theirs** at a
 * branch (ADD6, D-ADD6-7). The branch's own template and the same checks of what
 * is typed (`checkImportRows`), and then this teacher's writer
 * (`bringManyStudents`), never the branch's import.
 *
 * - `GET  ?center=…&class=…&locale=ar` — the template.
 * - `POST` — multipart `file`, `locale`, `centerId`, `classId`, `mode` ("preview" |
 *   "import") and, to import, the previewed `fingerprint`.
 *
 * Every call: a signed-in teacher of that branch with `student.manage.own`, the
 * right to bring private students **now** (`bringRight`, asked again for every
 * student that is written), and a class of theirs there. A POST also passes the
 * same-origin test (SEC-52) and spends a limit of the teacher's own.
 *
 * **The preview says nothing about who is registered**: it reads the file alone.
 * A number that is on a student of the branch, or of another teacher, is neither
 * refused nor marked — the result says "Added" for that row like for any other.
 */

const MAX_BODY_BYTES = IMPORT_LIMITS.maxBytes + 64 * 1024;

const refuse = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
const localeOf = (value: unknown): "ar" | "en" => (value === "en" ? "en" : "ar");
const idOf = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null);

type Scope = { actor: TeacherActor; classGroupId: string; target: OwnPlace };

async function importScope(centerId: string | null, classId: string | null): Promise<Scope | { error: string; status: number }> {
  if (!(await getCurrentUser())) return { error: "signInRequired", status: 401 };
  const ctx = await teacherBranchContext(centerId);
  if (!ctx || !ctxCan(ctx, "student.manage.own")) return { error: "forbidden", status: 403 };
  const actor: TeacherActor = { centerId: ctx.center.id, teacherUserId: ctx.user.id };
  const right = await bringRight(prisma, actor);
  if (right.refusal) return { error: right.refusal, status: 403 };
  const target = classId ? await ownPlace(prisma, actor, { kind: "class", id: classId }) : null;
  if (!classId || !target) return { error: "notFound", status: 404 };
  return { actor, classGroupId: classId, target };
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const scope = await importScope(idOf(query.get("center")), idOf(query.get("class")));
  if ("error" in scope) return refuse(scope.error, scope.status);
  const [texts, lists] = await Promise.all([importTexts("students", localeOf(query.get("locale")), { own: true }), importLists(prisma, scope.actor.centerId)]);
  const file = await buildImportTemplate("students", texts, lists);
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="kayedu-private-students-template.xlsx"`,
      "cache-control": "no-store",
    },
  });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const allowed = allowedOrigins(request.headers, appOrigin() ?? undefined, request.nextUrl.protocol);
  if (!isSameOriginRequest({ origin, secFetchSite: request.headers.get("sec-fetch-site") }, allowed)) return refuse("forbidden", 403);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return refuse("tooLarge", 413);
  // Before the body: somebody with no session makes us read nothing.
  const user = await getCurrentUser();
  if (!user) return refuse("signInRequired", 401);

  let form: FormData;
  try {
    const body = await readBodyWithin(request, MAX_BODY_BYTES);
    if (!body) return refuse("tooLarge", 413);
    form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return refuse("unreadable", 400);
  }
  const scope = await importScope(idOf(form.get("centerId")), idOf(form.get("classId")));
  if ("error" in scope) return refuse(scope.error, scope.status);
  const { actor, classGroupId, target } = scope;

  const locale = localeOf(form.get("locale"));
  const mode = form.get("mode") === "import" ? "import" : "preview";
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return refuse("fileMissing", 400);
  if (file.size > IMPORT_LIMITS.maxBytes) return refuse("tooLarge", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fingerprint = importFingerprint(bytes);
  if (mode === "import" && form.get("fingerprint") !== fingerprint) return refuse("fileChanged", 409);

  const limit = mode === "import" ? ("privateStudentsBringPerUser" as const) : ("privateStudentsFilePerUser" as const);
  if (!(await checkRateLimits([{ name: limit, key: user.id }]))) return refuse("rateLimited", 429);

  const [texts, lists] = await Promise.all([importTexts("students", locale, { own: true }), importLists(prisma, actor.centerId)]);
  const parsed = await parseImportFile("students", bytes, texts.headers);
  if (!parsed.ok) return refuse(parsed.error, 400, { column: parsed.column ?? null });
  if (parsed.rows.length > BRING_MAX) return refuse("tooManyRows", 400);

  const checked = checkImportRows({ kind: "students", locale, rows: parsed.rows, texts, lists });
  const errors = [...checked.errors];
  const ready: { row: number; name: string; student: StudentToBring }[] = [];
  for (const { row, name, data } of checked.rows) {
    // The students' schema: `checkImportRows` was asked for students.
    if (!("gradeId" in data)) continue;
    if (!data.phone) {
      errors.push({ row, name, column: "phone", message: "phoneRequired" });
      continue;
    }
    const { firstName, lastName, firstNameAr, lastNameAr, phone, altPhone, email, parentPhone, parentAltPhone } = data;
    const { parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr } = data;
    ready.push({
      row,
      name,
      student: {
        contact: { firstName, lastName, firstNameAr, lastNameAr, phone, altPhone, email, parentFirstName, parentLastName, parentFirstNameAr, parentLastNameAr, parentPhone, parentAltPhone },
        gradeId: data.gradeId,
        educationSystemId: data.educationSystemId,
      },
    });
  }
  const students = ready.map((entry) => entry.student);
  errors.sort((a, b) => a.row - b.row);

  if (mode === "preview") {
    return NextResponse.json({
      status: "preview",
      fingerprint,
      total: parsed.rows.length,
      valid: ready.map(({ row, name }) => ({ row, name, link: false })),
      errors,
      duplicates: checked.duplicates,
      // Asked once, for all of them: "Add" after this line is the answer.
      otherStudy: countOtherStudy(students, target),
    });
  }

  const outcome = await bringManyStudents(prisma, actor, { place: { kind: "class", id: classGroupId }, students, via: "excel", locale });
  const refused = new Map(outcome.failed.map((entry) => [entry.index, entry.error]));
  revalidatePath(`/${locale}${ROUTES.teacherClass(classGroupId)}`);
  return NextResponse.json({
    status: "done",
    created: ready.flatMap(({ row, name }, index) => (refused.has(index) ? [] : [{ row, name, linked: false }])),
    failed: ready.flatMap(({ row, name }, index) => (refused.has(index) ? [{ row, name, message: refused.get(index)! }] : [])),
    skipped: new Set([...errors, ...checked.duplicates].map((issue) => issue.row)).size,
  });
}
