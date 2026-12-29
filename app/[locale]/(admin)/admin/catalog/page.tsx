import { getTranslations } from "next-intl/server";

import { CatalogRequestsView, requestStateOf } from "@/app/[locale]/(admin)/admin/catalog/catalog-requests-view";
import { CatalogManager } from "@/app/[locale]/(admin)/admin/catalog/catalog-manager";
import { PageHeader } from "@/components/shared/page-header";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { ResultsRegion } from "@/components/shared/results-region";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { listCatalogAdminRows } from "@/lib/db/catalog-admin";
import { countWaitingCatalogRequests } from "@/lib/db/catalog-requests";
import { prisma } from "@/lib/db/client";
import { ROUTES } from "@/lib/routes";
import { parsePageParam } from "@/lib/validation/people";

/**
 * The platform admin's management screen for the global academic catalog (R8,
 * docs/00-master-product-spec.md §4.4): education systems, grades and subjects
 * — each with both names, its parent, an active badge and how many
 * branches/classes use it — plus add, edit, deactivate/reactivate and
 * delete. BUG4 (D-BUG4-3): **Requests** (`?view=requests`) is what branches ask
 * KayEdu to add, with how many wait; the admin still adds the entry by hand.
 * Platform-scoped by design — global rows have no `centerId`, exactly like
 * `/admin/centers` (docs/01 §4).
 */
export default async function AdminCatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requirePlatformAdmin();
  const raw = await searchParams;
  const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const view = single(raw.view) === "requests" ? "requests" : "catalog";

  const t = await getTranslations("AdminCatalog");

  const [systems, grades, subjects, waiting] = await Promise.all([
    listCatalogAdminRows(prisma, "EDUCATION_SYSTEM"),
    listCatalogAdminRows(prisma, "GRADE"),
    listCatalogAdminRows(prisma, "SUBJECT"),
    countWaitingCatalogRequests(prisma),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <QueueTabs
        param="view"
        allKey="catalog"
        active={view}
        basePath={ROUTES.adminCatalog}
        label={t("requests.views")}
        selectLabel={t("requests.views")}
        tabs={[
          { key: "catalog", label: t("requests.catalogTab"), count: systems.length + grades.length + subjects.length },
          { key: "requests", label: t("requests.tab"), count: waiting },
        ]}
      />
      {view === "requests" ? (
        <CatalogRequestsView actorUserId={admin.id} state={requestStateOf(single(raw.state))} page={parsePageParam(single(raw.page))} />
      ) : (
        <ResultsRegion>
          <CatalogManager systems={systems} grades={grades} subjects={subjects} />
        </ResultsRegion>
      )}
    </div>
  );
}
