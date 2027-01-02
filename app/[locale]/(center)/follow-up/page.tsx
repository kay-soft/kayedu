import type { Metadata } from "next";
import { PartyPopper, SearchX } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { FollowUpFilters } from "@/app/[locale]/(center)/follow-up/follow-up-filters";
import { TriedBefore } from "@/app/[locale]/(center)/follow-up/tried-before";
import { Pagination } from "@/components/center/pagination";
import { PrivateApartNote, PrivateContactNote, PrivateStudentBadge } from "@/components/center/private-student";
import { ContactButton, ContactedButton } from "@/components/student-contact/contact-button";
import { RowActions } from "@/components/shared/action-bar";
import { EmptyState } from "@/components/shared/empty-state";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { ResultsRegion } from "@/components/shared/results-region";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { FOLLOW_UP_PAGE_SIZE, followUpClasses, followUpRows, followUpStudents, triedContacts } from "@/lib/db/follow-up";
import { actorNames } from "@/lib/db/payments";
import { privateStudentsAmong } from "@/lib/db/private-label";
import { closeEndedSessions } from "@/lib/db/session-lifecycle";
import { centreReadFloor } from "@/lib/db/visibility";
import { awayIsKnown, FOLLOW_UP_REASONS, matchesFollowUp, type FollowUpReason, type FollowUpReasonKind, type LastSeen } from "@/lib/follow-up";
import { formatDay, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { FOLLOW_UP } from "@/lib/limits";
import { displayName, localDisplayName } from "@/lib/person-name";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone } from "@/lib/scheduling";
import { classDisplayName } from "@/lib/session-label";
import { parsePageParam } from "@/lib/validation/people";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("FollowUp");
  return { title: t("title") };
}

/** Absent is red (rule 8); homework is something still to do. Always beside the words. */
const TONE = { away: "danger", absent: "danger", homework: "warning" } as const satisfies Record<FollowUpReasonKind, string>;

/**
 * **Follow up (ADD3, D-ADD3-1)** — whom to call today: one row for each student
 * who keeps missing sessions, has not come for a while, or does not do the
 * notebook homework, the longest away first. Worked out as the page is read
 * (`lib/follow-up.ts` is the rule), one branch at a time, inside its data window.
 *
 * No phone is on this page or in what it sends: Contact asks for them.
 */
export default async function FollowUpPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; class?: string; teacher?: string; page?: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "student.followUp");

  const { reason: reasonParam, class: classParam, teacher: teacherParam, page: pageParam } = await searchParams;
  const centerId = ctx.center.id;
  const zone = centreTimeZone(ctx.settings);
  const now = new Date();
  const floor = centreReadFloor(ctx, now);
  // An absence exists once its session is closed, so yesterday's are closed first (as Sessions does).
  await closeEndedSessions(prisma, centerId, now);
  const [t, locale, everyone] = await Promise.all([
    getTranslations("FollowUp"),
    getLocale(),
    followUpRows(prisma, { centerId, floor, zone, now }),
  ]);

  const classes = await followUpClasses(prisma, centerId, everyone.flatMap((row) => row.classIds));
  const classNames = new Map(classes.map((row) => [row.id, classDisplayName(locale, row)]));
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, locale);
  const classOptions = classes.map((row) => ({ value: row.id, label: classNames.get(row.id)! })).sort(byLabel);
  const teacherOptions = [...new Map(classes.map((row) => [row.teacherId, { value: row.teacherId, label: displayName(row.teacher, locale) }])).values()].sort(byLabel);

  // A stale or made-up value filters nothing.
  const reason = FOLLOW_UP_REASONS.find((kind) => kind === reasonParam) ?? null;
  const classId = classOptions.some((row) => row.value === classParam) ? classParam! : "";
  const teacherId = teacherOptions.some((row) => row.value === teacherParam) ? teacherParam! : "";
  const wanted = classId || teacherId ? new Set(classes.filter((row) => (!classId || row.id === classId) && (!teacherId || row.teacherId === teacherId)).map((row) => row.id)) : null;
  const matching = everyone.filter((row) => matchesFollowUp(row, { reason, classIds: wanted }));
  // ADD6 (D-ADD6-4), ADD7 (D-ADD7-12): a teacher's private students are the teacher's to contact, so they come after the branch's own.
  const privateOf = await privateStudentsAmong(prisma, centerId, matching.map((row) => row.studentProfileId), locale);
  const apart = matching.filter((row) => privateOf.has(row.studentProfileId));
  const rows = [...matching.filter((row) => !privateOf.has(row.studentProfileId)), ...apart];

  const pages = Math.max(1, Math.ceil(rows.length / FOLLOW_UP_PAGE_SIZE));
  // Contacting the last student of a page leaves it: the one before it is shown.
  const page = Math.min(parsePageParam(pageParam), pages);
  const shown = rows.slice((page - 1) * FOLLOW_UP_PAGE_SIZE, page * FOLLOW_UP_PAGE_SIZE);
  const ids = shown.map((row) => row.studentProfileId);
  const [onPage, tried] = await Promise.all([followUpStudents(prisma, centerId, ids), triedContacts(prisma, centerId, ids)]);
  const students = new Map(onPage.map((row) => [row.id, row]));
  const by = await actorNames(prisma, centerId, [...new Set([...tried.values()].flatMap((row) => row.contacts.map((contact) => contact.contactedBy)))]);

  const canContact = ctxCan(ctx, "student.manage");
  const number = (value: number) => formatNumber(value, locale);
  const filtered = reason !== null || classId !== "" || teacherId !== "";
  const buildHref = (target: number) => {
    const params = new URLSearchParams();
    if (reason) params.set("reason", reason);
    if (classId) params.set("class", classId);
    if (teacherId) params.set("teacher", teacherId);
    if (target > 1) params.set("page", String(target));
    const query = params.toString();
    return query ? `${ROUTES.centerFollowUp}?${query}` : ROUTES.centerFollowUp;
  };
  const reasonText = (item: FollowUpReason) => t(`reasons.${item.kind}`, { count: item.count, countText: number(item.count) });
  const seenText = (seen: LastSeen) => t(`seen.${seen.kind}`, { date: formatDay(seen.date, locale) });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("subtitle", { count: everyone.length, countText: number(everyone.length) })} />

      {awayIsKnown(floor, zone, now) ? null : <FormMessage tone="info">{t("awayUnknown", { days: number(FOLLOW_UP.awayDays) })}</FormMessage>}

      <Card>
        <CardHeader>
          <CardTitle>{t("listTitle")}</CardTitle>
          <CardDescription>
            {t("listDescription", { absences: number(FOLLOW_UP.absencesInARow), days: number(FOLLOW_UP.awayDays), homework: number(FOLLOW_UP.notDoneInARow) })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {everyone.length > 0 ? (
            <FollowUpFilters reason={reason ?? ""} classId={classId} classes={classOptions} teacherId={teacherId} teachers={teacherOptions} resetHref={ROUTES.centerFollowUp} />
          ) : null}
          <ResultsRegion className="flex flex-col gap-4">
            {rows.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={<SearchX />}
                  tone="warning"
                  title={t("noMatches")}
                  description={t("noMatchesHint")}
                  action={
                    <LinkButton href={ROUTES.centerFollowUp} size="sm" soft>
                      {t("clearFilters")}
                    </LinkButton>
                  }
                />
              ) : (
                <EmptyState icon={<PartyPopper />} title={t("empty")} description={t("emptyHint")} />
              )
            ) : (
              <>
              {apart.length > 0 ? <PrivateApartNote of={apart.map((row) => privateOf.get(row.studentProfileId)?.teachers ?? [])} /> : null}
              <ul className="flex flex-col gap-3" data-follow-up>
                {shown.map((row) => {
                  const student = students.get(row.studentProfileId);
                  if (!student) return null;
                  const name = localDisplayName(student, student.user, locale);
                  const teachers = privateOf.get(row.studentProfileId)?.teachers;
                  return (
                    <li key={row.studentProfileId} className="flex flex-col gap-3 rounded-xl border border-border p-3 lg:flex-row lg:items-center lg:justify-between">
                      <div className="flex min-w-0 flex-col gap-2">
                        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
                          {canContact ? (
                            <Link href={ROUTES.centerStudent(row.studentProfileId)} className="rounded-sm font-semibold break-words text-brand focus-ring hover:underline">
                              {name}
                            </Link>
                          ) : (
                            <span className="font-semibold break-words text-text-primary">{name}</span>
                          )}
                          <Ltr className="text-xs text-text-secondary tabular-nums">{student.studentCode}</Ltr>
                          {teachers ? <PrivateStudentBadge teachers={teachers} /> : null}
                        </p>
                        <ul className="flex flex-col gap-1.5">
                          {row.reasons.map((item) => (
                            <li key={`${item.kind}-${item.classGroupId}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <Badge variant={TONE[item.kind]} className="h-auto max-w-full py-0.5 whitespace-normal">
                                {reasonText(item)}
                              </Badge>
                              <span className="min-w-0 text-xs break-words text-text-secondary">{classNames.get(item.classGroupId)}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-secondary">
                          <span>{seenText(row.seen)}</span>
                        </p>
                        <TriedBefore tried={tried.get(row.studentProfileId)} since={row.sinceContact} by={by} locale={locale} />
                      </div>
                      {teachers ? (
                        <PrivateContactNote teachers={teachers} className="text-sm text-text-secondary lg:max-w-xs lg:text-end" />
                      ) : (
                        <RowActions className="shrink-0">
                          {canContact ? <ContactButton studentProfileId={row.studentProfileId} name={name} /> : null}
                          <ContactedButton studentProfileId={row.studentProfileId} name={name} />
                        </RowActions>
                      )}
                    </li>
                  );
                })}
              </ul>
              </>
            )}
            <Pagination page={page} pageSize={FOLLOW_UP_PAGE_SIZE} total={rows.length} buildHref={buildHref} />
          </ResultsRegion>
        </CardContent>
      </Card>
    </div>
  );
}
