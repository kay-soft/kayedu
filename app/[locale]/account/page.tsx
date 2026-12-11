import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import {
  AccountEmailForm,
  AccountPasswordForm,
  AccountProfileForm,
  AccountSessionsCard,
} from "@/app/[locale]/account/account-forms";
import {
  AssistantSection,
  FamilySection,
  PremiumSection,
  PrivateClassSection,
  StudyDetailsSection,
  TeacherHistorySection,
} from "@/app/[locale]/account/extension-points";
import { Ltr } from "@/components/shared/ltr";
import { AppShell } from "@/components/shell/app-shell";
import { shellFrameFor } from "@/components/shell/experience-frame";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { OpenRoleSwitcherButton } from "@/components/shell/open-role-switcher-button";
import { PageHeader } from "@/components/shared/page-header";
import { PageSection } from "@/components/shared/page-section";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { emailChangeMode } from "@/lib/auth/auth-config";
import { getAuthUser, getCurrentUser } from "@/lib/auth/session";
import { offersPrivateClassJoinTo, resolveAccountExperience } from "@/lib/auth/tenant";
import { recordsOnFile, type RecordOnFile } from "@/lib/db/account";
import { prisma } from "@/lib/db/client";
import { formatPhone } from "@/lib/phone";
import { HubShell } from "@/components/shell/hub-shell";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import type { ShellUser } from "@/components/shell/app-shell";
import { ACCOUNT_HUB_HINT } from "@/lib/routes";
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
 */
export default async function AccountPage({ searchParams }: PageProps<"/[locale]/account">) {
  const locale = await getLocale();
  const { from } = await searchParams;
  const experience = await resolveAccountExperience(typeof from === "string" ? from : undefined);
  const [frame, user, authUser] = await Promise.all([
    experience === ACCOUNT_HUB_HINT ? null : shellFrameFor(experience),
    getCurrentUser(),
    getAuthUser(),
  ]);
  // resolveAccountExperience already redirected a signed-out visitor.
  if (!user) return null;

  const [t, tOnFile, tRoles, records, experiences, joinsPrivateClass] = await Promise.all([
    getTranslations("Account"),
    getTranslations("Account.onFile"),
    getTranslations("Roles"),
    recordsOnFile(prisma, user.id),
    // Y3 (D-Y03): the switcher's own list — present only with two or more experiences.
    shellExperiences(user.id, null),
    // Z3 (D-Z03 item 1): who is offered "Join a private class".
    offersPrivateClassJoinTo(user),
  ]);
  const defaultRow = experiences?.defaultKey
    ? experiences.groups.flatMap((group) => group.rows).find((row) => row.key === experiences.defaultKey)
    : undefined;
  const pendingEmail = authUser?.new_email && authUser.new_email !== authUser.email ? authUser.new_email : null;

  const body = (
      // `dense` (docs/04 §15): the page's controls may be 40px from md.
      <div className="dense flex flex-col gap-6">
        <PageHeader title={t("title")} description={t("description")} />

        <PageSection title={t("profileSection")} description={t("profileSectionDescription")}>
          {/* Y4 (docs/04 §15): a grid of cards — 2 columns from lg, 3 from xl where
              the cards are small. The profile card takes two of them; the default
              view and each branch's record fill the rest. */}
          <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <AccountProfileForm
              className="lg:col-span-2"
              firstName={user.firstName}
              lastName={user.lastName}
              firstNameAr={user.firstNameAr ?? ""}
              lastNameAr={user.lastNameAr ?? ""}
              phone={user.phone ?? ""}
              preferredLocale={user.locale === "en" ? "en" : "ar"}
            />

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
              <p className="text-sm text-text-muted lg:col-span-2 xl:col-span-3">{tOnFile("empty")}</p>
            ) : (
              <ul className="contents">
                {records.map((record) => (
                  <li key={`${record.kind}-${record.id}`} className="min-w-0">
                    <RecordCard
                      record={record}
                      title={tOnFile("title", { branch: record.centerName })}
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
        </PageSection>

        {/* Z15 (D-Z15): the small sections (assistant roles, private class, study, family, teacher history, premium) flow in
            columns — 2 from lg, 3 from xl — instead of a stack of half-width cards with the right of the page blank. Each
            renders nothing for an account it does not apply to, so the columns only hold what is there. */}
        <div className="lg:columns-2 lg:gap-6 xl:columns-3 [&>*]:mb-6 [&>*]:break-inside-avoid">
          {/* W7a (D-W36): the assistant roles sit with the roles above — every account. */}
          <AssistantSection user={user} />
          {/* W10 (D-W43), Z3 (D-Z03 item 1): "Join a private class" — students and parents only. */}
          {joinsPrivateClass ? <PrivateClassSection /> : null}

          {/* Extension points (F4 Study details, F3 Family) — each renders nothing for an account it does not apply to. */}
          <StudyDetailsSection user={user} />
          <FamilySection user={user} />
          <TeacherHistorySection user={user} />
          {/* W6 (D-W35): every account — premium belongs to the person, not a branch. */}
          <PremiumSection user={user} />
        </div>

        <PageSection title={t("securitySection")} description={t("securitySectionDescription")}>
          <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <AccountEmailForm
              currentEmail={authUser?.email ?? user.email}
              pendingEmail={pendingEmail}
              mode={emailChangeMode()}
            />
            <AccountPasswordForm />
            {/* Y2 (D-Y02): every other session ends on its next click; this one stays. */}
            <AccountSessionsCard />
          </div>
        </PageSection>
      </div>
  );

  // U1: from the branch hub there is no branch, so a neutral shell — no sidebar.
  if (!frame) {
    const hubUser: ShellUser = {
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
