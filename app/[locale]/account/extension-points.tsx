import type { User } from "@prisma/client";
import { Baby, Check, GraduationCap, KeyRound, Users } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import {
  CancelInvitationButton,
  InviteParentButton,
  RegenerateInvitationButton,
  UnlinkChildButton,
} from "@/app/[locale]/account/family-controls";
import { LeaveAssistantButton } from "@/app/[locale]/account/assistant-controls";
import { removeOwnSignatureAction, saveOwnSignatureAction } from "@/app/[locale]/account/signature-actions";
import { StudyDetailsForm } from "@/app/[locale]/account/study-details-form";
import { YearEndChoice } from "@/components/student/year-end-choice";
import { DefaultSubjectForm } from "@/app/[locale]/account/default-subject-form";
import { ParentTopicsForm } from "@/app/[locale]/account/parent-topics-form";
import { TeacherHistoryForm } from "@/app/[locale]/account/teacher-history-form";
import { AssistantPermissionList } from "@/components/assistants/assistant-permission-list";
import { JoinAssistantForm } from "@/components/assistants/join-assistant-form";
import { JoinFamilyForm } from "@/components/family/join-family-form";
import { MissingCenterHint } from "@/components/family/missing-center-hint";
import { AlsoStudiesButton, UndoNotMeButton } from "@/components/phone-records/account-controls";
import { PhoneQuestionsList } from "@/components/phone-records/phone-questions-list";
import { PhoneShareForm } from "@/components/phone-records/phone-share-form";
import { ContactKayEduLink } from "@/components/shared/contact-kayedu-link";
import { EmptyState } from "@/components/shared/empty-state";
import { Ltr } from "@/components/shared/ltr";
import { LinkButton } from "@/components/shared/link-button";
import { PageSection } from "@/components/shared/page-section";
import { SignatureControls } from "@/components/shared/signature-button";
import { PremiumStatusBadge, premiumDayLabel } from "@/components/shared/premium-status-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isYearlyPremium, premiumStatus } from "@/lib/auth/premium";
import { branchName, orgName } from "@/lib/branch-name";
import { hasDefaultSubject, hasTeacherMembership } from "@/lib/db/account";
import { effectiveAssistantLinks } from "@/lib/db/assistants";
import { workspaceCap } from "@/lib/db/workspaces";
import { showsStudyDetails } from "@/lib/db/account-study";
import { currentYearDecision, pendingYearPrompt } from "@/lib/db/school-year";
import { topicsOn } from "@/lib/notifications/parent-topics";
import { schoolYearLabel } from "@/lib/school-year";
import { yearPromptView } from "@/lib/year-prompt-view";
import { listCatalogEducationSystems, listCatalogGrades, listCatalogSubjects } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { FAMILY_LIMITS, familyForAccount } from "@/lib/db/parents";
import { alsoStudiesState, phoneQuestionsForAccount } from "@/lib/db/phone-questions";
import { shareAsk } from "@/lib/db/student-phone";
import { askedAbout, centerList, phoneQuestionViews } from "@/lib/phone-question-view";
import { ownSignatureRows, signatureUrl } from "@/lib/db/signatures";
import { mediaUploadsEnabled } from "@/lib/media";
import { studyPickerData } from "@/lib/student-grade-options";
import { parentCodeSlipTexts } from "@/lib/family-slip";
import { formatDate, formatNumber } from "@/lib/format";
import { DEFAULT_PREMIUM_PLAN } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { displayName } from "@/lib/person-name";
import { catalogLabel } from "@/lib/catalog";

/**
 * Account settings' two named extension points (F2). Each renders **nothing**
 * for a person it is not for — no heading, no empty card:
 *
 * - `StudyDetailsSection` — a student's own study details (F4, filled: the
 *   account grade and education system);
 * - `FamilySection` — family links (F3, filled: parent onboarding, OD-6).
 *
 * They take the signed-in `User`. BUG9: each section stands in one tab
 * (`ACCOUNT_SECTIONS`, lib/account-tabs.ts), and its condition is the tab's too
 * (`accountTabsFor`) — change them together.
 */
export type AccountSectionProps = { user: User };

/**
 * Account → "Records with your number" (GO3, D-GO3-2/-4/-8/-9): the records this
 * account is asked about, the "Not me" answers that can still be undone, "Send
 * it to your centers?", and a parent's "I also study at a center". Nothing while
 * none of the four applies.
 */
export async function PhoneRecordsSection({ user }: AccountSectionProps) {
  const [{ questions, undoable }, share, also, t, locale] = await Promise.all([
    phoneQuestionsForAccount(prisma, user.id),
    shareAsk(prisma, user.id),
    alsoStudiesState(prisma, user),
    getTranslations("PhoneRecords"),
    getLocale(),
  ]);
  if (questions.length === 0 && undoable.length === 0 && !share && also === "hidden") return null;

  return (
    <PageSection id="phone-records" title={t("account.title")} description={t("account.description")}>
      {share ? (
        <Card>
          <CardHeader>
            <CardTitle as="h3">{t("share.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <PhoneShareForm centers={centerList(share.centers, locale)} />
          </CardContent>
        </Card>
      ) : null}
      {questions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle as="h3">{t(`title.${askedAbout(questions)}`)}</CardTitle>
            <CardDescription>{t(`description.${askedAbout(questions)}`)}</CardDescription>
          </CardHeader>
          <CardContent>
            <PhoneQuestionsList {...phoneQuestionViews(questions, locale)} />
          </CardContent>
        </Card>
      ) : null}
      {undoable.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle as="h3">{t("account.undoTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {undoable.map((answer) => (
                <li key={answer.answerId} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words text-text-primary">{branchName(answer.branch, locale)}</p>
                    {answer.teacher ? <p className="text-sm break-words text-text-secondary">{t("privateWith", { teacher: displayName(answer.teacher, locale) })}</p> : null}
                    <p className="text-sm break-words text-text-secondary">{displayName(answer.person, locale)}</p>
                    <p className="text-xs text-text-muted">{t("account.until", { date: formatDate(answer.until, locale) })}</p>
                  </div>
                  <UndoNotMeButton answerId={answer.answerId} label={branchName(answer.branch, locale)} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {also === "off" ? (
        <Card>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-text-secondary">{t("account.alsoHint")}</p>
            <AlsoStudiesButton />
          </CardContent>
        </Card>
      ) : also === "on" ? (
        <p className="flex items-start gap-2 text-sm text-text-secondary">
          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          {t("account.alsoOn")}
        </p>
      ) : null}
    </PageSection>
  );
}

/**
 * Account → Study details (F4, docs/04 §11.23): the student's own grade and
 * education system (AA4), for an account that signed up as a student or holds a profile at any branch —
 * nothing for anyone else. It says plainly that it never changes a branch's
 * record: each branch keeps its own grade on file.
 */
export async function StudyDetailsSection({ user }: AccountSectionProps) {
  if (!(await showsStudyDetails(prisma, user))) return null;

  const now = new Date();
  const [t, tCommon, tYear, locale, grades, systems, prompt, decision] = await Promise.all([
    getTranslations("Account.study"),
    getTranslations("Settings.common"),
    getTranslations("YearEnd"),
    getLocale(),
    listCatalogGrades(prisma, false),
    listCatalogEducationSystems(prisma, false),
    // Y18 (D-Y18): this year's prompt, or this year's decision, for the account's own system (AA4).
    pendingYearPrompt(prisma, user.id, now),
    currentYearDecision(prisma, user.id, now),
  ]);
  const data = studyPickerData(locale, { grades, systems }, user, tCommon("inactive"));
  const promptView = prompt ? yearPromptView(prompt, locale) : null;

  return (
    <PageSection id="study-details" title={t("title")} description={t("description")}>
      {/* Y4 (docs/04 §15), Z15: the section is one column of the page; its cards stack inside it. */}
      <div className="grid items-start gap-4">
        <Card>
          <CardHeader>
            <CardTitle as="h3">{t("cardTitle")}</CardTitle>
            <CardDescription>{t("cardDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {promptView ? (
              <div className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning-bg p-3">
                <p className="text-sm font-medium text-warning-fg">
                  {tYear("title", { year: promptView.year })} {tYear("question", { grade: promptView.toGrade })}
                </p>
                <YearEndChoice prompt={promptView} />
              </div>
            ) : decision ? (
              <p className="text-sm text-text-secondary">
                {tYear(`decided.${decision.decision}`, {
                  year: schoolYearLabel(decision.yearKey),
                  date: formatDate(decision.at, locale),
                })}
              </p>
            ) : null}
            <StudyDetailsForm
              data={data}
              gradeId={user.gradeId ?? ""}
              educationSystemId={user.educationSystemId ?? ""}
            />
          </CardContent>
        </Card>
      </div>
    </PageSection>
  );
}

/**
 * Account → Family (F3, docs/04 §11.22). A student sees their linked parents
 * (no remove — a minor can't cut off a parent), their pending codes and
 * "Invite a parent"; a parent (or a staff member or teacher, who may be one)
 * sees their children, Unlink and "Link another child"; a brand-new account
 * with no relation anywhere sees both, since nothing says yet which it is. A
 * platform admin sees nothing (`familyForAccount`). ADD2: whoever has a linked
 * child also chooses what they are told about them.
 */
export async function FamilySection({ user }: AccountSectionProps) {
  const family = await familyForAccount(prisma, user.id);
  if (!family.showParentView && !family.showStudentView) return null;

  const [t, tStudent, tParent, tNotices, locale, slip] = await Promise.all([
    getTranslations("Family.section"),
    getTranslations("Family.student"),
    getTranslations("Family.parent"),
    getTranslations("Family.notices"),
    getLocale(),
    parentCodeSlipTexts(),
  ]);
  const copy = { branchName: null, studentName: displayName(user, locale), ...slip };
  const slotsFull = family.slotsUsed >= FAMILY_LIMITS.slotsPerStudent;

  return (
    <PageSection id="family" title={t("title")} description={t("description")}>
      <div className="grid items-start gap-4">
        {family.showStudentView ? (
          <Card>
            <CardHeader>
              <CardTitle as="h3">{tStudent("title")}</CardTitle>
              <CardDescription>{tStudent("description")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-sm text-text-secondary">
                {tStudent(family.slotsUsed > FAMILY_LIMITS.slotsPerStudent ? "slotsOver" : "slots", { used: family.slotsUsed, max: FAMILY_LIMITS.slotsPerStudent })}
              </p>

              {family.parents.length === 0 ? (
                <EmptyState compact icon={<Users />} title={tStudent("noParents")} description={tStudent("noParentsHint")} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {family.parents.map((parent) => (
                    <li key={parent.linkId} className="flex flex-col gap-0.5 rounded-xl border border-border p-3">
                      <span className="text-sm font-medium break-words text-text-primary">{displayName(parent, locale)}</span>
                      <span className="text-xs text-text-secondary">
                        {tStudent("since", { date: formatDate(parent.since, locale) })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {family.parents.length > 0 ? (
                <p className="text-xs text-text-muted">{tStudent("cannotRemove")}</p>
              ) : null}

              {family.invitations.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h4 className="text-sm font-semibold text-text-primary">{tStudent("pendingTitle")}</h4>
                  <ul className="flex flex-col gap-2">
                    {family.invitations.map((invitation) => (
                      <li key={invitation.id} className="flex flex-col gap-3 rounded-xl border border-border p-3">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-medium break-words text-text-primary">
                            {invitation.source === "STUDENT_INVITE"
                              ? tStudent("pendingFor", { name: invitation.declaredParent ? displayName(invitation.declaredParent, locale) : "—" })
                              : tStudent("pendingBranch", { branch: invitation.branch ? branchName(invitation.branch, locale) : "—" })}
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-text-secondary">
                            <KeyRound className="size-3.5 shrink-0" aria-hidden />
                            <span>
                              {tStudent.rich("pendingMeta", {
                                hint: invitation.hint,
                                date: formatDate(invitation.createdAt, locale),
                                code: (chunks) => <Ltr className="font-mono">{chunks}</Ltr>,
                              })}
                            </span>
                          </span>
                        </div>
                        {invitation.source === "STUDENT_INVITE" ? (
                          <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                            <RegenerateInvitationButton invitationId={invitation.id} copy={copy} />
                            <CancelInvitationButton invitationId={invitation.id} />
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <InviteParentButton
                disabled={slotsFull}
                disabledReason={tStudent("slotsFull", { max: FAMILY_LIMITS.slotsPerStudent })}
                copy={copy}
              />
            </CardContent>
          </Card>
        ) : null}

        {family.showParentView ? (
          <Card>
            <CardHeader>
              <CardTitle as="h3">{tParent("title")}</CardTitle>
              <CardDescription>{tParent("description")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {family.children.length === 0 ? (
                <EmptyState compact icon={<Baby />} title={tParent("noChildren")} description={tParent("noChildrenHint")} />
              ) : (
                <ul className="flex flex-col gap-2">
                  {family.children.map((child) => (
                    <li
                      key={child.linkId}
                      className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium break-words text-text-primary">{displayName(child, locale)}</span>
                        <span className="text-xs text-text-secondary">
                          {child.branches.length > 0 ? child.branches.map((branch) => branchName(branch, locale)).join(" · ") : tParent("noBranch")}
                        </span>
                        <span className="text-xs text-text-muted">
                          {tParent("since", { date: formatDate(child.since, locale) })}
                        </span>
                      </div>
                      <UnlinkChildButton linkId={child.linkId} childName={displayName(child, locale)} />
                    </li>
                  ))}
                </ul>
              )}
              {family.children.length > 0 ? (
                <LinkButton href={ROUTES.parentHome} className="w-full sm:w-fit">
                  {tParent("openPortal")}
                </LinkButton>
              ) : null}

              <MissingCenterHint />

              <div className="flex flex-col gap-3 border-t border-border pt-4">
                <h4 className="text-sm font-semibold text-text-primary">
                  {family.children.length > 0 ? tParent("linkAnother") : tParent("linkFirst")}
                </h4>
                <JoinFamilyForm mode="account" signedIn />
                <p className="text-xs text-text-muted">{tParent("howToGet")}</p>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {family.children.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle as="h3">{tNotices("title")}</CardTitle>
              <CardDescription>{tNotices("description")}</CardDescription>
            </CardHeader>
            <CardContent>
              <ParentTopicsForm on={topicsOn(user)} />
            </CardContent>
          </Card>
        ) : null}
      </div>
    </PageSection>
  );
}

/**
 * Account → "My subject" (AA4, T35; docs/04 §11.27): the teacher's default
 * subject — for an account that signed up as a teacher or teaches anywhere.
 */
export async function DefaultSubjectSection({ user }: AccountSectionProps) {
  if (!(await hasDefaultSubject(prisma, user))) return null;
  const [t, tCommon, locale, subjects] = await Promise.all([
    getTranslations("Account.defaultSubject"),
    getTranslations("Settings.common"),
    getLocale(),
    listCatalogSubjects(prisma, false),
  ]);
  const options = subjects
    .filter((subject) => subject.active || subject.id === user.defaultSubjectId)
    .map((subject) => ({
      value: subject.id,
      label: subject.active ? catalogLabel(locale, subject) : `${catalogLabel(locale, subject)} · ${tCommon("inactive")}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));

  return (
    <PageSection id="my-subject" title={t("title")} description={t("description")}>
      <Card>
        <CardContent>
          <DefaultSubjectForm subjects={options} defaultSubjectId={user.defaultSubjectId ?? ""} />
        </CardContent>
      </Card>
    </PageSection>
  );
}

/**
 * Account → "History shown in my teacher portal" (U6, docs/04 §11.27): how
 * far back this person's own teacher portal shows — only for someone with an
 * active teacher membership, nothing for anyone else.
 */
export async function TeacherHistorySection({ user }: AccountSectionProps) {
  if (!(await hasTeacherMembership(prisma, user.id))) return null;
  const tHistory = await getTranslations("Account.teacherHistory");

  return (
    <PageSection id="teacher-history" title={tHistory("title")} description={tHistory("description")}>
      <div className="grid items-start gap-4">
        <Card>
          <CardContent>
            <TeacherHistoryForm teacherHistoryDays={user.teacherHistoryDays} />
          </CardContent>
        </Card>
      </div>
    </PageSection>
  );
}

/**
 * Account → Premium (W6, D-W35, docs/04 §11.36): every account, whatever its
 * role — premium belongs to the person, not a branch. The status (Not premium,
 * Premium until <date>, Premium from <date> (AA2 — a start still ahead),
 * Expired on <date>, and "Ends in n days" within
 * `PREMIUM_ENDING_SOON_DAYS`), what premium adds, and how to get it: by
 * contacting KayEdu. No payment and no self-serve in v1. Worked out from
 * `User.premiumUntil` on this request (`premiumStatus`), never stored.
 */
export async function PremiumSection({ user }: AccountSectionProps) {
  const [t, locale, cap, yearlyCap] = await Promise.all([getTranslations("Account.premium"), getLocale(), workspaceCap(false), workspaceCap(true)]);
  const now = new Date();
  const status = premiumStatus(user, now);
  const features = ["assessments", "assistants", "workspaces", "privateStudents"] as const;

  // Y21 (D-Y21): `#premium` — where the "Premium ends / ended" reminders open.
  return (
    <PageSection id="premium" title={t("title")} description={t("description")}>
      <div className="grid items-start gap-4">
      <Card>
        <CardHeader>
          <CardTitle as="h3" className="flex flex-wrap items-center gap-2">
            <span>{t("cardTitle")}</span>
            <PremiumStatusBadge status={status} />
            {isYearlyPremium(user, now) ? <Badge variant="brand">{t("yearly")}</Badge> : null}
          </CardTitle>
          <CardDescription>
            {status.kind === "active"
              ? t("activeNote", { date: premiumDayLabel(status.endDay, locale) })
              : status.kind === "scheduled"
                ? t("scheduledNote", { start: premiumDayLabel(status.startDay, locale), end: premiumDayLabel(status.endDay, locale) })
                : status.kind === "expired"
                  ? t("expiredNote", { date: premiumDayLabel(status.endDay, locale) })
                  : t("noneNote")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-text-primary">{t("addsTitle")}</p>
            <ul className="flex flex-col gap-2">
              {features.map((feature) => (
                <li key={feature} className="flex items-start gap-2 text-sm text-text-secondary">
                  <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
                  <span>{t(`adds.${feature}`, { workspaces: formatNumber(cap, locale), yearly: formatNumber(yearlyCap, locale) })}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-text-secondary">{t("contact")}</p>
          <ContactKayEduLink plan={DEFAULT_PREMIUM_PLAN} plans />
        </CardContent>
      </Card>
      </div>
    </PageSection>
  );
}

/**
 * Account → Private classes (W10, D-W43, docs/04 §11.37): students and parents only (Z3, D-Z03) — the page decides. One
 * card, "Join a private class", opening `/workspace-join`, where a teacher's
 * share code is redeemed after a confirmation. It lists nothing: a linked
 * private class is on the student's Sessions and Calendar, and its record is
 * among the records on file above.
 */
export async function PrivateClassSection() {
  const tPrivate = await getTranslations("Account.privateClass");
  return (
    <PageSection id="private-classes" title={tPrivate("title")} description={tPrivate("description")}>
      <div className="grid items-start gap-4">
        <Card size="sm">
          <CardHeader>
            <CardTitle as="h3">{tPrivate("joinTitle")}</CardTitle>
            <CardDescription>{tPrivate("joinDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <LinkButton href={ROUTES.workspaceJoin} className="w-full sm:w-auto">
              <GraduationCap className="size-4" aria-hidden />
              {tPrivate("open")}
            </LinkButton>
          </CardContent>
        </Card>
      </div>
    </PageSection>
  );
}

/**
 * Account → Assistant roles (W7a, D-W36, docs/04 §11.36): every account. Each
 * **effective** link reads "Assistant of <teacher>" — the teacher's name only
 * through a live link whose teacher is premium now, so a lapsed or removed
 * link (and the name with it) is not listed — with the granted permissions,
 * Open and Leave (confirmed, audited). Below them, "Join as an assistant":
 * the same two-step redemption as `/assistant-join`. A teacher may redeem
 * another teacher's code; their own is refused by the server.
 */
export async function AssistantSection({ user }: AccountSectionProps) {
  const locale = await getLocale();
  const [t, links] = await Promise.all([getTranslations("Account.assistant"), effectiveAssistantLinks(prisma, user.id, new Date(), locale)]);

  return (
    <PageSection id="assistant-roles" title={t("title")} description={t("description")}>
      <div className="grid items-start gap-4">
        {links.map((link) => (
          <Card key={link.linkId} size="sm">
            <CardHeader>
              <CardTitle as="h3" className="break-words">
                {t("roleTitle", { teacher: link.teacherName })}
              </CardTitle>
              <CardDescription>{t("roleDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <AssistantPermissionList permissions={link.permissions} compact />
              <div className="grid gap-2 sm:flex sm:justify-end">
                <LinkButton href={ROUTES.assistantHome(link.teacherUserId)} className="w-full sm:w-auto">
                  {t("open")}
                </LinkButton>
                <LeaveAssistantButton linkId={link.linkId} teacherName={link.teacherName} />
              </div>
            </CardContent>
          </Card>
        ))}
        <Card size="sm">
          <CardHeader>
            <CardTitle as="h3">{t("joinTitle")}</CardTitle>
            <CardDescription>{t("joinDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <JoinAssistantForm mode="account" signedIn />
          </CardContent>
        </Card>
      </div>
    </PageSection>
  );
}

/**
 * Account → Signature (AA7, T29; docs/04 §11.43): the person's own signature at
 * each branch they work at as staff — printed beside "Paid by" when they pay a
 * teacher. An Owner's comes first and is used at every branch of their center
 * (AA14, A3); a branch row under it wins at its own branch. Nothing for anyone
 * who is not centre staff (a teacher signs by hand).
 */
export async function SignatureSection({ user }: AccountSectionProps) {
  const rows = await ownSignatureRows(prisma, user.id);
  if (rows.length === 0) return null;
  const [t, tRoles, locale, urls] = await Promise.all([
    getTranslations("Signatures"),
    getTranslations("Roles"),
    getLocale(),
    Promise.all(rows.map((row) => signatureUrl(row.centerId, row.signatureKey))),
  ]);

  return (
    <PageSection id="signature" title={t("section.title")} description={t("section.description")}>
      <Card>
        <CardContent>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {rows.map((row, index) => (
              <li key={row.membershipId} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium break-words text-text-primary">
                    {row.usedAcross ? t("owner.title") : branchName(row.center, locale)}
                  </p>
                  {row.usedAcross ? (
                    <p className="text-xs break-words text-text-secondary">
                      {t("owner.usedAcross", { center: orgName(row.usedAcross, locale) })}
                    </p>
                  ) : null}
                  <p className="text-xs text-text-secondary">
                    {tRoles(row.role)} · {row.signatureKey ? t("onFile") : t("none")}
                  </p>
                </div>
                <SignatureControls
                  membershipId={row.membershipId}
                  personName={null}
                  hasSignature={row.signatureKey !== null}
                  signatureUrl={urls[index]}
                  enabled={mediaUploadsEnabled()}
                  saveAction={saveOwnSignatureAction}
                  removeAction={removeOwnSignatureAction}
                />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </PageSection>
  );
}
