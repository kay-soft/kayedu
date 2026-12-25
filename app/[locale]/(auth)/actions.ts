"use server";

import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { openRecordQuestions } from "@/lib/db/phone-questions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentUser, syncUserFromAuth } from "@/lib/auth/session";
import { accountRestriction, restrictedPath } from "@/lib/auth/account-status";
import { adoptTheme, leaveTheme } from "@/lib/auth/theme-cookie";
import { requireEmailConfirmation } from "@/lib/auth/auth-config";
import { phoneToConfirm, phoneVerificationOn } from "@/lib/auth/phone-verification";
import { TURNSTILE_FIELD, checkTurnstile } from "@/lib/auth/turnstile";
import { clientIp } from "@/lib/auth/request-ip";
import {
  clearActiveCenterId,
  clearLastExperienceCookie,
  getLastExperienceCookie,
  setActiveCenterId,
  setLastExperienceCookie,
  setTeacherBranchId,
} from "@/lib/auth/active-center";
import {
  lastExperienceOf,
  resolveLastExperience,
  rollupExperienceKey,
  staffExperienceKey,
} from "@/lib/auth/experiences";
import {
  getOwnerOrgGroups,
  getTeacherContexts,
  getUserCenterRelations,
  listExperiences,
  primaryRole,
  singleExperienceHome,
} from "@/lib/auth/tenant";
import { invitationByToken } from "@/lib/db/platform";
import { checkRateLimits } from "@/lib/rate-limit";
import { redirect } from "@/lib/i18n/navigation";
import { ROUTES, authConfirmUrl, confirmPhonePath, homePathForRole, phoneRecordsPath, safeNextPath } from "@/lib/routes";
import { fieldErrorsFrom } from "@/lib/validation/form";
import {
  acceptInvitationSchema,
  inviteSignUpSchema,
  localeSchema,
  phoneSignInSchema,
  setDefaultExperienceSchema,
  resendConfirmationSchema,
  selectCenterSchema,
  selectTeacherBranchSchema,
  signInSchema,
  signUpSchema,
  switchExperienceSchema,
} from "@/lib/validation/auth";
import type { Role, User } from "@prisma/client";
import { LEGAL } from "@/lib/legal";
import { logBestEffort } from "@/lib/log";
import { endSupportSession } from "@/lib/db/support-sessions";
import { accountByConfirmedPhone, phoneHeldByAccount } from "@/lib/db/account";
import { acceptInvitationFor, invitationProblem, type AcceptInvitationResult } from "@/lib/db/staff-membership";
import { clearStaleDefaultExperience, resolveDefaultExperience } from "@/lib/auth/default-experience";

export type AuthFormState = {
  /** Message key under `Auth.errors`. */
  error?: string;
  /** field name → message key under `Auth.errors`. */
  fieldErrors?: Record<string, string>;
  /**
   * `emailConfirmationRequired` — the sign-up (or sign-in) has no session yet:
   * show "check your email" with a resend action (SEC-2a). Also returned for
   * an email that already has an account, so the form never tells a stranger
   * which emails are registered (SEC-40). `resent` — the resend was accepted.
   */
  status?: "emailConfirmationRequired" | "resent";
  /** Echoed back for the "check your email" state's resend form. */
  email?: string;
  /**
   * Y3 (D-Y03): a staff invitation was just accepted. The client says "You're
   * now <role> at <branch>" and goes to `href` — a toast survives the client
   * navigation, so the sentence is shown where the person lands.
   */
  accepted?: { href: string; role: Role; branch: string };
};

/** `User.locale` when it is a locale this app speaks, else the form's (F2). */
function preferredLocale(user: User, fallback: "ar" | "en"): "ar" | "en" {
  const parsed = localeSchema.safeParse(user.locale);
  return parsed.success ? parsed.data : fallback;
}

function readLocale(formData: FormData): "ar" | "en" {
  const parsed = localeSchema.safeParse(formData.get("locale"));
  return parsed.success ? parsed.data : "en";
}

/**
 * Where a user lands after authenticating (U7): straight into their one
 * experience — a staff branch is made active, the teacher portal opens in All
 * branches — or the hub when they hold several (`singleExperienceHome`). With
 * none: the admin console, the parent portal, their own onboarding (F4) or the
 * empty hub, exactly as before.
 */
async function resolveLandingPath(user: User): Promise<string> {
  // Every sign-in starts the teacher portal in All branches.
  await setTeacherBranchId(null);
  // Y3 (D-Y03): the default view, while it still resolves through the list —
  // selected exactly as the switcher selects it. A key that no longer resolves
  // is ignored and cleared, and today's landing rules decide.
  if (user.defaultExperienceKey) {
    const entry = resolveDefaultExperience(user.defaultExperienceKey, await listExperiences(user.id));
    if (entry) {
      const selection = entry.centerId ?? (entry.kind === "rollup" ? entry.organizationId : undefined);
      if (selection) await setActiveCenterId(selection);
      await setLastExperienceCookie(lastExperienceOf(entry));
      return entry.href;
    }
    await clearStaleDefaultExperience(prisma, user.id, user.defaultExperienceKey);
  }
  const home = await singleExperienceHome(user);
  if (!home) return ROUTES.selectCenter;
  if (home.centerId) await setActiveCenterId(home.centerId);
  return home.href;
}

/** Signed in with instead of the email of a phone nobody confirmed: no account can have it, so the answer and the work are a wrong password's. */
const NO_SUCH_LOGIN = "no-account@phone.invalid";

/**
 * Sign-in, by email and password — or, while phones are verified (GO2, D-GO2),
 * by the phone **confirmed** on the account. An unknown or unconfirmed phone, a
 * wrong email and a wrong password all get one answer, and all ask Supabase.
 */
export async function signInAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const byPhone = phoneVerificationOn();
  const wrong: AuthFormState = { error: byPhone ? "invalidSignIn" : "invalidCredentials" };
  const parsed = (byPhone ? phoneSignInSchema : signInSchema).safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const { email: typed, password, locale, next } = parsed.data;
  const phone = typed.includes("@") ? null : typed;

  // SEC-27: per email and per client address, in the shared store, before
  // Supabase is ever asked — password spraying stops here, not at GoTrue's
  // per-IP limit (which sees Vercel's address for everyone).
  // GO2: a phone has its own count (lib/limits.ts says why).
  const allowed = await checkRateLimits([
    phone ? { name: "signInPerPhone", key: phone } : { name: "signInPerEmail", key: typed },
    { name: "signInPerIp", key: await clientIp() },
  ]);
  if (!allowed) return { error: "rateLimited" };
  // GO2: Turnstile. Cloudflare not answering never stops a sign-in — the limits above still hold.
  if ((await checkTurnstile(formData.get(TURNSTILE_FIELD), "sign_in")) === "failed") return { error: "botCheckFailed" };

  const email = phone ? ((await accountByConfirmedPhone(prisma, phone))?.email ?? NO_SUCH_LOGIN) : typed;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) return wrong;

  const identity = await syncUserFromAuth(data.user);
  if (identity.kind !== "user") {
    // No app user for this login (an unconfirmed email under
    // REQUIRE_EMAIL_CONFIRMATION, or an email held elsewhere): no session.
    await supabase.auth.signOut();
    return identity.kind === "unconfirmed" ? { status: "emailConfirmationRequired", email } : wrong;
  }

  // Y19 (D-Y19): a banned account's sign-in succeeds only to show "Your
  // account is suspended"; a temporary password lands on the forced change.
  const restriction = accountRestriction(identity.user);
  if (restriction) {
    redirect({ href: restrictedPath(restriction), locale: preferredLocale(identity.user, locale) });
    return {};
  }
  // AA3 (D-AA3-8): light or dark comes with the person.
  await adoptTheme(identity.user);

  const target = safeNextPath(next) ?? (await resolveLandingPath(identity.user));

  // F2: a signed-in person lands in their preferred language (User.locale,
  // set on Account settings), not whichever page the form happened to be on.
  redirect({ href: target, locale: preferredLocale(identity.user, locale) });
  return {};
}

export async function signUpAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  // Y3 (D-Y03): a sign-up from an invitation link carries the token and no
  // "I'm joining as" — the invitation says what they are joining as.
  const fields = Object.fromEntries(formData);
  const fromInvite = typeof fields.invite === "string" && fields.invite.length > 0;
  const parsed = fromInvite ? inviteSignUpSchema.safeParse(fields) : signUpSchema.safeParse(fields);
  if (!parsed.success) {
    return { fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const { firstName, lastName, firstNameAr, lastNameAr, phone, email, password, locale, next } = parsed.data;
  const invite = "invite" in parsed.data ? parsed.data.invite : null;
  const signupIntent = "signupIntent" in parsed.data ? parsed.data.signupIntent : undefined;
  // AA4 (T35): only a teacher's sign-up carries one.
  const defaultSubjectId =
    "defaultSubjectId" in parsed.data && signupIntent === "TEACHER" ? parsed.data.defaultSubjectId : undefined;
  // GO1 (D-GO1-6): only a student's sign-up carries the answer.
  const under15 = "under15" in parsed.data && signupIntent === "STUDENT" ? parsed.data.under15 === "yes" : undefined;

  if (invite) {
    // The invitation is bound to its email (D-01): the field is read-only on
    // the page, and refused here when it was changed anyway. An invitation
    // that stopped working since the page loaded says why.
    const invitation = await invitationByToken(prisma, invite);
    const problem = invitationProblem(invitation);
    if (!invitation || problem) return { error: problem ?? "inviteNotFound" };
    if (invitation.email.toLowerCase() !== email) return { fieldErrors: { email: "inviteEmailMismatch" } };
  }

  const allowed = await checkRateLimits([
    { name: "signUpPerIp", key: await clientIp() },
    { name: "signUpPerEmail", key: email },
  ]);
  if (!allowed) return { error: "rateLimited" };
  // GO2: Turnstile. A new account can wait until Cloudflare answers.
  const bot = await checkTurnstile(formData.get(TURNSTILE_FIELD), "sign_up");
  if (bot !== "ok") return { error: bot === "failed" ? "botCheckFailed" : "botCheckUnavailable" };

  // Z13 (D-Z13, the founder's decision — reverses D-02 (a)): the phone is the
  // account's, and unique. One another account already holds is refused here
  // ("sign in instead"); one a branch's record holds is what "is this you?"
  // is asked about (GO3, lib/db/phone-questions.ts). GO2 (D-GO2): while phones
  // are verified, only one another account confirmed — a number someone merely
  // typed is accepted here, and moves to whoever confirms it.
  if (await phoneHeldByAccount(prisma, phone)) return { fieldErrors: { phone: "phoneHasAccount" } };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // From an invitation, the confirmation link comes back to it, signed in:
      // the invite page then accepts it on load (Y3). GO2: any other one opens
      // "Confirm your phone", which goes on by itself when there is nothing to confirm.
      emailRedirectTo: authConfirmUrl(locale, invite ? ROUTES.invite(invite) : phoneVerificationOn() ? ROUTES.confirmPhone : undefined),
      // `signup_intent` (F4) rides in the metadata so it survives the
      // confirm-email round trip; `resolveAppIdentity` stores it on the new
      // User. It routes onboarding and authorises nothing.
      // Z12 (D-Z12): the name in English and in Arabic, both typed on the form.
      data: {
        first_name: firstName,
        last_name: lastName,
        first_name_ar: firstNameAr,
        last_name_ar: lastNameAr,
        // Z13: the account's phone — written to User.phone on first sight.
        phone,
        locale,
        signup_intent: signupIntent,
        // AA4: stored on the account at first sight, if it is still on offer.
        default_subject: defaultSubjectId,
        // GO1 (D-GO1-4): the schema refused an unticked box; the version is the
        // server's, never the form's. Both are stored at first sight.
        terms_version: LEGAL.version,
        under_15: under15,
      },
    },
  });

  if (error || !data.user) {
    return { error: "signUpFailed" };
  }

  // No session: Supabase wants the email confirmed first. The same answer is
  // given when the email already has an account (Supabase then returns a user
  // with no identities) — the form never confirms which emails exist.
  if (!data.session) {
    return { status: "emailConfirmationRequired", email };
  }

  // A person a branch registered with this email is this account from now on
  // (D-Z13) — linked here, in one transaction. By phone she is asked (GO3).
  const identity = await syncUserFromAuth(data.user);
  if (identity.kind !== "user") {
    await supabase.auth.signOut();
    return identity.kind === "unconfirmed"
      ? { status: "emailConfirmationRequired", email }
      : { error: "signUpFailed" };
  }

  // AA3 (D-AA3-8): a pick made on the sign-up page is the account's from now on.
  await adoptTheme(identity.user);

  // F3 (OD-6 decided): a sign-up never originates parent access — a parent
  // links with a one-time code at `/family/join` (lib/db/parents.ts).

  // Y3 (D-Y03): the invitation is accepted in the same flow, through the one
  // accept path (email-bound, single use). A refusal goes to the invite page,
  // which says why; the account itself stands.
  if (invite) {
    const result = await acceptInvitationFor(prisma, identity.user, invite, {
      requireEmailConfirmation: requireEmailConfirmation(),
    });
    if (result.ok) return landInAcceptedBranch(result, locale, identity.user);
    redirect({ href: ROUTES.invite(invite), locale });
    return {};
  }

  // Without a `next` the root decides where she lands after a first step: one of them may give her a centre.
  const target = safeNextPath(next);
  const step = await firstStep(identity.user, target ?? "/");
  redirect({ href: step ?? target ?? (await resolveLandingPath(identity.user)), locale });
  return {};
}

/**
 * What a new account is asked on the way to `href`, or null; it can be skipped
 * there. GO2 (D-GO2): "Confirm your phone", while it has a number to prove — the
 * questions follow the code (`confirmPhoneAction`). GO3 (D-GO3-2): with nothing
 * to prove (verification off), "Is this you?" at once — or a parent's "Is this
 * your child?" (GO3B).
 */
async function firstStep(user: User, href: string): Promise<string | null> {
  if (phoneToConfirm(user)) return confirmPhonePath(href);
  return (await openRecordQuestions(prisma, user.id)).length > 0 ? phoneRecordsPath(href) : null;
}

/**
 * After an accepted invitation (Y3): the branch is made active, the hub's
 * "Last used" names it, and the client is told where to go and what to say.
 */
async function landInAcceptedBranch(result: Extract<AcceptInvitationResult, { ok: true }>, locale: string, user: User): Promise<AuthFormState> {
  await setActiveCenterId(result.centerId);
  await setLastExperienceCookie({ key: staffExperienceKey(result.centerId), centerId: result.centerId });
  const home = homePathForRole(result.role);
  return { accepted: { href: (await firstStep(user, home)) ?? home, role: result.role, branch: branchName({ name: result.centerName, nameEn: result.centerNameEn }, locale) } };
}

/**
 * "Send the confirmation email again" (SEC-2a). Rate-limited per email and per
 * client address, and always answers the same way, so it reveals nothing
 * about which emails have accounts.
 */
export async function resendConfirmationAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = resendConfirmationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsFrom(parsed.error) };
  const { email, locale } = parsed.data;

  const allowed = await checkRateLimits([
    { name: "resendPerIp", key: await clientIp() },
    { name: "resendPerEmail", key: email },
  ]);
  if (!allowed) return { status: "emailConfirmationRequired", email, error: "rateLimited" };

  const supabase = await createSupabaseServerClient();
  await supabase.auth
    .resend({ type: "signup", email, options: { emailRedirectTo: authConfirmUrl(locale) } })
    .catch(logBestEffort("confirmation email resend"));

  return { status: "resent", email };
}

export async function signOutAction(formData: FormData): Promise<void> {
  const locale = readLocale(formData);

  // Y20 (D-Y20): signing out ends a platform admin's support session — before
  // the session goes, while the account is still known. Best effort: a
  // failure never keeps anyone signed in (the session runs out at its end).
  const user = await getCurrentUser();
  if (user?.isPlatformAdmin) {
    await endSupportSession(prisma, { actorUserId: user.id, reason: "SIGN_OUT" }).catch(logBestEffort("support.end.signOut"));
  }

  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  await clearActiveCenterId();
  await setTeacherBranchId(null);
  await leaveTheme();

  // Y3: "Sign out and continue" on an invitation signed in as another email
  // comes back to it after the next sign-in (a same-origin path only).
  const raw = formData.get("next");
  const next = typeof raw === "string" ? safeNextPath(raw) : null;
  redirect({ href: next ? `${ROUTES.login}?next=${encodeURIComponent(next)}` : ROUTES.login, locale });
}

/** Teacher pages a switch may land back on — a detail page's row may not be in the new scope. */
const TEACHER_SWITCH_TARGETS: string[] = [
  ROUTES.teacherDashboard,
  ROUTES.teacherCalendar,
  ROUTES.teacherSessions,
  ROUTES.teacherStudents,
  ROUTES.teacherClasses,
  ROUTES.teacherApprovals,
  ROUTES.teacherSettlements,
];

/**
 * The teacher portal's switcher (U7): All branches (an empty `branchId`) or
 * one branch. The id is never trusted — it must be a branch where this user
 * holds an active TEACHER role (`getTeacherContexts`), else the choice falls
 * back to All branches. It writes only the teacher portal's own cookie; the
 * staff experience's `kayedu_center` is untouched. Lands back on the same
 * list page (a detail page's row may be out of the new scope: its list).
 */
export async function selectTeacherBranchAction(formData: FormData): Promise<void> {
  const parsed = selectTeacherBranchSchema.safeParse(Object.fromEntries(formData));
  const locale = readLocale(formData);
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return;
  }

  const contexts = parsed.success && parsed.data.branchId ? await getTeacherContexts(user.id) : [];
  const branch = contexts.find((ctx) => ctx.center.id === parsed.data?.branchId);
  await setTeacherBranchId(branch ? branch.center.id : null);

  const next = parsed.success ? safeNextPath(parsed.data.next) : null;
  const target = TEACHER_SWITCH_TARGETS.find((path) => next === path || next?.startsWith(`${path}/`));
  redirect({ href: target ?? ROUTES.teacherDashboard, locale });
}

export async function selectCenterAction(formData: FormData): Promise<void> {
  const parsed = selectCenterSchema.safeParse(Object.fromEntries(formData));
  const locale = readLocale(formData);

  if (!parsed.success) {
    redirect({ href: ROUTES.selectCenter, locale });
    return;
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return;
  }

  // Never trust a client-sent id blindly — it must resolve to one of the
  // user's own branches, or (M11) one of their own multi-branch
  // organizations. One cookie value, two things it can name; this mirrors
  // the exact same resolution `getTenantContext()` does on every later
  // request (lib/auth/active-center.ts).
  const relations = await getUserCenterRelations(user.id);
  const relation = relations.find(
    (item) => item.center.id === parsed.data.selectionId,
  );
  if (relation) {
    await setActiveCenterId(relation.center.id);
    await rememberExperience(user.id, staffExperienceKey(relation.center.id));
    // T6: a pick from the pick-a-branch screen returns to the page it was on;
    // that page still runs its own gate at the chosen branch.
    redirect({ href: safeNextPath(parsed.data.next) ?? homePathForRole(primaryRole(relation)), locale });
    return;
  }

  const orgGroups = await getOwnerOrgGroups(user.id);
  const group = orgGroups.find(
    (item) => item.organizationId === parsed.data.selectionId,
  );
  if (group) {
    const representative = relations.find(
      (item) => item.center.id === group.branches[0].id,
    );
    if (representative) {
      await setActiveCenterId(group.organizationId);
      await rememberExperience(user.id, rollupExperienceKey(group.organizationId));
      redirect({ href: homePathForRole(primaryRole(representative)), locale });
      return;
    }
  }

  redirect({ href: `${ROUTES.selectCenter}?switch=1`, locale });
}

/**
 * A switch made with the branch switcher is a switch of experience too (D-W34):
 * the hub's "Last used" follows it. A branch held only as a teacher or a student
 * is no staff entry, so it records nothing.
 */
async function rememberExperience(userId: string, key: string): Promise<void> {
  const entry = (await listExperiences(userId)).find((item) => item.key === key);
  if (entry) await setLastExperienceCookie(lastExperienceOf(entry));
}

/**
 * The role switcher and the hub (W5, D-W13, D-W34): go to one experience's real
 * landing page. The key is **looked up in the person's current list**, never
 * trusted, and only then runs the existing selector for it: `kayedu_center` for
 * a staff branch or Whole Management, All branches for the teacher portal (the
 * list says "All branches", so it must be true). It lands on `entry.href`, which
 * carries no query, so nothing of the old page follows. The target route's own
 * gate still re-checks access. No audit row and no new permission: a switch
 * changes no data and grants nothing.
 */
export async function switchExperienceAction(formData: FormData): Promise<void> {
  const parsed = switchExperienceSchema.safeParse(Object.fromEntries(formData));
  const locale = readLocale(formData);
  if (!parsed.success) {
    redirect({ href: `${ROUTES.selectCenter}?switch=1`, locale });
    return;
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: ROUTES.login, locale });
    return;
  }

  const entry = (await listExperiences(user.id)).find((item) => item.key === parsed.data.key);
  if (!entry) {
    // Access lost since the list was rendered: back to what is still theirs.
    await clearLastExperienceCookie();
    redirect({ href: `${ROUTES.selectCenter}?switch=1`, locale });
    return;
  }

  const selection = entry.centerId ?? (entry.kind === "rollup" ? entry.organizationId : undefined);
  if (selection) await setActiveCenterId(selection);
  if (entry.kind === "teacher") await setTeacherBranchId(null);
  await setLastExperienceCookie(lastExperienceOf(entry));

  redirect({ href: entry.href, locale });
}

/**
 * Clears a remembered experience the hub found stale (D-W34). A Server Component
 * cannot delete a cookie, so the hub asks for this from the browser. It decides
 * again here, against the current list, so a value that became valid is kept.
 */
export async function forgetStaleExperienceAction(): Promise<{ cleared: boolean }> {
  const user = await getCurrentUser();
  if (!user) return { cleared: false };
  const { stale } = resolveLastExperience(await getLastExperienceCookie(), await listExperiences(user.id));
  if (stale) await clearLastExperienceCookie();
  return { cleared: stale };
}

/**
 * The invite page's accept (Y3, D-Y03): posted by the page **from the client,
 * once it has loaded** — never a side effect of rendering the GET, so a link
 * scanner or a prefetch accepts nothing. The rules (email-bound, single use,
 * claimed before the membership, audited) are `acceptInvitationFor`'s, the
 * same path a sign-up from the link takes.
 */
export async function acceptInvitationAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = acceptInvitationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: "invalidToken" };
  }
  const { token, locale } = parsed.data;

  const user = await getCurrentUser();
  if (!user) {
    redirect({
      href: `${ROUTES.login}?next=${encodeURIComponent(ROUTES.invite(token))}`,
      locale,
    });
    return {};
  }

  const result = await acceptInvitationFor(prisma, user, token, {
    requireEmailConfirmation: requireEmailConfirmation(),
  });
  if (!result.ok) return { error: result.error };
  return landInAcceptedBranch(result, locale, user);
}

// ── The default view (Y3, D-Y03) ─────────────────────────────────────────────

export type DefaultExperienceState = { ok?: boolean; defaultKey?: string | null; error?: "notFound" };

/**
 * "Set as default" / "Remove default" in the role switcher. The key is looked
 * up in the person's **current** list before it is stored, so only an
 * experience they hold can become their default; it is their own preference,
 * on their own row, and grants nothing (no audit, no permission). Removing
 * needs no lookup.
 */
export async function setDefaultExperienceAction(formData: FormData): Promise<DefaultExperienceState> {
  const parsed = setDefaultExperienceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "notFound" };
  const user = await getCurrentUser();
  if (!user) return { error: "notFound" };

  const choice = parsed.data;
  if (choice.intent === "clear") {
    await prisma.user.update({ where: { id: user.id }, data: { defaultExperienceKey: null } });
    return { ok: true, defaultKey: null };
  }
  const entry = (await listExperiences(user.id)).find((item) => item.key === choice.key);
  if (!entry) return { error: "notFound" };
  await prisma.user.update({ where: { id: user.id }, data: { defaultExperienceKey: entry.key } });
  return { ok: true, defaultKey: entry.key };
}
