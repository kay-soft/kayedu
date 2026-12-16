/**
 * The global academic catalog for the demo (P1) — platform-owned, bilingual,
 * active. Written through `lib/db/catalog-admin.ts`'s `createCatalogEntry`, the
 * only code that may write a global row (it re-checks `isPlatformAdmin` and
 * audits each write), as the seeded platform admin.
 *
 * AA4 (D-AA4-1): **one list of twelve grades**, shared by every education
 * system — the AA4 migration creates them, so this normally finds them; a
 * missing one is added and the order put right. A subject exists once and is
 * offered with every grade and system (D-AA4-5), so there is no matrix of
 * links: which system a class or a student is in is said on the class or the
 * student.
 */
import type { CatalogGrade, CatalogSubject, PrismaClient } from "@prisma/client";
import { compareGradeOrder, SHARED_GRADE_COUNT } from "../../lib/catalog.ts";
import { createCatalogEntry, reorderCatalogGrades } from "../../lib/db/catalog-admin.ts";

export type SystemKey = "EG" | "US" | "IG";

type Named = { en: string; ar: string };

export const SYSTEMS: Record<SystemKey, Named & { defaultFixedCenterShare: number }> = {
  // Piastres: 30 / 40 / 50 EGP the centre takes per session by default.
  EG: { en: "Egyptian National", ar: "المنهج المصري", defaultFixedCenterShare: 3_000 },
  US: { en: "American", ar: "المنهج الأمريكي", defaultFixedCenterShare: 4_000 },
  IG: { en: "IGCSE", ar: "الشهادة الدولية (IGCSE)", defaultFixedCenterShare: 5_000 },
};

const ORDINAL_AR = [
  "الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس",
  "السابع", "الثامن", "التاسع", "العاشر", "الحادي عشر", "الثاني عشر",
];

/** "Grade 1" … "Grade 12", in order — the names the AA4 migration writes. */
export const SHARED_GRADES: Named[] = ORDINAL_AR.slice(0, SHARED_GRADE_COUNT).map((ordinal, index) => ({
  en: `Grade ${index + 1}`,
  ar: `الصف ${ordinal}`,
}));

const SUBJECTS: Record<string, string> = {
  Arabic: "اللغة العربية",
  English: "اللغة الإنجليزية",
  Mathematics: "الرياضيات",
  Physics: "الفيزياء",
  Chemistry: "الكيمياء",
  Biology: "الأحياء",
  French: "اللغة الفرنسية",
  German: "اللغة الألمانية",
  History: "التاريخ",
  Geography: "الجغرافيا",
  "Computer Science": "علوم الحاسب",
};

/** The seeded subjects' English names, for `seed:verify` (one row each). */
export function seedSubjectNames(): string[] {
  return Object.keys(SUBJECTS);
}

/** The number in "Grade 10" — the seed gives older students their own phone. */
export function gradeNumber(gradeEn: string): number {
  return Number(/\d+/.exec(gradeEn)?.[0] ?? 0);
}

/** What a class, a student or a request is in: the three ids, looked up by name. */
export type CatalogPlace = { subjectId: string; gradeId: string; educationSystemId: string };

export type Catalog = {
  systemIds: Record<SystemKey, string>;
  /** The twelve, in order. */
  grades: CatalogGrade[];
  subjects: CatalogSubject[];
  grade: (gradeEn: string) => CatalogGrade;
  subject: (subjectEn: string) => CatalogSubject;
  place: (system: SystemKey, gradeEn: string, subjectEn: string) => CatalogPlace;
};

export async function ensureCatalog(
  prisma: PrismaClient,
  adminUserId: string,
  log: (line: string) => void,
): Promise<Catalog> {
  let created = 0;
  const ensure = async (kind: "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT", name: Named, existingId: string | undefined, share?: number) => {
    if (existingId) return existingId;
    const result = await createCatalogEntry(prisma, adminUserId, kind, {
      nameEn: name.en,
      nameAr: name.ar,
      ...(share === undefined ? {} : { defaultFixedCenterShare: share }),
    });
    if (!result.ok) throw new Error(`Catalog ${kind} ${name.en}: ${result.error}`);
    created += 1;
    return result.id;
  };

  const systemIds = {} as Record<SystemKey, string>;
  for (const key of Object.keys(SYSTEMS) as SystemKey[]) {
    const def = SYSTEMS[key];
    const existing = await prisma.catalogEducationSystem.findFirst({ where: { nameEn: def.en }, select: { id: true } });
    systemIds[key] = await ensure("EDUCATION_SYSTEM", def, existing?.id, def.defaultFixedCenterShare);
  }

  const seededIds: string[] = [];
  for (const grade of SHARED_GRADES) {
    const existing = await prisma.catalogGrade.findFirst({ where: { nameEn: grade.en }, select: { id: true } });
    seededIds.push(await ensure("GRADE", grade, existing?.id));
  }
  // The real order. A grade someone added by hand keeps its relative place
  // after the twelve (the writer needs every grade named).
  const all = (await prisma.catalogGrade.findMany()).sort(compareGradeOrder);
  const others = all.filter((row) => !seededIds.includes(row.id)).map((row) => row.id);
  const ordered = await reorderCatalogGrades(prisma, adminUserId, [...seededIds, ...others]);
  if (!ordered.ok) throw new Error(`Catalog order: ${ordered.error}`);
  if (ordered.changed) log("  catalog: grades put in order");

  for (const [en, ar] of Object.entries(SUBJECTS)) {
    const existing = await prisma.catalogSubject.findFirst({ where: { nameEn: en }, select: { id: true } });
    await ensure("SUBJECT", { en, ar }, existing?.id);
  }

  const grades = (await prisma.catalogGrade.findMany({ where: { id: { in: seededIds } } })).sort(compareGradeOrder);
  const subjects = await prisma.catalogSubject.findMany({ where: { nameEn: { in: Object.keys(SUBJECTS) } } });
  const gradeByName = new Map(grades.map((row) => [row.nameEn, row]));
  const subjectByName = new Map(subjects.map((row) => [row.nameEn, row]));
  log(
    `  catalog: ${created} entr${created === 1 ? "y" : "ies"} created (${subjects.length} subjects, ${grades.length} shared grades, 3 systems)`,
  );

  const grade = (gradeEn: string) => {
    const row = gradeByName.get(gradeEn);
    if (!row) throw new Error(`Unknown grade ${gradeEn}`);
    return row;
  };
  const subject = (subjectEn: string) => {
    const row = subjectByName.get(subjectEn);
    if (!row) throw new Error(`Unknown subject ${subjectEn}`);
    return row;
  };
  return {
    systemIds,
    grades,
    subjects,
    grade,
    subject,
    place: (system, gradeEn, subjectEn) => ({
      subjectId: subject(subjectEn).id,
      gradeId: grade(gradeEn).id,
      educationSystemId: systemIds[system],
    }),
  };
}
