import { notFound } from "next/navigation";
import { FileText, IdCard, Printer, ShieldOff, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { IdCardPanel } from "@/app/[locale]/(center)/students/[id]/id-card-panel";
import { AccountGradeMismatch } from "@/app/[locale]/(center)/students/[id]/account-grade-mismatch";
import { ContactHistoryCard } from "@/app/[locale]/(center)/students/[id]/contact-history-card";
import { GuardianConsentCard } from "@/app/[locale]/(center)/students/[id]/guardian-consent-card";
import { NewNumberCard } from "@/app/[locale]/(center)/students/[id]/new-number-card";
import { StudentProfileForm } from "@/app/[locale]/(center)/students/[id]/student-profile-form";
import {
  CancelParentCodeButton,
  GenerateParentCodeButton,
  RevokeParentLinkButton,
} from "@/app/[locale]/(center)/students/[id]/parent-access";
import { deleteStudentAction } from "@/app/[locale]/(center)/students/actions";
import { DeleteRecordCard } from "@/components/center/delete-record-card";
import { EnrolForm } from "@/components/center/enrol-form";
import { IdCardPreview } from "@/components/center/id-card-preview";
import { CenterNumberButton } from "@/components/center/center-number";
import { ContactButton } from "@/components/student-contact/contact-button";
import { ActionBar } from "@/components/shared/action-bar";
import { DetailCard, DetailLayout } from "@/components/shared/detail-layout";
import { LinkedAccountPanel } from "@/components/center/linked-account";
import { PrivateContactNote, SameNameBadge } from "@/components/center/private-student";
import { StudentFactsLine } from "@/components/center/student-facts-line";
import { EmptyState } from "@/components/shared/empty-state";
import { DetailRow } from "@/components/shared/field";
import type { ParentCodeCopy } from "@/components/family/parent-code-content";
import { Ltr } from "@/components/shared/ltr";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { PageHeader } from "@/components/shared/page-header";
import { PersonAvatar } from "@/components/shared/person-avatar";
import { Badge } from "@/components/ui/badge";
import { PickBranchScreen } from "@/components/shell/pick-branch-screen";
import { requireBranchScope } from "@/lib/auth/branch-scope";
import { ctxCan, getTenantContext, requirePermission } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { catalogLabel } from "@/lib/catalog";
import { catalogGradeById } from "@/lib/db/account-study";
import { linkedAccountOf } from "@/lib/db/account-link";
import { prisma } from "@/lib/db/client";
import { countOtherCenterRelations } from "@/lib/db/identity";
import { studentCardSvg } from "@/lib/db/id-cards";
import { FAMILY_LIMITS, familyAccessForStudent, type BranchFamilyAccess } from "@/lib/db/parents";
import { autoLinkBlockedByCap } from "@/lib/db/family-auto-link";
import { actorNames } from "@/lib/db/payments";
import { byUnnamedParent, privateStudentOf, sameNameAmong } from "@/lib/db/private-label";
import { guardianConsentNeeded, guardianConsentState } from "@/lib/guardian-consent";
import { formatPhone } from "@/lib/phone";
import { scoped } from "@/lib/db/scoped";
import { waitingNewNumber } from "@/lib/db/student-phone";
import { idCardGeneratedAt } from "@/lib/db/storage";
import { listContacts } from "@/lib/db/student-contact";
import { parentCodeSlipTexts } from "@/lib/family-slip";
import { formatDate, formatNumber } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { centreTimeZone, todayInTimezone } from "@/lib/scheduling";
import { storageConfigured } from "@/lib/storage";
import { displayName, localDisplayName, localPersonName, parentNameFields } from "@/lib/person-name";
import { classDisplayName } from "@/lib/session-label";

/**
 * One student at this center (spec §4.1 item 4): their record, their enrolment
 * view, their ID card, and who has blocked them.
 *
 * R10b layout (docs/04 §5 "Detail page"): a header with the student's first
 * letter, code, active state, and (AA9, T1) grade, education system, this
 * branch's phone and "KayEdu account: Linked / Not linked", and the print
 * actions as one action bar; a main column of the record, enrolments (with the
 * absence streak alerts) and "blocked by"; a side column of the ID card, parent
 * summary and parent links; and the danger zone set apart at the foot. AA9
 * (T7): students have no photo.
 *
 * The id in the URL is resolved through the scoped helper, so a student id
 * from another center resolves to "not found", never to a row (docs/02 §5).
 */
export default async function StudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await getTenantContext("center");
  if (requireBranchScope(ctx)) return <PickBranchScreen ctx={ctx} />;
  await requirePermission(ctx, "student.manage");

  const { id } = await params;
  const db = scoped(ctx);
  const student = await db.students.findDetailById(id);
  if (!student) notFound();

  const locale = await getLocale();
  const t = await getTranslations("Students");
  const tCommon = await getTranslations("Settings.common");
  const tEnrol = await getTranslations("Students.enrol");
  const tTeachers = await getTranslations("Teachers");
  const tFamily = await getTranslations("Family.branch");
  const tReport = await getTranslations("StudentReport");

  const hasStorage = storageConfigured();

  // Everything that needs only the student row goes out together — the card
  // and the lists — rather than one stage after another (docs/08 §4.6.2).
  const [grades, systems, enrollments, blocks, otherRelations, cardStamp, familyAccess, cardSvg, capBlocked, newNumber, slip, contacts, privateOf, sameName] =
    await Promise.all([
      db.grades.list(),
      db.educationSystems.list(),
      db.enrollments.listForStudent(student.id),
      db.studentBlocks.list({ blockedUserId: student.userId }),
      countOtherCenterRelations(student.userId, ctx.center.id),
      hasStorage ? idCardGeneratedAt(ctx.center.id, student.id) : null,
      familyAccessForStudent(prisma, ctx.center.id, student.id),
      studentCardSvg(ctx, student, {
        dir: locale === "ar" ? "rtl" : "ltr",
        codeLabel: t("card.codeLabel"),
      }),
      // AA9 (T8, D-AA9-6): a parent phone here belongs to an account the
      // student's full parent places keep from being linked — computed on read.
      autoLinkBlockedByCap(prisma, ctx.center.id, student.id),
      // GO3 (D-GO3-9): a number the student confirmed and sent to this branch.
      waitingNewNumber(prisma, { centerId: ctx.center.id, studentProfileId: student.id }),
      parentCodeSlipTexts(),
      // ADD3 (D-ADD3-4): when the branch called or wrote, for whoever may follow up.
      ctxCan(ctx, "student.followUp") ? listContacts(prisma, ctx.center.id, student.id) : null,
      // ADD6 (D-ADD6-4): a teacher's private student — whose; and another student here with this name and grade.
      student.privateAt ? privateStudentOf(prisma, ctx.center.id, student.id, locale) : null,
      sameNameAmong(prisma, ctx.center.id, [student.id]),
    ]);

  // A TEACHER block names the teacher by their User id; a CLASS block names
  // the class by its ClassGroup id — both resolved inside this center.
  const teacherRefIds = blocks
    .filter((block) => block.scope === "TEACHER")
    .map((block) => block.refId);
  const classRefIds = blocks
    .filter((block) => block.scope === "CLASS")
    .map((block) => block.refId);
  // Consecutive-absence per active enrollment (spec §7 acceptance criterion
  // 13, closing the gap flagged at M5 — the session receipt already showed
  // this; the student profile did not). `consecutiveAbsenceCount` is
  // class-scoped, so a student enrolled in two classes gets two independent
  // streaks, not one blended count. It reads the enrollments, not the blocks,
  // so it shares a stage with the block lookups.
  const activeEnrollments = enrollments.filter((e) => e.status === "ACTIVE");
  const [blockingTeachers, blockingClasses, absenceStreaks] = await Promise.all([
    teacherRefIds.length > 0
      ? db.teachers.list({ userId: { in: teacherRefIds } })
      : Promise.resolve([]),
    classRefIds.length > 0
      ? db.classGroups.list({ id: { in: classRefIds } })
      : Promise.resolve([]),
    Promise.all(
      activeEnrollments.map(async (enrollment) => ({
        classGroupId: enrollment.classGroupId,
        className: classDisplayName(locale, enrollment.classGroup, tCommon("none")),
        // SEC-62: the streak counts back no further than the visibility window.
        count: await db.attendees.absenceStreak(
          enrollment.classGroupId,
          student.id,
          // R7b: the centre's calendar day, so today's sessions count at 00:30 Cairo time.
          todayInTimezone(centreTimeZone(ctx.settings)),
        ),
      })),
    ),
  ]);
  const teacherByUserId = new Map(
    blockingTeachers.map((teacher) => [teacher.userId, teacher]),
  );
  const classById = new Map(
    blockingClasses.map((classGroup) => [classGroup.id, classGroup]),
  );

  const activeStreaks = absenceStreaks.filter((streak) => streak.count > 0);

  // `grades` comes from `scoped(ctx).grades.list()`, which already resolves
  // `.name` to this centre's own display-name override or the catalog
  // entry's bilingual name.
  // A grade the platform has deactivated is not offered — except the one this
  // student already has, which stays selectable so the record saves unchanged.
  const gradeOptions = grades
    .filter((grade) => grade.catalogActive || grade.id === student.gradeId)
    .map((grade) => ({
      value: grade.id,
      label:
        grade.active && grade.catalogActive ? grade.name : `${grade.name} · ${tCommon("inactive")}`,
    }));

  // AA4: the education system on file, under the same rule as the grade.
  const systemOptions = systems
    .filter((system) => system.catalogActive || system.id === student.educationSystemId)
    .map((system) => ({
      value: system.id,
      label: system.active && system.catalogActive ? system.name : `${system.name} · ${tCommon("inactive")}`,
    }));
  const systemLabel = systemOptions.find((option) => option.value === student.educationSystemId)?.label ?? null;

  // F4: the student's own account grade, when it names a different grade from
  // the one this branch has on file. This branch's rename when it offers that
  // grade; the catalog name when it does not (then it cannot be adopted here).
  const accountGradeId = student.user.gradeId;
  const accountDiffers = Boolean(accountGradeId && accountGradeId !== student.gradeId);
  const offeredAccountGrade = accountDiffers ? grades.find((grade) => grade.id === accountGradeId) : undefined;
  const accountGradeName = offeredAccountGrade?.name ?? null;
  const globalAccountGrade =
    accountDiffers && !offeredAccountGrade && accountGradeId ? await catalogGradeById(prisma, accountGradeId) : null;
  const accountGradeLabel = accountGradeName ?? (globalAccountGrade ? catalogLabel(locale, globalAccountGrade) : null);

  // GO1: who recorded or confirmed the guardian's consent — this branch's own
  // name for a staff member, the account's name for a parent. ADD3: and who made each contact.
  const people = await actorNames(prisma, ctx.center.id, [
    ...new Set([...(student.guardianConsentByUserId ? [student.guardianConsentByUserId] : []), ...(contacts ?? []).map((row) => row.contactedBy)]),
  ]);
  // ADD6 (D-ADD6-3), ADD7 (D-ADD7-16): a parent the branch does not know by name is not named here either.
  const consent = student.guardianConsentByUserId && student.guardianConsentAt ? { id: student.id, actorUserId: student.guardianConsentByUserId, studentProfileId: student.id, at: student.guardianConsentAt } : null;
  const consentUnnamed = consent !== null && (await byUnnamedParent(prisma, ctx.center.id, [consent])).size > 0;
  const consentBy = consent && !consentUnnamed ? people.get(consent.actorUserId) : undefined;

  const personName = localDisplayName(student, student.user, locale);
  const gradeLabel = gradeOptions.find((option) => option.value === student.gradeId)?.label ?? null;
  const parentName = displayName(parentNameFields(student), locale);
  const visibleEnrollments = enrollments.filter((e) => e.status !== "REMOVED");
  // U8 — classes the student left themselves (a staff removal is not listed).
  const leftEnrollments = enrollments
    .filter((e) => e.status === "REMOVED" && e.leftByStudentAt !== null)
    .sort((a, b) => b.leftByStudentAt!.getTime() - a.leftByStudentAt!.getTime());

  // Y8 — "Enrol in a class" from here (`class.manage`, the class page's own
  // gate): this branch's active classes the student is not in (or blocked from).
  const canEnrol = ctxCan(ctx, "class.manage") && student.active;
  const joinedClassIds = enrollments.filter((e) => e.status !== "REMOVED").map((e) => e.classGroupId);
  const enrolOptions = canEnrol
    ? (await db.classGroups.list({ active: true, id: { notIn: joinedClassIds } })).map((classGroup) => ({
        id: classGroup.id,
        label: classDisplayName(locale, classGroup, tCommon("none")),
      }))
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={personName}
        description={t("detailSubtitle")}
        back={{ href: ROUTES.centerStudents, label: t("backToList") }}
        leading={<PersonAvatar name={personName} />}
        meta={
          <>
            <Badge variant="brand">
              <span dir="ltr">{student.studentCode}</span>
            </Badge>
            <Badge variant={student.active ? "success" : "neutral"}>
              {student.active ? tCommon("active") : tCommon("inactive")}
            </Badge>
            {/* AA9 (T1): grade, system, this branch's phone, KayEdu account. */}
            <StudentFactsLine
              facts={{
                grade: gradeLabel,
                system: systemLabel,
                phone: student.phone ? formatPhone(student.phone) : null,
                linked: student.user.authId !== null,
                ...(privateOf ? { privateOf: privateOf.teachers } : {}),
              }}
            />
            {sameName.has(student.id) ? <SameNameBadge /> : null}
            {accountDiffers && accountGradeLabel ? (
              <AccountGradeMismatch
                studentProfileId={student.id}
                accountGrade={accountGradeLabel}
                canAdopt={Boolean(offeredAccountGrade && offeredAccountGrade.catalogActive)}
              />
            ) : null}
          </>
        }
        action={
          <ActionBar inHeader>
            {/* ADD6: the teacher contacts their private student, not the branch. ADD7: until the branch has a number of its own. */}
            {privateOf ? <CenterNumberButton student={{ studentProfileId: student.id, name: personName }} className="w-full sm:w-auto" /> : <ContactButton studentProfileId={student.id} name={personName} className="w-full sm:w-auto" />}
            {/* ADD4 (D-ADD4-1): not from KayEdu's support mode, which hands no paper to a parent. Opening it is written down, so it is not fetched ahead. */}
            {ctx.support ? null : (
              <LinkButton href={ROUTES.centerStudentReport(student.id)} prefetch={false} className="w-full sm:w-auto">
                <FileText className="size-4" aria-hidden />
                {tReport("open")}
              </LinkButton>
            )}
            <LinkButton href={ROUTES.centerStudentCard(student.id)} className="w-full sm:w-auto">
              <IdCard className="size-4" aria-hidden />
              {t("card.printCard")}
            </LinkButton>
            <LinkButton href={ROUTES.centerStudentPaper(student.id)} className="w-full sm:w-auto">
              <Printer className="size-4" aria-hidden />
              {t("card.printPaper")}
            </LinkButton>
          </ActionBar>
        }
      />

      {newNumber ? (
        <NewNumberCard studentProfileId={student.id} newNumberId={newNumber.id} phone={newNumber.phone} />
      ) : null}

      <DetailLayout
        main={
          <>
            <DetailCard title={t("profileTitle")} description={t("profileDescription")}>
              <StudentProfileForm
                studentProfileId={student.id}
                name={localPersonName(student, student.user)}
                privateOf={privateOf?.teachers}
                contact={{
                  email: student.email ?? "",
                  phone: student.phone ?? "",
                  altPhone: student.altPhone ?? "",
                }}
                student={{
                  gradeId: student.gradeId ?? "",
                  educationSystemId: student.educationSystemId ?? "",
                  studentCode: student.studentCode,
                  parentFirstName: student.parentFirstName ?? "",
                  parentLastName: student.parentLastName ?? "",
                  parentFirstNameAr: student.parentFirstNameAr ?? "",
                  parentLastNameAr: student.parentLastNameAr ?? "",
                  parentPhone: student.parentPhone ?? "",
                  parentAltPhone: student.parentAltPhone ?? "",
                }}
                grades={gradeOptions}
                systems={systemOptions}
                noneLabel={tCommon("none")}
              />
            </DetailCard>

            <DetailCard title={t("enrollments.title")} description={t("enrollments.description")}>
              {activeStreaks.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {activeStreaks.map((streak) => (
                    <li key={streak.classGroupId}>
                      <FormMessage tone="warning">
                        {t("enrollments.consecutiveAbsentAlert", {
                          className: streak.className,
                          count: streak.count,
                        })}
                      </FormMessage>
                    </li>
                  ))}
                </ul>
              ) : null}
              {visibleEnrollments.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Users />}
                  title={t("enrollments.empty")}
                  description={t("enrollments.emptyHint")}
                />
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {visibleEnrollments.map((enrollment) => (
                    <li
                      key={enrollment.id}
                      className="flex flex-col gap-1 rounded-xl border border-border p-3"
                    >
                      <Link
                        href={ROUTES.centerClass(enrollment.classGroupId)}
                        className="text-sm font-medium text-brand hover:underline"
                      >
                        {classDisplayName(locale, enrollment.classGroup, tCommon("none"))}
                      </Link>
                      <span className="text-xs text-text-muted">
                        {displayName(enrollment.classGroup.teacher, locale)}
                        {enrollment.status === "BLOCKED"
                          ? ` · ${t("enrollments.blocked")}`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {leftEnrollments.length > 0 ? (
                <ul className="flex flex-col gap-1 border-t border-border pt-3">
                  {leftEnrollments.map((enrollment) => (
                    <li key={enrollment.id} className="text-xs text-text-secondary">
                      {t("enrollments.leftByStudent", {
                        className: classDisplayName(locale, enrollment.classGroup, tCommon("none")),
                        date: formatDate(enrollment.leftByStudentAt!, locale),
                      })}
                    </li>
                  ))}
                </ul>
              ) : null}
              {canEnrol ? (
                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <p className="text-sm font-medium text-text-primary">{tEnrol("title")}</p>
                  {enrolOptions.length > 0 ? (
                    <EnrolForm studentProfileId={student.id} source="student" classes={enrolOptions} />
                  ) : (
                    <p className="text-xs text-text-muted">{tEnrol("none")}</p>
                  )}
                </div>
              ) : null}
            </DetailCard>

            <DetailCard title={t("blockedBy.title")} description={t("blockedBy.description")}>
              {blocks.length === 0 ? (
                <EmptyState
                  compact
                  icon={<ShieldOff />}
                  title={t("blockedBy.empty")}
                  description={t("blockedBy.emptyHint")}
                />
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {blocks.map((block) => {
                    const teacher =
                      block.scope === "TEACHER"
                        ? teacherByUserId.get(block.refId)
                        : undefined;
                    const classGroup =
                      block.scope === "CLASS" ? classById.get(block.refId) : undefined;
                    return (
                      <li
                        key={block.id}
                        className="flex flex-col gap-1 rounded-xl border border-border p-3"
                      >
                        <span className="text-sm font-medium text-text-primary">
                          {block.scope === "TEACHER" ? (
                            teacher ? (
                              <Link
                                href={ROUTES.centerTeacher(teacher.id)}
                                className="text-brand hover:underline"
                              >
                                {localDisplayName(teacher, teacher.user, locale)}
                              </Link>
                            ) : (
                              tTeachers("blocks.unknownTeacher")
                            )
                          ) : classGroup ? (
                            <Link
                              href={ROUTES.centerClass(classGroup.id)}
                              className="text-brand hover:underline"
                            >
                              {classDisplayName(locale, classGroup)}
                            </Link>
                          ) : (
                            t("blockedBy.unknownClass")
                          )}
                        </span>
                        {block.reason ? (
                          <span className="text-xs text-text-muted">
                            {block.reason}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </DetailCard>
          </>
        }
        side={
          <>
            <DetailCard title={t("card.title")} description={t("card.description")}>
              <IdCardPanel
                studentProfileId={student.id}
                generatedAt={cardStamp ? formatDate(cardStamp, locale) : null}
                storageEnabled={hasStorage}
              >
                <IdCardPreview svg={cardSvg} />
              </IdCardPanel>
            </DetailCard>

            <DetailCard
              title={t("parentTitle")}
              description={t("parentDescription")}
              contentClassName="gap-0"
            >
              {privateOf ? (
                <p className="pb-2 text-sm text-text-secondary">
                  <PrivateContactNote teachers={privateOf.teachers} />
                </p>
              ) : (
                <>
                  <DetailRow label={t("fields.parentName")} value={parentName} />
                  <DetailRow label={t("fields.parentPhone")} value={student.parentPhone} phone />
                  <DetailRow label={t("fields.parentAltPhone")} value={student.parentAltPhone} phone />
                </>
              )}
              <DetailRow label={t("fields.otherCenters")} value={formatNumber(otherRelations, locale)} />
            </DetailCard>

            {/* ADD3 (D-ADD3-4): the branch's own notes about its calls. Never a student's, a parent's or a teacher's to read. */}
            {contacts && (!privateOf || contacts.length > 0) ? (
              <ContactHistoryCard
                canMark={!privateOf}
                studentProfileId={student.id}
                name={personName}
                contacts={contacts}
                by={people}
                locale={locale}
                timeZone={centreTimeZone(ctx.settings)}
              />
            ) : null}

            {/* GO1 (D-GO1-7): recorded only — nothing on this page waits for it. */}
            <DetailCard title={t("consent.title")} description={t("consent.description")}>
              <GuardianConsentCard
                studentProfileId={student.id}
                state={guardianConsentState(student)}
                needed={guardianConsentNeeded(student)}
                declaredUnder15={student.user.declaredUnder15}
                received={
                  student.guardianConsentMethod && student.guardianConsentAt
                    ? {
                        method: student.guardianConsentMethod,
                        date: formatDate(student.guardianConsentAt, locale),
                        by: consentBy ? displayName(consentBy, locale) : null,
                      }
                    : null
                }
                readOnly={ctx.support !== null}
              />
            </DetailCard>

            {/* Z13 (D-Z13 decision 4): the login this record belongs to, with
                Unlink / Link to an account (student.manage, the page's own). */}
            <DetailCard title={t("account.title")} description={t("account.description")}>
              <LinkedAccountPanel
                relation="student"
                recordId={student.id}
                account={linkedAccountOf(student)}
                canManage
                canLink={!privateOf}
              />
            </DetailCard>

            <DetailCard title={tFamily("title")} description={tFamily("description")}>
              <ParentAccessCard
                access={familyAccess}
                canManage={ctxCan(ctx, "parent.link.manage")}
                studentProfileId={student.id}
                capBlocked={capBlocked}
                locale={locale}
                slip={{
                  branchName: branchName(ctx.center, locale),
                  studentName: personName,
                  ...slip,
                }}
              />
            </DetailCard>
          </>
        }
        below={
          ctxCan(ctx, "student.delete") ? (
            <DeleteRecordCard
              action={deleteStudentAction}
              idField="studentProfileId"
              recordId={student.id}
              title={t("danger.title")}
              description={t("danger.description")}
              confirmMessage={t("deleteConfirm")}
            />
          ) : null
        }
      />
    </div>
  );
}

/**
 * "Parent access" (F3, docs/04 §11.22): every ACTIVE parent account of this
 * student — account name, how they were linked, the date, and the parent the
 * student declared when there is one, so a mismatch stands out. No parent
 * email or phone is shown. Generating, cancelling and revoking need
 * `parent.link.manage`; every action re-checks it on the server.
 */
async function ParentAccessCard({
  access,
  canManage,
  studentProfileId,
  capBlocked,
  locale,
  slip,
}: {
  access: BranchFamilyAccess | null;
  canManage: boolean;
  studentProfileId: string;
  /** AA9 (D-AA9-6): an account holds a parent phone here, but the slots are full. */
  capBlocked: boolean;
  locale: string;
  slip: ParentCodeCopy;
}) {
  const t = await getTranslations("Family.branch");
  if (!access) return null;
  const slotsFull = access.slotsUsed >= FAMILY_LIMITS.slotsPerStudent;
  // Replacing this branch's own waiting code frees its slot first.
  const blocked = slotsFull && !access.pendingCode;

  return (
    <div className="flex flex-col gap-4">
      {access.links.length === 0 ? (
        <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {access.links.map((link, index) => {
            const parentName = link.named ? displayName(parentNameFields(link), locale) : t("unnamed", { number: formatNumber(index + 1, locale) });
            return (
              <li key={link.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-medium break-words text-text-primary">{parentName}</p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                    {link.origin ? <Badge variant="neutral">{t(`origin.${link.origin}`)}</Badge> : null}
                    <span>{t("since", { date: formatDate(link.since, locale) })}</span>
                  </div>
                  {link.declaredParent ? (
                    <p className="text-xs break-words text-text-secondary">
                      {t("declared", { name: displayName(link.declaredParent, locale) })}
                    </p>
                  ) : null}
                </div>
                {canManage ? (
                  <RevokeParentLinkButton studentProfileId={studentProfileId} linkId={link.id} parentName={parentName} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {access.links.some((link) => !link.named) ? <p className="text-xs text-text-secondary">{t("unnamedHint")}</p> : null}

      <p className="text-xs text-text-secondary">
        {t(access.slotsUsed > FAMILY_LIMITS.slotsPerStudent ? "slotsOver" : "slots", {
          used: access.slotsUsed,
          max: FAMILY_LIMITS.slotsPerStudent,
        })}
      </p>

      {capBlocked ? <FormMessage tone="warning">{t("autoLinkCapReached")}</FormMessage> : null}

      {access.pendingCode ? (
        <FormMessage tone="info">
          {t.rich("pending", {
            hint: access.pendingCode.hint,
            date: formatDate(access.pendingCode.createdAt, locale),
            code: (chunks) => <Ltr className="font-mono">{chunks}</Ltr>,
          })}
        </FormMessage>
      ) : null}

      {canManage ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <GenerateParentCodeButton
            studentProfileId={studentProfileId}
            replacing={Boolean(access.pendingCode)}
            disabled={blocked}
            disabledReason={t("slotsFullHint")}
            slip={slip}
          />
          {access.pendingCode ? <CancelParentCodeButton studentProfileId={studentProfileId} /> : null}
        </div>
      ) : (
        <p className="text-xs text-text-muted">{t("noPermission")}</p>
      )}
    </div>
  );
}
