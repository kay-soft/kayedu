import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ShieldUser, UserPlus } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { createClassJoinLinkAction, revokeClassJoinLinkAction } from "@/app/[locale]/(teacher)/teacher/students/bring/actions";
import { PeopleImportButton } from "@/components/center/people-import-dialog";
import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { EmptyState } from "@/components/shared/empty-state";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { BringFromLists } from "@/components/teacher/bring-from-lists";
import { JoinLinkCard } from "@/components/teacher/workspaces/workspace-join-link-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { findInBranches, getTeacherScope } from "@/lib/auth/teacher-scope";
import { ctxCan } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { importLists } from "@/lib/db/people-import";
import { activeClassJoinLinks } from "@/lib/db/private-join-links";
import { bringRight } from "@/lib/db/private-right";
import { BRING_MAX, ownStudentLists } from "@/lib/db/private-students";
import { scoped } from "@/lib/db/scoped";
import { sessionTimeZone } from "@/lib/db/session-lifecycle";
import { deriveSessionDisplayStatus } from "@/lib/db/sessions";
import type { TeacherActor } from "@/lib/db/teacher-students";
import { formatDay } from "@/lib/format";
import { displayName } from "@/lib/person-name";
import { DEFAULT_PREMIUM_PLAN } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE, centreTimeZone, dateKey, todayInTimezone } from "@/lib/scheduling";
import { sessionDisplayName } from "@/lib/session-label";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("BringMany");
  return { title: t("title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null);

/**
 * **Add many private students** (ADD6, D-ADD6-6 … -8; docs/04 §31.2) into one
 * class or session of the teacher's at a branch: from their own lists, from
 * Excel, or by a registration link (the last two into a class only). One student
 * by hand is "Add a student" on the class or session itself.
 *
 * The class or session is found at each branch in view and must be theirs, with
 * `student.manage.own` there; anything else is a 404. Without the right the page
 * says why and shows no form — and every write asks for the right again.
 */
export default async function BringStudentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const classId = one(query.class);
  const sessionId = classId ? null : one(query.session);
  if (!classId && !sessionId) notFound();
  const scope = await getTeacherScope();
  const [t, locale] = await Promise.all([getTranslations("BringMany"), getLocale()]);
  const now = new Date();

  const hit = await findInBranches(scope.inView, async (ctx) => {
    if (!ctxCan(ctx, "student.manage.own")) return null;
    if (classId) {
      const row = await scoped(ctx).classGroups.findDetailById(classId);
      if (!row || row.teacherId !== ctx.user.id) return null;
      const zone = centreTimeZone(ctx.settings);
      return {
        place: { kind: "class" as const, id: row.id },
        name: sessionDisplayName(locale, { classGroup: row }),
        open: row.active && dateKey(row.endDate) >= dateKey(todayInTimezone(zone, now)),
        zone,
      };
    }
    const row = await scoped(ctx).sessions.findDetailById(sessionId!);
    if (!row || row.teacherId !== ctx.user.id) return null;
    const zone = sessionTimeZone(row, ctx.settings?.timezone ?? DEFAULT_TIMEZONE);
    const status = deriveSessionDisplayStatus(row, now, zone);
    return {
      place: { kind: "session" as const, id: row.id },
      name: `${sessionDisplayName(locale, row)} · ${formatDay(row.date, locale)}`,
      open: row.closedAt === null && (status === "SCHEDULED" || status === "LIVE"),
      zone,
    };
  });
  if (!hit) notFound();
  const { ctx, found } = hit;
  const { place, name, open, zone } = found;
  const actor: TeacherActor = { centerId: ctx.center.id, teacherUserId: ctx.user.id };
  const right = await bringRight(prisma, actor);
  const back = place.kind === "class" ? { href: ROUTES.teacherClass(place.id), label: t("backToClass") } : { href: ROUTES.teacherSession(place.id), label: t("backToSession") };
  const header = <PageHeader title={t("title")} description={t("subtitle", { place: name, branch: branchName(ctx.center, locale) })} back={back} />;

  if (right.refusal || !open) {
    const reason = right.refusal === "premiumRequired" ? "hold" : right.refusal ? "off" : place.kind === "class" ? "classClosed" : "sessionClosed";
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          icon={<ShieldUser />}
          title={t(`stopped.${reason}.title`)}
          description={t(`stopped.${reason}.description`)}
          action={
            reason === "hold" ? (
              <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} plans />
            ) : reason === "off" ? (
              <LinkButton href={`${ROUTES.teacherCenters}#bring-students`}>{t("stopped.off.action")}</LinkButton>
            ) : undefined
          }
        />
      </div>
    );
  }

  const offered = await importLists(prisma, actor.centerId);
  const [lists, links] = await Promise.all([
    ownStudentLists(prisma, actor, {
      offered: { grades: new Set(offered.grades.map((row) => row.id)), systems: new Set(offered.systems.map((row) => row.id)) },
    }),
    place.kind === "class" ? activeClassJoinLinks(prisma, actor, place.id, now) : [],
  ]);

  return (
    <div className="flex flex-col gap-6">
      {header}
      <p className="max-w-3xl text-sm text-text-secondary">{t("intro")}</p>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <Card>
          <CardHeader>
            <CardTitle as="h2">{t("lists.title")}</CardTitle>
            <CardDescription>{t("lists.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            {lists.length === 0 ? (
              <EmptyState compact icon={<UserPlus />} title={t("lists.empty")} description={t("lists.emptyHint")} />
            ) : (
              <BringFromLists
                centerId={actor.centerId}
                place={place}
                max={BRING_MAX}
                lists={lists.map((list) => ({
                  id: list.workspace?.id ?? "elsewhere",
                  name: list.workspace?.name ?? null,
                  color: list.workspace?.color ?? null,
                  students: list.students.map((student) => ({ key: student.key, name: displayName(student.contact, locale), phone: student.contact.phone })),
                }))}
              />
            )}
          </CardContent>
        </Card>
        {place.kind === "class" ? (
          <div className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle as="h2">{t("excel.title")}</CardTitle>
                <CardDescription>{t("excel.description")}</CardDescription>
              </CardHeader>
              <CardContent>
                <PeopleImportButton kind="private" place={{ centerId: actor.centerId, classId: place.id }} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle as="h2">{t("link.title")}</CardTitle>
              </CardHeader>
              <CardContent>
                <JoinLinkCard
                  kind="branchClass"
                  place={{ centerId: actor.centerId, classId: place.id }}
                  create={createClassJoinLinkAction}
                  revoke={revokeClassJoinLinkAction}
                  links={links.map((link) => ({ id: link.id, createdAt: link.createdAt.toISOString(), expiresAt: link.expiresAt.toISOString() }))}
                  canShare
                  timeZone={zone}
                />
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}
