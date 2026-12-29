import { getLocale, getTranslations } from "next-intl/server";

import { RegisterForm } from "@/app/[locale]/(auth)/register/register-form";
import { LegalLinks } from "@/components/legal/legal-links";
import { AboutKayEduLink } from "@/components/shared/about-kayedu-link";
import { AuthCard } from "@/components/shared/auth-card";
import { FormMessage } from "@/components/shared/form-message";
import { PlansLinks } from "@/components/shared/plans-links";
import { branchName } from "@/lib/branch-name";
import { parentPhoneAutoLinkEnabled, signupPhoneAutoLinkEnabled } from "@/lib/auth/auth-config";
import { phoneVerificationOn } from "@/lib/auth/phone-verification";
import { turnstileSiteKey } from "@/lib/auth/turnstile";
import { catalogLabel } from "@/lib/catalog";
import { listCatalogSubjects } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { invitationByToken } from "@/lib/db/platform";
import { invitationProblem } from "@/lib/db/staff-membership";
import { ROUTES, safeNextPath } from "@/lib/routes";

/**
 * Sign-up. Y3 (D-Y03): opened from a staff invitation (`?invite=<token>`),
 * the "I'm joining as" cards are replaced by the invitation itself — "You're
 * joining <branch> as <role>" — with its email prefilled and read-only, and
 * the invitation is accepted in the same flow. An invitation that no longer
 * works shows today's message above the normal form. The token is only
 * looked up here; `signUpAction` checks it again.
 */
export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string; invite?: string }>;
}) {
  const { next, email, invite } = await searchParams;
  const t = await getTranslations("Auth.register");
  const locale = await getLocale();
  const tErrors = await getTranslations("Auth.errors");
  const safeNext = safeNextPath(next) ?? undefined;
  // A parent who followed a join link has said which one they are already.
  const defaultIntent = safeNext?.includes(ROUTES.familyJoin) ? "PARENT" : null;

  const token = typeof invite === "string" && invite.length >= 16 && invite.length <= 128 ? invite : null;
  const invitation = token ? await invitationByToken(prisma, token) : null;
  const problem = token ? invitationProblem(invitation) : null;
  const joining =
    token && invitation && !problem
      ? { token, email: invitation.email, branch: branchName(invitation.center, locale), role: invitation.role }
      : null;

  // AA4 (T35): the catalog's subjects — public reference data, names only.
  const subjects = joining
    ? []
    : (await listCatalogSubjects(prisma))
        .map((subject) => ({ value: subject.id, label: catalogLabel(locale, subject) }))
        .sort((a, b) => a.label.localeCompare(b.label, locale));

  return (
    <>
      <AuthCard title={t("title")} description={joining ? t("inviteSubtitle") : t("subtitle")}>
        {token && problem ? (
          <div className="mb-4">
            <FormMessage tone="warning">{tErrors(problem)}</FormMessage>
          </div>
        ) : null}
        <RegisterForm
          next={joining ? undefined : safeNext}
          defaultEmail={joining ? undefined : email}
          defaultIntent={defaultIntent}
          subjects={subjects}
          invite={joining ?? undefined}
          phoneLinks={signupPhoneAutoLinkEnabled()}
          childLinks={parentPhoneAutoLinkEnabled()}
          confirmsPhone={phoneVerificationOn()}
          turnstileKey={turnstileSiteKey()}
        />
      </AuthCard>
      {/* Z14 (D-Z14): an invited Owner already knows; everyone else may not. */}
      {joining ? null : <PlansLinks />}
      {joining ? null : <AboutKayEduLink />}
      <LegalLinks className={joining ? "mt-4" : undefined} />
    </>
  );
}
