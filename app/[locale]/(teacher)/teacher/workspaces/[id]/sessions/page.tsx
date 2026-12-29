import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { workspaceCatalogPicker, workspaceClassLabel } from "@/components/teacher/workspaces/labels";
import { NewWorkspaceSessionButton } from "@/components/teacher/workspaces/workspace-session-controls";
import { WorkspaceSessions } from "@/components/teacher/workspaces/workspace-session-list";
import { PageSection } from "@/components/shared/page-section";
import { getWorkspaceContext, workspaceOffersWrites } from "@/lib/auth/workspace-context";
import { listCatalogEducationSystems, listCatalogGrades, listCatalogSubjects } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { ownClassFilterOptions, teacherPortalHistoryFloor } from "@/lib/db/teacher-portal";
import { workspaceSessionList } from "@/lib/db/workspace-session-list";
import { DEFAULT_CENTER_VISIBILITY_DAYS } from "@/lib/db/visibility";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, dateKey, earliestBackdate, todayInTimezone } from "@/lib/scheduling";
import { SESSIONS_AROUND } from "@/lib/validation/session-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Workspaces.sessions");
  return { title: t("title") };
}

/**
 * A workspace's Sessions (W8a, D-W38 items 7 and 10) — the generated weekly
 * sessions, extra ones and one-time ones — with Reschedule, Cancel and Delete
 * where the engine allows them. BUG8 (note 36, D-BUG8-7): the last 3 and the
 * next 6, or the ones between two days, of every class or one; never older
 * than the teacher's own history window.
 */
export default async function WorkspaceSessionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const ctx = await getWorkspaceContext(id);
  if (!ctx) notFound();
  const [t, tCommon, locale] = await Promise.all([
    getTranslations("Workspaces.sessions"),
    getTranslations("Settings.common"),
    getLocale(),
  ]);
  const timeZone = centreTimeZone(ctx.settings);
  const today = todayInTimezone(timeZone);
  const writable = workspaceOffersWrites(ctx);
  const floor = teacherPortalHistoryFloor(ctx);
  const classes = await ownClassFilterOptions(prisma, ctx.center.id, ctx.user.id);
  const classId = classes.find((row) => row.id === query.class)?.id ?? null;
  const [list, systems, grades, subjects] = await Promise.all([
    workspaceSessionList(prisma, ctx.center.id, { query, size: SESSIONS_AROUND, floor, timeZone, classId }),
    // AA4: a one-time session names its own system (and may name a grade and a subject).
    writable ? listCatalogEducationSystems(prisma) : Promise.resolve([]),
    writable ? listCatalogGrades(prisma) : Promise.resolve([]),
    writable ? listCatalogSubjects(prisma) : Promise.resolve([]),
  ]);
  const label = (row: (typeof classes)[number]) => workspaceClassLabel(locale, row, t("untitledClass"));

  return (
    <PageSection
      title={t("title")}
      description={t("description")}
      action={
        writable ? (
          <NewWorkspaceSessionButton
            workspaceId={ctx.center.id}
            classes={classes.filter((row) => row.active).map((row) => ({ id: row.id, label: label(row) }))}
            catalog={workspaceCatalogPicker(locale, { systems, grades, subjects }, (name) => name)}
            noneLabel={tCommon("none")}
            defaultSubjectId={ctx.user.defaultSubjectId}
            todayIso={dateKey(today)}
            earliestIso={dateKey(earliestBackdate(today, ctx.settings?.centerDataVisibilityDays ?? DEFAULT_CENTER_VISIBILITY_DAYS))}
          />
        ) : undefined
      }
    >
      <WorkspaceSessions
        workspaceId={ctx.center.id}
        list={list}
        basePath={ROUTES.teacherWorkspaceSessions(ctx.center.id)}
        classFilter={{
          classId,
          options: classes.map((row) => ({ id: row.id, label: row.active ? label(row) : `${label(row)} · ${tCommon("inactive")}` })),
        }}
        floor={floor}
        todayIso={dateKey(today)}
        writable={writable}
      />
    </PageSection>
  );
}
