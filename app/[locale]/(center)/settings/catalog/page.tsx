import { getLocale, getTranslations } from "next-intl/server";

import type { CatalogPickEntry } from "@/components/settings/catalog-picker";
import { CatalogRequestsCard } from "@/components/settings/catalog-requests";
import { CatalogSection, type CatalogSelectionItem } from "@/components/settings/catalog-section";
import { SectionHeader } from "@/components/shared/section-header";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { catalogLabel, scopeLists, systemDefaults } from "@/lib/catalog";
import {
  listCatalogEducationSystems,
  listCatalogGrades,
  listCatalogSubjects,
} from "@/lib/db/catalog";
import { listCenterCatalogRequests } from "@/lib/db/catalog-requests";
import { prisma } from "@/lib/db/client";
import { scoped } from "@/lib/db/scoped";
import { limitValue } from "@/lib/limits";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";

/**
 * The academic catalog (M13, R8; docs/00-master-product-spec.md §4.1 item 10).
 * A centre picks from the platform-owned global catalog and edits only its own
 * display names (Arabic and English) for a pick, an education system's default
 * price and cut (AA4, T20), and where it teaches a subject (AA4, T11 — everywhere
 * unless limited to chosen grades and/or systems). It cannot add or
 * correct a global entry: it asks KayEdu for a missing one here (BUG4,
 * D-BUG4-3), and a platform admin adds it at `/admin/catalog`.
 */
export default async function CatalogPage() {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "center.settings.edit");

  const locale = await getLocale();
  const t = await getTranslations("Settings.catalog");
  const db = scoped(ctx);

  // The "add" lists read the global catalog's *active* entries only — a
  // deactivated one is never offered again. The centre's own picks come from
  // its selections, deactivated entries included, so history stays readable.
  const [
    centerSystems,
    centerGrades,
    centerSubjects,
    allSystems,
    allGrades,
    allSubjects,
    requests,
    requestLimit,
  ] = await Promise.all([
    db.educationSystems.list(),
    db.grades.list(),
    db.subjects.list(),
    listCatalogEducationSystems(prisma),
    listCatalogGrades(prisma),
    listCatalogSubjects(prisma),
    listCenterCatalogRequests(prisma, ctx.center.id),
    limitValue("openCatalogRequests"),
  ]);
  const mayAsk = requests.open.length < requestLimit;

  const selectedSystemIds = new Set(centerSystems.map((s) => s.id));
  const selectedGradeIds = new Set(centerGrades.map((g) => g.id));
  const selectedSubjectIds = new Set(centerSubjects.map((s) => s.id));

  const systemItems: CatalogSelectionItem[] = centerSystems.map((s) => ({
    ownCut:
      s.defaultShareType !== null && s.defaultShareValue !== null
        ? { type: s.defaultShareType, value: s.defaultShareValue }
        : null,
    catalogCut: systemDefaults({ ...s, defaultShareType: null, defaultShareValue: null }).cut,
    selectionId: s.selectionId,
    catalogId: s.id,
    name: s.name,
    canonicalName: catalogLabel(locale, s),
    nameAr: s.nameAr,
    nameEn: s.nameEn,
    displayNameAr: s.displayNameAr,
    displayNameEn: s.displayNameEn,
    active: s.active,
    catalogActive: s.catalogActive,
    basePrice: s.basePrice,
  }));
  const gradeItems: CatalogSelectionItem[] = centerGrades.map((g) => ({
    selectionId: g.selectionId,
    catalogId: g.id,
    name: g.name,
    canonicalName: catalogLabel(locale, g),
    nameAr: g.nameAr,
    nameEn: g.nameEn,
    displayNameAr: g.displayNameAr,
    displayNameEn: g.displayNameEn,
    active: g.active,
    catalogActive: g.catalogActive,
  }));
  // AA4 (D-AA4-6) — where each subject is taught, in this branch's own names.
  const separator = locale === "ar" ? "، " : ", ";
  const gradeNameById = new Map(centerGrades.map((g) => [g.id, g.name]));
  const systemNameById = new Map(centerSystems.map((s) => [s.id, s.name]));
  const named = (ids: string[], names: Map<string, string>) =>
    // In the branch's own list order, whatever order they were ticked in.
    [...names].flatMap(([id, name]) => (ids.includes(id) ? [name] : [])).join(separator);
  const subjectItems: CatalogSelectionItem[] = centerSubjects.map((s) => {
    const scope = scopeLists(s.scopes);
    const parts = [named(scope.gradeIds, gradeNameById), named(scope.educationSystemIds, systemNameById)].filter(Boolean);
    return {
      selectionId: s.selectionId,
      catalogId: s.id,
      name: s.name,
      canonicalName: catalogLabel(locale, s),
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      displayNameAr: s.displayNameAr,
      displayNameEn: s.displayNameEn,
      active: s.active,
      catalogActive: s.catalogActive,
      scope,
      scopeSummary: parts.length > 0 ? t("scope.only", { where: parts.join(" · ") }) : t("scope.everywhere"),
    };
  });
  const scopeOptions = {
    grades: centerGrades.map((g) => ({ value: g.id, label: g.name })),
    systems: centerSystems.map((s) => ({ value: s.id, label: s.name })),
  };

  // BUG4 (note 17): the whole list, what the branch already has marked.
  const pickEntries = (all: { id: string; nameAr: string; nameEn: string }[], picked: Set<string>): CatalogPickEntry[] =>
    all.map((entry) => ({ value: entry.id, label: catalogLabel(locale, entry), added: picked.has(entry.id) }));

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title={t("title")} description={t("description")} />

      <CatalogSection
        kind="EDUCATION_SYSTEM"
        items={systemItems}
        pickEntries={pickEntries(allSystems, selectedSystemIds)}
        mayAsk={mayAsk}
        labels={{
          title: t("educationSystems.title"),
          description: t("educationSystems.description"),
          pickTitle: t("pick.title.EDUCATION_SYSTEM"),
          empty: t("educationSystems.empty"),
        }}
      />

      <CatalogSection
        kind="GRADE"
        items={gradeItems}
        pickEntries={pickEntries(allGrades, selectedGradeIds)}
        mayAsk={mayAsk}
        labels={{
          title: t("grades.title"),
          description: t("grades.description"),
          pickTitle: t("pick.title.GRADE"),
          empty: t("grades.empty"),
        }}
      />

      <CatalogSection
        kind="SUBJECT"
        items={subjectItems}
        pickEntries={pickEntries(allSubjects, selectedSubjectIds)}
        mayAsk={mayAsk}
        scopeOptions={scopeOptions}
        labels={{
          title: t("subjects.title"),
          description: t("subjects.description"),
          pickTitle: t("pick.title.SUBJECT"),
          empty: t("subjects.empty"),
        }}
      />

      <CatalogRequestsCard {...requests} limit={requestLimit} timeZone={ctx.settings?.timezone ?? DEFAULT_TIMEZONE} />
    </div>
  );
}
