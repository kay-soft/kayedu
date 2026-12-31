import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  BanUserButton,
  EditUserButton,
  LetAskAgainButton,
  ReleasePhoneButton,
  SignOutEverywhereButton,
  TemporaryPasswordControl,
  UnbanUserButton,
  UserGradeButton,
} from "@/app/[locale]/(admin)/admin/users/user-support";
import { UserKindBadges } from "@/app/[locale]/(admin)/admin/users/user-kind-badges";
import { AuditLines, AuditSentence } from "@/components/shared/audit-line";
import { Ltr } from "@/components/shared/ltr";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { Card, CardContent } from "@/components/ui/card";
import { PremiumStatusBadge } from "@/components/shared/premium-status-badge";
import { Badge } from "@/components/ui/badge";
import { phoneVerificationOn } from "@/lib/auth/phone-verification";
import { premiumStatus } from "@/lib/auth/premium";
import { requirePlatformAdmin } from "@/lib/auth/tenant";
import { AdminNotesSection } from "@/components/admin/admin-notes-section";
import { TeacherWorkspacesList } from "@/components/admin/workspace-view-open";
import { adminTeacherWorkspaces } from "@/lib/db/admin-workspaces";
import { branchName, orgName } from "@/lib/branch-name";
import { describeAuditRows } from "@/lib/db/audit-names";
import { listAdminNotes } from "@/lib/db/admin-notes";
import { adminUserDetail, type AdminUserDetail } from "@/lib/db/admin-users";
import { listCatalogEducationSystems, listCatalogGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { catalogLabel } from "@/lib/catalog";
import { formatDateTime } from "@/lib/format";
import { Link } from "@/lib/i18n/navigation";
import { formatPhone } from "@/lib/phone";
import { ROUTES } from "@/lib/routes";
import { DEFAULT_TIMEZONE } from "@/lib/scheduling";
import { studyPickerData } from "@/lib/student-grade-options";
import { lastSignInAt } from "@/lib/supabase/admin-auth";
import type { UserKind } from "@/lib/admin-user-filters";
import { displayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AdminUsers.detail");
  return { title: t("metaTitle") };
}

function kindsOf(account: AdminUserDetail): UserKind[] {
  const live = account.memberships.filter((membership) => membership.active && membership.center.kind === "BRANCH");
  const kinds: UserKind[] = [];
  if (account.isPlatformAdmin) kinds.push("admin");
  if (live.some((membership) => membership.role !== "TEACHER")) kinds.push("staff");
  if (account.memberships.some((membership) => membership.active && membership.role === "TEACHER")) kinds.push("teacher");
  if (account.studentProfiles.length > 0) kinds.push("student");
  if (account.familyLinksAsParent.length > 0) kinds.push("parent");
  if (kinds.length === 0) kinds.push("none");
  return kinds;
}

/**
 * One account (Y19, D-Y19): who they are, what they belong to, premium,
 * assistant links and the recent platform audit rows about them — and the
 * support actions (ban/unban, sign out everywhere, a temporary password,
 * edit the name, contact phone, language, account grade and education system). Platform admin
 * only. Nothing here reads an assessment answer (rule 11) or money.
 */
export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const locale = await getLocale();
  const t = await getTranslations("AdminUsers.detail");
  const tRoles = await getTranslations("Roles");

  const found = await adminUserDetail(prisma, { actorUserId: admin.id, userId: id });
  const account = found.ok ? found.account : null;
  if (!account) notFound();

  const [signedIn, grades, systems, notes, ownWorkspaces] = await Promise.all([
    lastSignInAt(account.authId),
    listCatalogGrades(prisma, false),
    listCatalogEducationSystems(prisma, false),
    listAdminNotes(prisma, { actorUserId: admin.id, subject: { userId: account.id } }),
    // AA10 (T37): the account's own workspaces — reached only through the person.
    adminTeacherWorkspaces(prisma, { actorUserId: admin.id, teacherUserId: account.id }),
  ]);
  const studyOptions = studyPickerData(locale, { grades, systems }, account, t("inactive"));

  const now = new Date();
  const name = displayName(account, locale);
  const when = (value: Date) => formatDateTime(value, locale, DEFAULT_TIMEZONE);
  const sentences = await describeAuditRows(
    prisma,
    account.audit,
    { centerId: null, locale, timeZone: DEFAULT_TIMEZONE, can: () => true },
    await getTranslations(),
  );
  const isSelf = account.id === admin.id;
  const verifiesPhones = phoneVerificationOn();
  const staff = account.memberships.filter((membership) => membership.role !== "TEACHER" && membership.center.kind === "BRANCH");
  const teaching = account.memberships.filter((membership) => membership.role === "TEACHER" && membership.center.kind === "BRANCH");
  const workspaces = account.memberships.filter((membership) => membership.role === "TEACHER" && membership.center.kind === "PERSONAL" && !membership.center.deletedAt);
  const branchLabel = (center: AdminUserDetail["memberships"][number]["center"]) => {
    const label = branchName(center, locale);
    const organization = orgName(center.organization, locale);
    return organization && organization !== label ? `${label} — ${organization}` : label;
  };
  // Grade · education system — the account's own two (AA4).
  const grade =
    [account.grade, account.educationSystem]
      .flatMap((entry) => (entry ? [catalogLabel(locale, entry)] : []))
      .join(" · ") || t("none");

  const facts: { label: string; value: ReactNode }[] = [
    { label: t("email"), value: account.email ? <Ltr>{account.email}</Ltr> : t("none") },
    {
      label: t("phone"),
      value: account.phone ? (
        <span className="flex flex-wrap items-center gap-2">
          <Ltr>{formatPhone(account.phone)}</Ltr>
          {/* GO2: whether it was proved — said only where phones are proved. */}
          {verifiesPhones && account.authId ? (
            <Badge variant={account.phoneConfirmedAt ? "success" : "warning"}>{t(account.phoneConfirmedAt ? "phoneConfirmed" : "phoneNotConfirmed")}</Badge>
          ) : null}
        </span>
      ) : (
        t("none")
      ),
    },
    // GO2: typed, and still someone else's until this account confirms it.
    ...(verifiesPhones && account.pendingPhone
      ? [{ label: t("pendingPhone"), value: <Ltr>{formatPhone(account.pendingPhone)}</Ltr> }]
      : []),
    { label: t("contactPhone"), value: account.contactPhone ? <Ltr>{formatPhone(account.contactPhone)}</Ltr> : t("none") },
    { label: t("created"), value: when(account.createdAt) },
    { label: t("lastSignIn"), value: account.authId ? (signedIn ? when(signedIn) : t("unknown")) : t("noLogin") },
    { label: t("language"), value: t(`languages.${account.locale === "ar" ? "ar" : "en"}`) },
    { label: t("grade"), value: grade },
    { label: t("premium"), value: <PremiumStatusBadge status={premiumStatus(account, now)} /> },
  ];

  const relationList = (
    items: { key: string; primary: string; secondary?: ReactNode }[],
    empty: string,
  ) =>
    items.length === 0 ? (
      <p className="text-sm text-text-muted">{empty}</p>
    ) : (
      <ul className="flex flex-col divide-y divide-border">
        {items.map((item) => (
          <li key={item.key} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <span className="min-w-0 text-sm font-medium text-text-primary">{item.primary}</span>
            {item.secondary ? <span className="flex flex-wrap items-center gap-1 text-sm text-text-secondary">{item.secondary}</span> : null}
          </li>
        ))}
      </ul>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={t("subtitle")}
        back={{ href: ROUTES.adminUsers, label: t("back") }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <UserKindBadges kinds={kindsOf(account)} />
        {account.bannedAt ? <Badge variant="danger">{t("bannedBadge")}</Badge> : null}
        {account.mustChangePassword ? <Badge variant="warning">{t("mustChangeBadge")}</Badge> : null}
      </div>

      {account.bannedAt ? (
        <div className="flex flex-col gap-2 rounded-xl border border-danger/30 bg-danger-bg/60 p-4">
          <p className="text-sm font-medium text-text-primary">
            {t("bannedSince", {
              date: when(account.bannedAt),
              admin: account.bannedByName ? displayName(account.bannedByName, locale) : t("unknown"),
            })}
          </p>
          <p className="text-xs font-medium text-text-secondary">{t("bannedReason")}</p>
          <p className="text-sm break-words whitespace-pre-line text-text-primary"><bdi>{account.bannedReason}</bdi></p>
        </div>
      ) : null}

      {/* GO2: the phones KayEdu took off this account, and why. Never the numbers: they are someone else's now. */}
      {account.phoneReleases.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-subtle p-4">
          <p className="text-sm font-medium text-text-primary">{t("phoneReleases")}</p>
          <ul className="flex flex-col gap-2">
            {account.phoneReleases.map((release) => (
              <li key={release.id} className="text-sm text-text-secondary">
                <span className="font-medium text-text-primary">{when(release.releasedAt)}</span>
                <span className="block break-words whitespace-pre-line"><bdi>{release.reason}</bdi></span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <PageSection title={t("sections.account")}>
            <Card>
              <CardContent>
                <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  {facts.map((fact) => (
                    <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
                      <dt className="text-xs font-medium text-text-secondary">{fact.label}</dt>
                      <dd className="min-w-0 text-sm break-words text-text-primary">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </PageSection>

          <PageSection title={t("sections.belongs")}>
            <Card>
              <CardContent>
                <div className="grid gap-x-8 gap-y-5 xl:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold text-text-primary">{t("staffBranches")}</h3>
                    {relationList(
                      staff.map((membership) => ({
                        key: membership.id,
                        primary: branchLabel(membership.center),
                        secondary: (
                          <>
                            <Badge variant="neutral">{tRoles(membership.role)}</Badge>
                            {!membership.active ? <Badge variant="neutral">{t("inactive")}</Badge> : null}
                          </>
                        ),
                      })),
                      t("noneYet"),
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold text-text-primary">{t("teacherBranches")}</h3>
                    {relationList(
                      teaching.map((membership) => ({
                        key: membership.id,
                        primary: branchLabel(membership.center),
                        secondary: !membership.active ? <Badge variant="neutral">{t("inactive")}</Badge> : undefined,
                      })),
                      t("noneYet"),
                    )}
                    <p className="text-sm text-text-secondary">{t("workspaces", { count: workspaces.length })}</p>
                  </div>
                  {/* AA10 (T37, D-AA10-10): each workspace, opened read-only as a support session. */}
                  <div className="flex flex-col gap-1 xl:col-span-2">
                    <h3 className="text-sm font-semibold text-text-primary">{t("workspacesTitle")}</h3>
                    <TeacherWorkspacesList
                      workspaces={(ownWorkspaces.ok ? ownWorkspaces.rows : []).map((row) => ({
                        id: row.id,
                        name: row.name,
                        color: row.color,
                        archived: row.archivedAt !== null,
                        activeClasses: row.activeClasses,
                        students: row.students,
                      }))}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold text-text-primary">{t("studentBranches")}</h3>
                    {relationList(
                      account.studentProfiles.map((profile) => ({
                        key: profile.id,
                        primary: branchLabel(profile.center),
                        secondary: (
                          <>
                            <Ltr>{profile.studentCode}</Ltr>
                            {!profile.active ? <Badge variant="neutral">{t("inactive")}</Badge> : null}
                          </>
                        ),
                      })),
                      t("noneYet"),
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold text-text-primary">{t("children")}</h3>
                    {relationList(
                      account.familyLinksAsParent.map((link) => ({
                        key: link.id,
                        primary: displayName(link.studentUser, locale),
                        secondary: (
                          <Link href={ROUTES.adminUser(link.studentUser.id)} className="rounded-sm text-brand focus-ring hover:underline">
                            {t("openAccount")}
                          </Link>
                        ),
                      })),
                      t("noneYet"),
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold text-text-primary">{t("assistants")}</h3>
                    {relationList(
                      [
                        ...account.assistantsAsTeacher.map((link) => ({
                          key: link.id,
                          primary: displayName(link.assistant, locale),
                          secondary: (
                            <>
                              <Badge variant="neutral">{t("theirAssistant")}</Badge>
                              <Link href={ROUTES.adminUser(link.assistant.id)} className="rounded-sm text-brand focus-ring hover:underline">
                                {t("openAccount")}
                              </Link>
                            </>
                          ),
                        })),
                        ...account.assistantLinks.map((link) => ({
                          key: link.id,
                          primary: displayName(link.teacher, locale),
                          secondary: (
                            <>
                              <Badge variant="neutral">{t("assistsTeacher")}</Badge>
                              <Link href={ROUTES.adminUser(link.teacher.id)} className="rounded-sm text-brand focus-ring hover:underline">
                                {t("openAccount")}
                              </Link>
                            </>
                          ),
                        })),
                      ],
                      t("noneYet"),
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </PageSection>
        </div>

        <div className="flex flex-col gap-6">
          <PageSection title={t("sections.support")} description={isSelf ? t("selfHint") : undefined}>
            <Card>
              <CardContent>
                <div className="flex flex-col gap-3">
                  <EditUserButton
                    userId={account.id}
                    firstName={account.firstName}
                    lastName={account.lastName}
                    firstNameAr={account.firstNameAr ?? ""}
                    lastNameAr={account.lastNameAr ?? ""}
                    contactPhone={account.contactPhone ? formatPhone(account.contactPhone) : ""}
                    preferredLocale={account.locale === "ar" ? "ar" : "en"}
                  />
                  <UserGradeButton
                    userId={account.id}
                    gradeId={account.gradeId ?? ""}
                    educationSystemId={account.educationSystemId ?? ""}
                    options={studyOptions}
                  />
                  {!isSelf ? (
                    <>
                      {verifiesPhones && account.authId && (account.pendingPhone ?? account.phone) ? <LetAskAgainButton userId={account.id} name={name} /> : null}
                      {account.phone ? <ReleasePhoneButton userId={account.id} name={name} /> : null}
                      <SignOutEverywhereButton userId={account.id} name={name} />
                      {account.isPlatformAdmin ? null : account.authId ? (
                        <TemporaryPasswordControl userId={account.id} name={name} />
                      ) : (
                        <p className="text-sm text-text-secondary">{t("noLoginHint")}</p>
                      )}
                    </>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          </PageSection>

          {!isSelf && !account.isPlatformAdmin ? (
            <PageSection title={t("sections.ban")} description={account.bannedAt ? t("unbanHint") : t("banHint")}>
            <Card>
              <CardContent>
                  {account.bannedAt ? <UnbanUserButton userId={account.id} name={name} /> : <BanUserButton userId={account.id} name={name} />}
              </CardContent>
            </Card>
            </PageSection>
          ) : null}
        </div>
      </div>

      {/* Z15 — the activity and the notes sit side by side under both columns (the side column is short; stacking them in the main one left it blank to the end of the page). */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <PageSection title={t("sections.audit")} description={t("auditHint")}>
          {account.audit.length === 0 ? (
            <p className="text-sm text-text-muted">{t("auditEmpty")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {account.audit.map((row) => (
                <li key={row.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="break-words text-sm text-text-primary">
                      <AuditSentence description={sentences.get(row.id)!} who={row.actor ? displayName(row.actor, locale) : t("unknown")} />
                    </p>
                    <AuditLines description={sentences.get(row.id)!} locale={locale} />
                  </div>
                  <span className="shrink-0 text-xs text-text-secondary">{when(row.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </PageSection>

        {/* Y22 (D-Y22): KayEdu's internal notes — never shown to the person. */}
        <AdminNotesSection subject="user" subjectId={account.id} rows={notes.ok ? notes.rows : []} />
      </div>
    </div>
  );
}
