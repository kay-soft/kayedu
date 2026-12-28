import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ArchiveWorkspaceButton,
  RenameWorkspaceForm,
  WorkspaceColorForm,
  UnarchiveWorkspaceButton,
} from "@/components/teacher/workspaces/workspace-controls";
import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { PageSection } from "@/components/shared/page-section";
import { Card, CardContent } from "@/components/ui/card";
import { isPremium, isYearlyPremium } from "@/lib/auth/premium";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { prisma } from "@/lib/db/client";
import { countActiveWorkspaces, workspaceCap } from "@/lib/db/workspaces";
import { formatNumber } from "@/lib/format";
import { DEFAULT_PREMIUM_PLAN, YEARLY_PREMIUM_PLAN } from "@/lib/plans";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Workspaces.settings");
  return { title: t("title") };
}

/**
 * A workspace's Settings (W8a, D-W38 items 5, 6 and 10): its name, and
 * Archive / Unarchive, each confirmed. Archive is offered whatever the
 * premium state — reducing what is active is never gated. Unarchive needs
 * premium and a free slot under the cap (`workspaceCap`); the server re-counts under the
 * teacher's lock.
 */
export default async function WorkspaceSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const [t, locale] = await Promise.all([getTranslations("Workspaces.settings"), getLocale()]);
  const archived = ctx.workspace.archivedAt !== null;
  const premium = isPremium(ctx.user);
  const yearly = isYearlyPremium(ctx.user);
  const [active, cap, yearlyCap] = await Promise.all([
    archived ? countActiveWorkspaces(prisma, ctx.user.id) : 0,
    workspaceCap(yearly),
    workspaceCap(true),
  ]);
  const full = active >= cap;

  return (
    // Y23 (D-Y23): a settings-style page — `dense` controls from md, and the two
    // cards side by side from xl (docs/04 §15).
    <div className="dense grid items-start gap-6 xl:grid-cols-2">
      <PageSection title={t("nameTitle")} description={t("nameDescription")}>
        <Card>
          <CardContent>
            <RenameWorkspaceForm workspaceId={ctx.center.id} name={ctx.center.name /* raw: the stored value is what is edited */} disabled={!workspaceOffersWrites(ctx)} />
          </CardContent>
        </Card>
      </PageSection>

      {/* AA10 (T32, D-AA10-1): the colour that tells this workspace's sessions apart. */}
      <PageSection title={t("colorTitle")} description={t("colorDescription")}>
        <Card>
          <CardContent>
            <WorkspaceColorForm workspaceId={ctx.center.id} color={ctx.center.color} disabled={!workspaceOffersWrites(ctx)} />
          </CardContent>
        </Card>
      </PageSection>

      <PageSection title={archived ? t("unarchiveSection") : t("archiveSection")}>
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p className="text-sm text-text-secondary">{archived ? t("unarchiveHelp") : t("archiveHelp")}</p>
            {archived ? (
              <>
                <UnarchiveWorkspaceButton workspaceId={ctx.center.id} disabled={!premium || full} />
                {!premium ? (
                  <>
                    <p className="text-xs text-text-secondary">{t("unarchivePremium")}</p>
                    <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} />
                  </>
                ) : null}
                {premium && full ? (
                  <>
                    <p className="text-xs text-text-secondary">
                      {t("unarchiveFull", { active: formatNumber(active, locale), max: formatNumber(cap, locale) })}
                      {!yearly && yearlyCap > cap ? <> {t("unarchiveYearly", { max: formatNumber(yearlyCap, locale) })}</> : null}
                    </p>
                    {!yearly && yearlyCap > cap ? <ContactKayEduLink plan={YEARLY_PREMIUM_PLAN} /> : null}
                  </>
                ) : null}
              </>
            ) : (
              <ArchiveWorkspaceButton workspaceId={ctx.center.id} />
            )}
          </CardContent>
        </Card>
      </PageSection>
    </div>
  );
}
