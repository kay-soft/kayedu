import { Inbox } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { CatalogRequestAnswer } from "@/app/[locale]/(admin)/admin/catalog/catalog-request-answer";
import { Pagination } from "@/components/center/pagination";
import { CatalogRequestStatusBadge, CatalogRequestThread } from "@/components/shared/catalog-request-thread";
import { EmptyState } from "@/components/shared/empty-state";
import { QueueTabs } from "@/components/shared/queue-tabs";
import { ResultsRegion } from "@/components/shared/results-region";
import { Card, CardContent } from "@/components/ui/card";
import { branchName, orgName } from "@/lib/branch-name";
import { ADMIN_CATALOG_REQUESTS_PAGE_SIZE, listAdminCatalogRequests, type AdminCatalogRequest } from "@/lib/db/catalog-requests";
import { prisma } from "@/lib/db/client";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";

const STATES = ["waiting", "changes", "closed"] as const;
export type CatalogRequestState = (typeof STATES)[number];

export function requestStateOf(value: string | undefined): CatalogRequestState {
  return STATES.find((state) => state === value) ?? "waiting";
}

/**
 * `/admin/catalog?view=requests` (BUG4, note 18): what branches ask KayEdu to
 * add — the oldest waiting one first — with the whole exchange and the three
 * answers. Adding the entry itself stays by hand, on the other tab.
 */
export async function CatalogRequestsView({ actorUserId, state, page }: { actorUserId: string; state: CatalogRequestState; page: number }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("AdminCatalog.requests")]);
  const { rows, total, counts } = await listAdminCatalogRequests(prisma, { actorUserId, state, page });
  const answers = { waiting: ["ADDED", "CHANGES_ASKED", "REJECTED"], changes: ["ADDED", "REJECTED"], closed: [] } as const;

  const row = (request: AdminCatalogRequest) => (
    <li key={request.id}>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 break-words text-base font-semibold text-text-primary">
              <bdi>{request.nameEn}</bdi> · <bdi>{request.nameAr}</bdi>
            </h2>
            <CatalogRequestStatusBadge status={request.status} />
          </div>
          <p className="text-sm text-text-secondary">
            {t("from", { kind: t(`kinds.${request.kind}`), organization: orgName(request.center.organization, locale) })}{" "}
            <Link href={ROUTES.adminCenter(request.center.id)} className="focus-ring inline-flex min-h-11 items-center rounded font-medium text-brand hover:underline md:min-h-0">
              {branchName(request.center, locale)}
            </Link>
          </p>
          <p className="text-sm text-text-secondary">{t(request.inCatalog ? "isInCatalog" : "notYet")}</p>
          <CatalogRequestThread request={request} timeZone={DEFAULT_TIMEZONE} />
          {answers[state].length > 0 ? (
            <CatalogRequestAnswer requestId={request.id} answers={answers[state]} inCatalog={request.inCatalog} />
          ) : null}
        </CardContent>
      </Card>
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      <QueueTabs
        param="state"
        allKey="waiting"
        active={state}
        basePath={ROUTES.adminCatalog}
        keep={{ view: "requests" }}
        label={t("states")}
        selectLabel={t("states")}
        tabs={STATES.map((key) => ({ key, label: t(`state.${key}`), count: counts[key] }))}
      />
      <ResultsRegion>
        {rows.length === 0 ? (
          <EmptyState icon={<Inbox />} title={t(`empty.${state}`)} description={t("emptyHint")} />
        ) : (
          <ul className="flex flex-col gap-3">{rows.map(row)}</ul>
        )}
        <Pagination
          page={page}
          pageSize={ADMIN_CATALOG_REQUESTS_PAGE_SIZE}
          total={total}
          buildHref={(next) => `${ROUTES.adminCatalogRequests}${state === "waiting" ? "" : `&state=${state}`}${next > 1 ? `&page=${next}` : ""}`}
        />
      </ResultsRegion>
    </div>
  );
}
