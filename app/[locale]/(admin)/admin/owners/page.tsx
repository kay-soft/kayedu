import type { Metadata } from "next";
import { Crown } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { branchName, orgName } from "@/lib/branch-name";
import { platformOwnerList } from "@/lib/db/admin-users";
import { prisma } from "@/lib/db/client";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminOwners");
  return { title: t("title") };
}

/**
 * Owners (Y19, D-Y19): every active Owner with their organization ("Center"
 * in the UI) and all of its live branches. PERSONAL workspaces and deleted
 * branches stay out (`PLATFORM_CENTER`, rule 13). Platform admin only.
 */
export default async function AdminOwnersPage() {
  const admin = await requirePlatformAdmin();
  const locale = await getLocale();
  const t = await getTranslations("AdminOwners");
  const tLifecycle = await getTranslations("AdminCenters.lifecycle");
  const found = await platformOwnerList(prisma, { actorUserId: admin.id });
  const owners = found.ok ? found.owners : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle")} />
      {owners.length === 0 ? (
        <EmptyState icon={<Crown />} title={t("empty")} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-4 4xl:grid-cols-5">
          {owners.map((owner) => (
            <Card key={owner.userId}>
              <CardHeader>
                <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link href={ROUTES.adminUser(owner.userId)} className="min-w-0 break-words rounded-sm focus-ring hover:underline">
                    {displayName(owner, locale)}
                  </Link>
                  {owner.bannedAt ? <Badge variant="danger">{t("banned")}</Badge> : null}
                </CardTitle>
                {owner.email ? (
                  <p className="truncate text-sm text-text-secondary">
                    <Ltr>{owner.email}</Ltr>
                  </p>
                ) : null}
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {owner.organizations.map((organization) => (
                  <div key={organization.id} className="flex flex-col gap-2">
                    <Link
                      href={ROUTES.adminOrganization(organization.id)}
                      className="w-fit rounded-sm text-sm font-semibold text-brand focus-ring hover:underline"
                    >
                      {orgName(organization, locale)}
                    </Link>
                    <ul className="flex flex-col gap-1">
                      {organization.branches.map((branch) => (
                        <li key={branch.id} className="flex flex-wrap items-center justify-between gap-2">
                          <Link href={ROUTES.adminCenter(branch.id)} className="min-h-11 content-center rounded-sm text-sm text-text-primary focus-ring hover:underline md:min-h-0">
                            {branchName(branch, locale)}
                          </Link>
                          <Badge variant="neutral">{tLifecycle(branch.lifecycleState)}</Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
