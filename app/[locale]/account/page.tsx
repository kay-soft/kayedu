import type { Metadata } from "next";
import type { User } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";

import {
  AccountEmailForm,
  AccountPasswordForm,
  AccountProfileForm,
  AccountSessionsCard,
} from "@/app/[locale]/account/account-forms";
import { AccountTabs } from "@/app/[locale]/account/account-tabs";
import {
  AssistantSection,
  DefaultSubjectSection,
  FamilySection,
  PhoneRecordsSection,
  PremiumSection,
  PrivateClassSection,
  SignatureSection,
  StudyDetailsSection,
  TeacherHistorySection,
  type AccountSectionProps,
} from "@/app/[locale]/account/extension-points";
import { HomeScreenCard } from "@/app/[locale]/account/home-screen-card";
import { Ltr } from "@/components/shared/ltr";
import { AppShell } from "@/components/shell/app-shell";
import { shellFrameFor } from "@/components/shell/experience-frame";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { OpenRoleSwitcherButton } from "@/components/shell/open-role-switcher-button";
import { LegalLinks } from "@/components/legal/legal-links";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { ResultsRegion } from "@/components/shared/results-region";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { accountTabPath, openAccountTab, tabOfSection, type AccountTab } from "@/lib/account-tabs";
import { emailChangeMode, parentPhoneAutoLinkEnabled, signupPhoneAutoLinkEnabled } from "@/lib/auth/auth-config";
import { accountPhone, phoneToConfirm, phoneVerificationOn } from "@/lib/auth/phone-verification";
import { getAuthUser, getCurrentUser } from "@/lib/auth/session";
import { offersPrivateClassJoinTo, resolveAccountExperience } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { recordsOnFile, type RecordOnFile } from "@/lib/db/account";
import { accountOffersFor, accountTabsFor } from "@/lib/db/account-tabs";
import { prisma } from "@/lib/db/client";
import { asksAboutChildren } from "@/lib/db/parents";
import { alsoStudiesState } from "@/lib/db/phone-questions";
import { formatDate } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { HubShell } from "@/components/shell/hub-shell";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import type { ShellUser } from "@/components/shell/app-shell";
import { redirect } from "@/lib/i18n/navigation";
import { ACCOUNT_HUB_HINT, SHELL_EXPERIENCES, type AccountOrigin } from "@/lib/routes";
import { displayInitials, displayName, localDisplayName } from "@/lib/person-name";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Account");
  return { title: t("title") };
}

/**
 * Account settings (F2) — every signed-in person, every role, one route,
 * rendered inside the shell they came from (`?from=`, re-checked by
 * `resolveAccountExperience`). Reads and writes only the caller's own `User`;
 * each branch's record of them is shown read-only (rule 4).
 *
 * **In tabs since BUG9** (note 44, D-BUG9-6; lib/account-tabs.ts): `?tab=` says
 * which, only the tabs this person has are listed, and only the open one is read
 * from the database. One that is not theirs goes to Profile.
 */
export default async function AccountPage({ searchParams }: PageProps<"/[locale]/account">) {
  const locale = await getLocale();
  const { from, tab } = await searchParams;
  const experience = await resolveAccountExperience(typeof from === "string" ? from : undefined);
  const user = await getCurrentUser();
  // resolveAccountExperience already redirected a signed-out visitor.
  if (!user) return null;

  // The address keeps what it was opened with: the shell is worked out again on every tab.
  const origins: readonly AccountOrigin[] = [...SHELL_EXPERIENCES, ACCOUNT_HUB_HINT];
  const origin = origins.find((each) => each === from);
  const tabs = await accountTabsFor(prisma, user);
  const active = openAccountTab(tab, tabs);
  if (active === null) return redirect({ href: accountTabPath("profile", { from: origin }), locale });

  const [frame, t, offers] = await Promise.all([
    experience === ACCOUNT_HUB_HINT ? null : shellFrameFor(experience),
    getTranslations("Account"),
    accountOffersFor(prisma, user),
  ]);

  const body = (
      // `dense` (docs/04 §15): the page's controls may be 40px from md.
      <div className="dense flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("description")} />
        <AccountTabs tabs={tabs} offers={offers} active={active} from={origin} />
        {/* Keyed: a tab opens as it is saved, never with what another one held. */}
        <ResultsRegion key={active} className="flex flex-col gap-6">
          <OpenTab tab={active} tabs={tabs} user={user} />
        </ResultsRegion>
      </div>
  );

  // U1: from the branch hub there is no branch, so a neutral shell — no sidebar.
  if (!frame) {
    const hubUser: ShellUser = {
      id: user.id,
      name: displayName(user, locale),
      email: user.email,
      initials: displayInitials(user, locale),
      roleKey: "",
    };
    return (
      <HubShell userId={user.id} user={hubUser} unreadNotifications={await unreadNotificationCount(user.id)}>
        {body}
      </HubShell>
    );
  }

  return <AppShell {...frame.props}>{body}</AppShell>;
}

/** The sections of one tab (`ACCOUNT_SECTIONS` names their anchors). */
async function OpenTab({ tab, tabs, user }: { tab: AccountTab; tabs: readonly AccountTab[]; user: User }) {
  // W10 (D-W43), Z3 (D-Z03 item 1): "Join a private class" — students and parents only.
  const privateClass = tabOfSection("private-classes", tabs) === tab && (await offersPrivateClassJoinTo(user)) ? <PrivateClassSection /> : null;

  switch (tab) {
    case "profile":
      return (
        <>
          <ProfileSection user={user} />
          {/* GO3 (D-GO3): whose records a branch wrote this account's number on. */}
          <PhoneRecordsSection user={user} />
        </>
      );
    case "security":
      return <SecuritySection user={user} />;
    case "family":
      return (
        <>
          <FamilySection user={user} />
          {privateClass}
        </>
      );
    case "study":
      return (
        <>
          <StudyDetailsSection user={user} />
          {privateClass}
        </>
      );
    case "teacher":
      // Two short sections: side by side from lg.
      return (
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start [&>*]:min-w-0 [&>*]:flex-1">
          {/* AA4 (T35): the teacher's default subject. */}
          <DefaultSubjectSection user={user} />
          <TeacherHistorySection user={user} />
        </div>
      );
    case "assistants":
      return <AssistantSection user={user} />;
    case "signature":
      // AA7 (T29): a staff member's own signature, per branch.
      return <SignatureSection user={user} />;
    case "premium":
      return <PremiumSection user={user} />;
    case "app":
      return (
        <>
          <HomeScreenSection />
          <LegalSection user={user} />
        </>
      );
  }
}

/** Account → Profile: the person's own details, where sign-in lands, and each branch's record of them. */
async function ProfileSection({ user }: AccountSectionProps) {
  const locale = await getLocale();
  const [t, tOnFile, tRoles, records, experiences, alsoStudies, asksIfChild] = await Promise.all([
    getTranslations("Account"),
    getTranslations("Account.onFile"),
    getTranslations("Roles"),
    recordsOnFile(prisma, user.id),
    // Y3 (D-Y03): the switcher's own list — present only with two or more experiences.
    shellExperiences(user.id, null),
    // GO3 (D-GO3-8): "off" is a parent who is not asked about student records.
    alsoStudiesState(prisma, user),
    parentPhoneAutoLinkEnabled() ? asksAboutChildren(prisma, user.id) : false,
  ]);
  const defaultRow = experiences?.defaultKey
    ? experiences.groups.flatMap((group) => group.rows).find((row) => row.key === experiences.defaultKey)
    : undefined;

  return (
    <PageSection title={t("profileSection")} description={t("profileSectionDescription")}>
      {/* Y4 (docs/04 §15): the profile card takes two thirds from xl; the default
          view and each branch's record stack in the third beside it, so a record
          never starts a new row under a tall card. Below xl they sit under it,
          as many across as fit. */}
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <AccountProfileForm
          className="xl:col-span-2"
          firstName={user.firstName}
          lastName={user.lastName}
          firstNameAr={user.firstNameAr ?? ""}
          lastNameAr={user.lastNameAr ?? ""}
          phone={accountPhone(user) ?? ""}
          // GO2 (D-GO2): said only where phones are verified, and only for an account that has one.
          phoneState={phoneVerificationOn() && accountPhone(user) ? (phoneToConfirm(user) ? "unconfirmed" : "confirmed") : null}
          asksAboutRecords={signupPhoneAutoLinkEnabled() && alsoStudies !== "off"}
          asksAboutChildren={asksIfChild}
          preferredLocale={user.locale === "en" ? "en" : "ar"}
        />

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-4 xl:grid-cols-1">
        {/* Y3 (D-Y03): where sign-in lands. Changed in the role switcher, which "Change" opens. */}
        {experiences ? (
          <Card size="sm">
            <CardContent className="flex flex-col gap-3">
              <div className="min-w-0">
                <p className="text-sm">
                  <span className="font-medium">{t("defaultView.label")}</span>{" "}
                  <span>{defaultRow ? defaultRow.title : t("defaultView.none")}</span>
                  {defaultRow?.subtitle ? <span className="text-text-muted"> · {defaultRow.subtitle}</span> : null}
                </p>
                <p className="mt-1 text-xs text-text-muted">{t("defaultView.hint")}</p>
              </div>
              <OpenRoleSwitcherButton className="self-start">{t("defaultView.change")}</OpenRoleSwitcherButton>
            </CardContent>
          </Card>
        ) : null}

        {records.length === 0 ? (
          <p className="col-span-full text-sm text-text-muted">{tOnFile("empty")}</p>
        ) : (
          <ul className="contents">
            {records.map((record) => (
              <li key={`${record.kind}-${record.id}`} className="min-w-0">
                <RecordCard
                  record={record}
                  title={tOnFile("title", { branch: branchName({ name: record.centerName, nameEn: record.centerNameEn }, locale) })}
                  labels={{
                    role: tOnFile("role"),
                    name: tOnFile("name"),
                    phone: tOnFile("phone"),
                    askBranch: tOnFile("askBranch"),
                  }}
                  roleLabel={tRoles(record.role)}
                  name={localDisplayName(record, user, locale)}
                />
              </li>
            ))}
          </ul>
        )}
        </div>
      </div>
    </PageSection>
  );
}

/** Account → Security: the email, the password and the other devices. */
async function SecuritySection({ user }: AccountSectionProps) {
  const [t, authUser] = await Promise.all([getTranslations("Account"), getAuthUser()]);
  const pendingEmail = authUser?.new_email && authUser.new_email !== authUser.email ? authUser.new_email : null;

  return (
    <PageSection id="security" title={t("securitySection")} description={t("securitySectionDescription")}>
      {/* Two columns: Password is about as tall as Email and Other devices together,
          so those two stack beside it and the bottoms line up. Below lg it is one
          column in the order Email, Password, Other devices. */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="contents lg:flex lg:flex-col lg:gap-4">
          <AccountEmailForm
            currentEmail={authUser?.email ?? user.email}
            pendingEmail={pendingEmail}
            mode={emailChangeMode()}
          />
          {/* Y2 (D-Y02): every other session ends on its next click; this one stays. */}
          <div className="flex min-w-0 flex-1 flex-col max-lg:order-last [&>*]:flex-1">
            <AccountSessionsCard />
          </div>
        </div>
        <AccountPasswordForm />
      </div>
    </PageSection>
  );
}

/** Account → App: KayEdu on this device's home screen (BUG9, note 43). */
async function HomeScreenSection() {
  const tHome = await getTranslations("Account.homeScreen");
  return (
    <PageSection id="home-screen" title={tHome("title")} description={tHome("description")}>
      <HomeScreenCard />
    </PageSection>
  );
}

/** GO1: the two texts, and the version this person agreed to. */
async function LegalSection({ user }: AccountSectionProps) {
  const [t, locale] = await Promise.all([getTranslations("Account"), getLocale()]);
  return (
    <PageSection
      id="legal"
      title={t("legal.title")}
      description={
        user.termsVersion && user.termsAcceptedAt
          ? t("legal.agreed", { version: user.termsVersion, date: formatDate(user.termsAcceptedAt, locale) })
          : t("legal.notAgreed")
      }
    >
      <LegalLinks className="-ms-3 justify-start" />
    </PageSection>
  );
}

/** One branch's record of this person — read-only; the branch owns it (rule 4). */
function RecordCard({
  record,
  title,
  labels,
  roleLabel,
  name,
}: {
  record: RecordOnFile;
  title: string;
  labels: { role: string; name: string; phone: string; askBranch: string };
  roleLabel: string;
  name: string;
}) {
  return (
    <Card size="sm" className="@container h-full">
      <CardHeader>
        <CardTitle as="h3">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex flex-col gap-0.5 @xs:flex-row @xs:gap-3">
            <dt className="text-xs font-medium text-text-secondary @xs:w-20 @xs:shrink-0">{labels.role}</dt>
            <dd className="text-text-primary">{roleLabel}</dd>
          </div>
          <div className="flex flex-col gap-0.5 @xs:flex-row @xs:gap-3">
            <dt className="text-xs font-medium text-text-secondary @xs:w-20 @xs:shrink-0">{labels.name}</dt>
            <dd className="min-w-0 break-words text-text-primary">{name}</dd>
          </div>
          <div className="flex flex-col gap-0.5 @xs:flex-row @xs:gap-3">
            <dt className="text-xs font-medium text-text-secondary @xs:w-20 @xs:shrink-0">{labels.phone}</dt>
            <dd className="text-text-primary">{record.phone ? <Ltr>{formatPhone(record.phone)}</Ltr> : "—"}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-text-muted">{labels.askBranch}</p>
      </CardContent>
    </Card>
  );
}
