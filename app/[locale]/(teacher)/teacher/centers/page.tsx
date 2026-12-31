import { BriefcaseBusiness, Building2, ClipboardList, ShieldUser } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { TeachAtCenterCard } from "@/app/[locale]/(teacher)/teacher/centers/teach-at-center-card";
import { withdrawRequestAction } from "@/app/[locale]/(teacher)/teacher/classes/schedule-request-actions";
import { BringStudentsCard } from "@/components/teacher/bring-students-card";
import { OfferAnswer } from "@/components/teacher/offer-answer";
import { WithdrawRequestButton } from "@/components/teacher/withdraw-request-button";
import { PhoneQuestionsNotice } from "@/components/phone-records/phone-questions-notice";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LinkButton } from "@/components/shared/link-button";
import { isPremium } from "@/lib/auth/premium";
import { requireTeacherUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { catalogLabel } from "@/lib/catalog";
import { catalogGradesByIds, catalogSubjectsByIds, catalogSystemsByIds } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { ownContactPlaces } from "@/lib/db/private-contacts";
import { bringStandings } from "@/lib/db/private-right";
import { expireOwnOffers } from "@/lib/db/request-offers";
import { listRequestBranches } from "@/lib/db/teacher-requests";
import { formatDate, formatDay, formatTimeRange } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { offerViews } from "@/lib/request-offer-view";
import { REQUEST_STATUS_BADGE, requestStatusKey } from "@/lib/request-offers";
import { centerLogoSrc } from "@/lib/storage-paths";
import { readClassRequest, readSessionRequest } from "@/lib/teacher-requests";
import { branchRequestExtras, globalRequestCatalog, requestContactFor } from "@/lib/teacher-request-options";
import { EmptyState } from "@/components/shared/empty-state";

/**
 * The centre directory (M15, spec §4.2 item 7 / §5.1 "Teacher onboarding";
 * Y9, D-Y09): **every** teacher — with branches or with none — sees every
 * active branch (`ACCESSIBLE_CENTER`, so never a PERSONAL workspace), the
 * branches they already teach at marked, and asks any branch open to requests
 * for a class or a one-time session (`requestToTeachAction` through the shared
 * forms). Under it, their own requests to branches they don't teach at, with
 * each one's status — and, for one the branch changed (AA14, U4), the answer:
 * a teacher with no branch yet has no other page for it. Goes through the
 * existing `ChangeRequest`/`/approvals`
 * machinery — never a parallel workflow. ADD6: **Bring my own students**, for
 * the branches they teach at (`BringStudentsCard`).
 */
export default async function TeacherCentersPage() {
  const session = await requireTeacherUser();

  const t = await getTranslations("TeacherCenters");
  const tDays = await getTranslations("Classes");
  const tOwn = await getTranslations("OwnStudents");
  const tCommon = await getTranslations("Settings.common");
  const locale = await getLocale();
  const dayNames = tDays.raw("dayNames") as string[];

  const branches = await listRequestBranches(prisma, session.user.id);
  const requestable = branches.filter((branch) => branch.canRequest && !branch.member);
  const [catalog, contact, standings, own, extras] = await Promise.all([
    globalRequestCatalog(locale),
    requestContactFor(session.user.id, locale),
    // ADD6 (D-ADD6-2): where they stand with bringing their own students, at each branch they teach at.
    session.hasCenter ? bringStandings(prisma, session.user.id) : [],
    ownContactPlaces(prisma, session.user.id),
    // One branch's own terms and rooms per branch, unioned (CLAUDE.md rule 1).
    Promise.all(requestable.map(async (branch) => [branch.id, await branchRequestExtras(branch.id)] as const)),
  ]);
  const extrasById = new Map(extras);

  // The teacher's own requests at branches they don't teach at — their own
  // rows (`requestedBy`), one read per such branch.
  await expireOwnOffers(prisma, session.user.id);
  const nameById = new Map(branches.map((branch) => [branch.id, branchName(branch, locale)]));
  const elsewhere = branches.filter((branch) => !branch.member);
  const ownRequests = (
    await Promise.all(
      elsewhere.map((branch) =>
        prisma.changeRequest.findMany({
          // ADD6: bringing private students is a member's request, on the card above.
          where: { centerId: branch.id, requestedBy: session.user.id, type: { not: "BRING_STUDENTS" } },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            centerId: true,
            type: true,
            status: true,
            payload: true,
            createdAt: true,
            counterPayload: true,
            confirmBy: true,
            declinedByTeacher: true,
          },
        }),
      ),
    )
  )
    .flat()
    // One waiting for the teacher first, then the newest.
    .sort(
      (a, b) =>
        Number(b.status === "AWAITING_TEACHER") - Number(a.status === "AWAITING_TEACHER") ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    )
    .slice(0, 20);
  const awaiting = ownRequests.filter((request) => request.status === "AWAITING_TEACHER");
  const offers = new Map(
    (
      await Promise.all(
        [...new Set(awaiting.map((request) => request.centerId))].map((centerId) =>
          offerViews(centerId, awaiting.filter((request) => request.centerId === centerId)),
        ),
      )
    ).flatMap((entries) => [...entries]),
  );
  const subjectIds = new Set<string>();
  const gradeIds = new Set<string>();
  const systemIds = new Set<string>();
  for (const request of ownRequests) {
    const details = request.type === "NEW_CLASS" ? readClassRequest(request.payload) : readSessionRequest(request.payload);
    if (details.subjectId) subjectIds.add(details.subjectId);
    if (details.gradeId) gradeIds.add(details.gradeId);
    if (details.educationSystemId) systemIds.add(details.educationSystemId);
  }
  const [subjects, grades, systems] = await Promise.all([
    subjectIds.size > 0 ? catalogSubjectsByIds(prisma, [...subjectIds]) : [],
    gradeIds.size > 0 ? catalogGradesByIds(prisma, [...gradeIds]) : [],
    systemIds.size > 0 ? catalogSystemsByIds(prisma, [...systemIds]) : [],
  ]);
  const subjectName = new Map(subjects.map((row) => [row.id, catalogLabel(locale, row)]));
  const gradeName = new Map(grades.map((row) => [row.id, catalogLabel(locale, row)]));
  const systemName = new Map(systems.map((row) => [row.id, catalogLabel(locale, row)]));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={session.hasCenter ? t("subtitleMember") : t("subtitle")} />
      {/* GO3 (D-GO3-2, -6): home for a teacher with no branch yet. */}
      <PhoneQuestionsNotice userId={session.user.id} next="/" />

      {/* W8a (D-W38): a premium account with no branch can run its own
          workspace instead — the only way in from here, since this shell's
          nav stays the directory alone (M15). */}
      {!session.hasCenter && isPremium(session.user) ? (
        <Card>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-text-secondary">{t("workspacesHint")}</p>
            <LinkButton href={ROUTES.teacherWorkspaces} className="w-full sm:w-fit">
              <BriefcaseBusiness className="size-4" aria-hidden />
              {t("workspacesLink")}
            </LinkButton>
          </CardContent>
        </Card>
      ) : null}

      {branches.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState icon={<Building2 />} title={t("empty")} description={t("emptyHint")} />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {branches.map((branch) => (
            <TeachAtCenterCard
              key={branch.id}
              branch={{
                id: branch.id,
                name: branchName(branch, locale),
                themeColor: branch.themeColor,
                logoUrl: centerLogoSrc(branch),
                member: branch.member,
                trusted: branch.canRequest,
                canRequest: branch.canRequest,
                terms: extrasById.get(branch.id)?.terms ?? [],
                // Only a branch that takes requests opens a form, and it has its extras.
                todayIso: extrasById.get(branch.id)?.todayIso ?? "",
              }}
              catalog={catalog}
              defaultSubjectId={session.user.defaultSubjectId}
              contact={contact}
            />
          ))}
        </div>
      )}

      {/* ADD7: the contacts stay theirs after they leave, and this may be the only page they have. */}
      {own.centerIds.length > 0 || own.gone ? (
        <Card>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-text-secondary">{tOwn("hint")}</p>
            <LinkButton href={ROUTES.teacherPrivateStudents()} className="w-full sm:w-fit">
              <ShieldUser className="size-4" aria-hidden />
              {tOwn("open")}
            </LinkButton>
          </CardContent>
        </Card>
      ) : null}

      <BringStudentsCard standings={standings} branchNames={nameById} premium={isPremium(session.user)} />

      {ownRequests.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle as="h2">{t("ownRequests.title")}</CardTitle>
            <CardDescription>{t("ownRequests.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {ownRequests.map((request) => {
                const isClass = request.type === "NEW_CLASS";
                const klass = isClass ? readClassRequest(request.payload) : null;
                const one = isClass ? null : readSessionRequest(request.payload);
                const details = klass ?? one!;
                const headline =
                  [
                    one?.title,
                    details.subjectId ? subjectName.get(details.subjectId) : null,
                    details.gradeId ? gradeName.get(details.gradeId) : null,
                    details.educationSystemId ? systemName.get(details.educationSystemId) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || tCommon("none");
                const status = requestStatusKey(request);
                const offer = offers.get(request.id);
                return (
                  <li
                    key={request.id}
                    className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
                        <span>{headline}</span>
                        <Badge variant="neutral">{t(`ownRequests.type.${request.type}`)}</Badge>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                        <span className="font-medium text-text-secondary">{nameById.get(request.centerId)}</span>
                        {klass
                          ? klass.slots.map((slot) => (
                              <span key={`${slot.dayOfWeek}-${slot.startTime}`}>
                                {dayNames[slot.dayOfWeek]} <span dir="ltr">{formatTimeRange(slot.startTime, slot.endTime, locale)}</span>
                              </span>
                            ))
                          : one?.date
                            ? (
                                <span>
                                  {formatDay(new Date(`${one.date}T00:00:00.000Z`), locale)}{" "}
                                  <span dir="ltr">{formatTimeRange(one.startTime, one.endTime, locale)}</span>
                                </span>
                              )
                            : null}
                        <span>{formatDate(request.createdAt, locale)}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                      <Badge variant={REQUEST_STATUS_BADGE[status]}>{t(`ownRequests.status.${status}`)}</Badge>
                      {offer ? <OfferAnswer centerId={request.centerId} view={offer} headline={headline} /> : null}
                      {/* Y10 (D-Y10): withdraw a request that is not decided yet. */}
                      {status === "PENDING" || status === "AWAITING_TEACHER" ? (
                        <WithdrawRequestButton id={request.id} centerId={request.centerId} action={withdrawRequestAction} />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      ) : (
        <p className="flex items-center gap-2 text-xs text-text-muted">
          <ClipboardList className="size-4" aria-hidden />
          {t("ownRequests.none")}
        </p>
      )}
    </div>
  );
}
