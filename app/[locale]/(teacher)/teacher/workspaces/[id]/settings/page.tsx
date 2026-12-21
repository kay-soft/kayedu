import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ArchiveWorkspaceButton,
  RenameWorkspaceForm,
  WorkspaceColorForm,
  UnarchiveWorkspaceButton,
} from "@/components/teacher/workspaces/workspace-controls";
import { PageSection } from "@/components/shared/page-section";
import { Card, CardContent } from "@/components/ui/card";
import { isPremium } from "@/lib/auth/premium";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { prisma } from "@/lib/db/client";
import { countActiveWorkspaces } from "@/lib/db/workspaces";
import { limitValue } from "@/lib/limits";
import { formatNumber } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Workspaces.settings");
  return { title: t("title") };
}

/**
 * A workspace's Settings (W8a, D-W38 items 5, 6 and 10): its name, and
 * Archive / Unarchive, each confirmed. Archive is offered whatever the
 * premium state — reducing what is active is never gated. Unarchive needs
 * premium and a free slot under the cap (Z11: the registry's `workspaceActive`); the server re-counts under the
 * teacher's lock.
 */
export default async function WorkspaceSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const [t, locale] = await Promise.all([getTranslations("Workspaces.settings"), getLocale()]);
  const archived = ctx.workspace.archivedAt !== null;
  const premium = isPremium(ctx.user);
  const [active, cap] = await Promise.all([archived ? countActiveWorkspaces(prisma, ctx.user.id) : 0, limitValue("workspaceActive")]);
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
                {!premium ? <p className="text-xs text-text-secondary">{t("unarchivePremium")}</p> : null}
                {premium && full ? (
                  <p className="text-xs text-text-secondary">
                    {t("unarchiveFull", { active: formatNumber(active, locale), max: formatNumber(cap, locale) })}
                  </p>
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
