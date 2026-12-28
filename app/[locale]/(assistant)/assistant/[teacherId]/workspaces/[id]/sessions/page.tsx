import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { workspaceClassLabel } from "@/components/teacher/workspaces/labels";
import { WorkspaceSessions } from "@/components/teacher/workspaces/workspace-session-list";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { getAssistantScope, scopeCan, scopeWorkspace } from "@/lib/auth/assistant-context";
import { prisma } from "@/lib/db/client";
import { ownClassFilterOptions } from "@/lib/db/teacher-portal";
import { workspaceSessionList } from "@/lib/db/workspace-session-list";
import { ROUTES } from "@/lib/routes";
import { dateKey, todayInTimezone } from "@/lib/scheduling";
import { SESSIONS_AROUND } from "@/lib/validation/session-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Assistants.work.workspaces");
  return { title: t("sessionsTitle") };
}

/**
 * A workspace's sessions for the assistant (W8d, D-W41 item 10): from the
 * assistant's floor (the teacher's `teacherHistoryDays`, D-W19), each opening
 * its session page — read-only rows with no reschedule, cancel or delete (an
 * assistant never edits a session). Open to any of `classes.view`,
 * `checkin.workspace` and `payments.workspace` there (`scopeWorkspace`).
 * BUG8 (note 36): the same short list and filters as the teacher's own.
 */
export default async function AssistantWorkspaceSessionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ teacherId: string; id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ teacherId, id }, query] = await Promise.all([params, searchParams]);
  const scope = await getAssistantScope(teacherId);
  if (!scope) notFound();
  const workspace = scopeWorkspace(scope, id);
  if (!workspace) notFound();
  const [t, tCommon, locale, classes] = await Promise.all([
    getTranslations("Assistants.work.workspaces"),
    getTranslations("Settings.common"),
    getLocale(),
    ownClassFilterOptions(prisma, workspace.centerId, scope.acting.teacherUserId),
  ]);
  const classId = classes.find((row) => row.id === query.class)?.id ?? null;
  const list = await workspaceSessionList(prisma, workspace.centerId, {
    query,
    size: SESSIONS_AROUND,
    floor: workspace.floor,
    timeZone: workspace.zone,
    classId,
  });
  const label = (row: (typeof classes)[number]) => workspaceClassLabel(locale, row, t("untitledClass"));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={workspace.centerName}
        description={t("sessionsSubtitle")}
        back={{ href: ROUTES.assistantWorkspaces(teacherId), label: t("back") }}
        meta={<Badge variant="neutral">{t("private")}</Badge>}
        action={
          scopeCan(scope, "classes.view", workspace.centerId) ? (
            <LinkButton href={ROUTES.assistantWorkspace(teacherId, workspace.centerId)}>{t("classes")}</LinkButton>
          ) : undefined
        }
      />
      <WorkspaceSessions
        workspaceId={workspace.centerId}
        list={list}
        basePath={ROUTES.assistantWorkspaceSessions(teacherId, workspace.centerId)}
        classFilter={{
          classId,
          options: classes.map((row) => ({ id: row.id, label: row.active ? label(row) : `${label(row)} · ${tCommon("inactive")}` })),
        }}
        floor={workspace.floor}
        todayIso={dateKey(todayInTimezone(workspace.zone))}
        writable={false}
        sessionHref={(sessionId) => ROUTES.assistantWorkspaceSession(teacherId, workspace.centerId, sessionId)}
      />
    </div>
  );
}
