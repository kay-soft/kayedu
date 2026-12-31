import type { SignupIntent } from "@prisma/client";
import { cache } from "react";
import { getLocale } from "next-intl/server";
import type {
  Center,
  CenterSettings,
  Membership,
  StudentProfile,
  User,
} from "@prisma/client";
import { branchName } from "@/lib/branch-name";
import { prisma } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth/session";
import { getActiveCenterId } from "@/lib/auth/active-center";
import {
  canInContext,
  isCenterStaffRole,
  type Permission,
  type PermissionGrants,
  type TenantRole,
} from "@/lib/auth/permissions";
import { assistantExperienceSources, loadExperiences, offersPrivateClassJoin, type ExperienceEntry } from "@/lib/auth/experiences";
import {
  resolveCenterRelations,
  resolveOwnerOrgGroups,
  roleForExperience,
  type CenterRelation,
  type Experience,
  type OwnerOrgGroup,
  type RelationSupport,
} from "@/lib/auth/relations";
import { onboardingPath } from "@/lib/auth/onboarding";
import { loadPermissionGrants } from "@/lib/db/permissions";
import { liveSupportSession, type LiveSupportSession } from "@/lib/db/support-sessions";
import { activeChildLinks, childNameOf } from "@/lib/db/parents";
import type { RecordPart } from "@/lib/db/record-part";
import { ownsAnyWorkspace } from "@/lib/db/workspaces";
import { studentWorkspaceProfiles } from "@/lib/db/workspace-students";
import { redirect } from "@/lib/i18n/navigation";
import {
  ACCOUNT_HUB_HINT,
  ROUTES,
  SHELL_EXPERIENCES,
  homePathForRole,
  type AccountOrigin,
  type ShellExperience,
} from "@/lib/routes";
import { openToTeacherRequests } from "@/lib/teacher-requests";
import { centerLogoSrc } from "@/lib/storage-paths";
import { displayName, localDisplayName } from "@/lib/person-name";

export type { CenterRelation, Experience, OwnerOrgGroup };

/** Y20 (D-Y20): a context built from a live support session. */
export type TenantSupport = RelationSupport;

/**
 * Everything a request needs to be safely tenant-scoped
 * (docs/02-architecture.md §4).
 *
 * `membership` is null for the student experience and for a platform admin
 * viewing a center — those relationships are a StudentProfile / the platform
 * admin flag, not a Membership.
 */
export type TenantContext = {
  user: User;
  /** The page's language (`getLocale`) — what names are shown in, never `user.locale` (AA13, D-AA13-3). */
  locale: string;
  center: Center;
  settings: CenterSettings | null;
  membership: Membership | null;
  studentProfile: StudentProfile | null;
  /** The role this request acts with at this center. */
  role: TenantRole;
  /** Every role this user holds at this center (a person can be staff + teacher). */
  roles: TenantRole[];
  /** Center-configurable permission grants on top of the role baseline. */
  grants: PermissionGrants;
  isPlatformAdmin: boolean;
  /**
   * SEC-09: the request asked for an experience (centre / teacher / student)
   * this user holds no role for at this centre. Such a context grants
   * nothing: `ctxCan` denies every permission, and every Server Action's
   * experience guard (`actionContext`) refuses it. `role` is then the user's
   * highest role here, kept only so a page can redirect them home.
   */
  experienceDenied: boolean;
  /**
   * Set when the active-selection cookie named an Organization rather than a
   * branch — an Owner's "Whole Management" choice (M11). `center` above is
   * still one real, resolved branch (a representative one), so nothing may
   * read or write it under a roll-up: Analytics sums the organization, and
   * every other centre page and Server Action refuses through
   * `requireBranchScope` (`lib/auth/branch-scope.ts`, T6). `null` for every
   * other request.
   */
  rollupOrganizationId: string | null;
  /**
   * Y20 (D-Y20): set when a platform admin acts in **support mode** — the
   * branch is the support session's, the role an OWNER-equivalent with no
   * `Membership`, `isPlatformAdmin` false (the branch's own view, the
   * visibility window included). Money actions refuse
   * `supportReadOnlyMoney`; the database refuses money writes and marks every
   * audit row (`lib/db/support-sessions.ts`). `null` for everyone else.
   */
  support: TenantSupport | null;
};

/** The role a user acts with at a center when no experience is requested. */
export function primaryRole(relation: CenterRelation): TenantRole {
  return relation.roles[0] ?? "STUDENT";
}

/**
 * Every center this user is connected to — see `lib/auth/relations.ts`'s
 * `resolveCenterRelations` for the resolution itself (the Owner/org widening,
 * branch grants, student profiles). This is just the per-request `cache()`
 * around it: React's cache is per-request only, so a role or grant change
 * still takes effect on the very next request (security fix 17, below).
 */
export const getUserCenterRelations = cache(
  async (userId: string): Promise<CenterRelation[]> => {
    // Y20 (D-Y20): while the signed-in platform admin's support session is
    // live, its branch is their one and only relation — an OWNER-equivalent
    // with no Membership row. Every resolver that reads relations (the
    // context, a named branch's context, the switcher, the hub) therefore
    // reaches exactly that branch and no other; `centerId` isolation is
    // untouched. Only for the signed-in admin themself: their read is cached,
    // so everyone else pays nothing for it.
    const current = await getCurrentUser();
    const support = current?.id === userId && current.isPlatformAdmin ? await getLiveSupport() : null;
    if (support) return [supportRelation(support)];
    return resolveCenterRelations(prisma, userId);
  },
);

/**
 * The account's own workspace profiles, read once per request (BUG3): the shell,
 * the bell and the notices all ask, and each asked the database again. The rule
 * is `studentWorkspaceProfiles`'s own; like the relations above, a change takes
 * effect on the next request.
 */
export const studentWorkspaceProfilesOnce = cache((userId: string) => studentWorkspaceProfiles(prisma, userId));

/**
 * The parent's own links and the records they open (`activeChildLinks`), and
 * whether this account owns a workspace: each read once per request (ADD2). The
 * shell asks both on every page (`listExperiences`), and so does the bell.
 */
export const childLinksOnce = cache((parentUserId: string) => activeChildLinks(prisma, parentUserId));
export const ownsWorkspaceOnce = cache((userId: string) => ownsAnyWorkspace(prisma, userId));

/**
 * The signed-in platform admin's live support session (Y20), or `null` —
 * read once per request, and only for a platform admin. Past `endsAt` it is
 * simply not live (computed per request, no cron — rule 12).
 */
export const getLiveSupport = cache(async (): Promise<LiveSupportSession | null> => {
  const user = await getCurrentUser();
  if (!user?.isPlatformAdmin) return null;
  return liveSupportSession(prisma, user.id, new Date());
});

function supportRelation(session: LiveSupportSession): CenterRelation {
  return {
    center: session.center,
    memberships: [],
    studentProfile: null,
    roles: ["OWNER"],
    support: { sessionId: session.id, endsAt: session.endsAt },
  };
}

/**
 * The organizations this user is an Owner of, where the organization actually
 * has more than one branch — the set the "Whole Management" option in the
 * branch switcher offers (M11, spec §4.1). A single-branch organization has
 * nothing for a roll-up to sum, so it never appears here; the switcher still
 * lists that one branch as an ordinary card via `getUserCenterRelations`.
 */
export const getOwnerOrgGroups = cache(
  async (userId: string): Promise<OwnerOrgGroup[]> =>
    resolveOwnerOrgGroups(prisma, await getUserCenterRelations(userId)),
);

/**
 * Every experience this account has (W5, D-W34): the one list behind the hub,
 * the header switcher and sign-in's landing, derived on every request. See
 * `lib/auth/experiences.ts`. It re-uses this request's cached resolvers, so a
 * shell that already read the relations pays for no second read of them.
 */
export const listExperiences = cache(
  async (userId: string): Promise<ExperienceEntry[]> =>
    loadExperiences(
      prisma,
      userId,
      {
        relations: getUserCenterRelations,
        orgGroups: getOwnerOrgGroups,
        hasLinkedChild: async (id) => (await getParentChildren(id)).linked.length > 0,
        isPlatformAdmin: async (id) => {
          const user = await getCurrentUser();
          if (user?.id === id) return user.isPlatformAdmin;
          const row = await prisma.user.findUnique({ where: { id }, select: { isPlatformAdmin: true } });
          return row?.isPlatformAdmin ?? false;
        },
        // W7a: effective links only, premium worked out on this request.
        assistantLinks: async (id) => assistantExperienceSources(prisma, id, new Date(), await getLocale()),
        // W8a (D-W38 item 11): owning a workspace gives the Teacher entry.
        ownsWorkspace: ownsWorkspaceOnce,
        // W8b (D-W39 item 9): a linked workspace profile gives the Student entry.
        studentInWorkspace: async (id) => (await studentWorkspaceProfilesOnce(id)).length > 0,
      },
      await getLocale(),
    ),
);

/** Z3 (D-Z03 item 1): whether "Join a private class" is offered to this account — see `offersPrivateClassJoin`. */
export async function offersPrivateClassJoinTo(user: { id: string; signupIntent: SignupIntent | null }): Promise<boolean> {
  return offersPrivateClassJoin(await listExperiences(user.id), user.signupIntent === "STUDENT");
}

async function redirectTo(href: string): Promise<never> {
  redirect({ href, locale: await getLocale() });
  // next-intl's redirect throws; this is unreachable and only satisfies TS.
  throw new Error("redirect failed");
}

/**
 * Resolves one relation into a full `TenantContext` for a given experience —
 * the piece `getTenantContext` and `getTeacherContexts` share. Pulled out on
 * its own because the teacher portal (M7) needs a *context per center*, not
 * just the single active one the `kayedu_center` cookie names (docs/01 §4:
 * "combined views are unions of permitted per-center data").
 */
async function buildContext(
  user: User,
  relation: CenterRelation,
  experience: Experience | undefined,
): Promise<TenantContext> {
  const requested = roleForExperience(relation, experience);
  const experienceDenied = requested === null;
  const role = requested ?? roleForExperience(relation) ?? "STUDENT";
  const membership = relation.memberships.find((item) => item.role === role) ?? null;

  // STUDENT is a resolved role, not a Membership — it never has PermissionGrant
  // rows (docs/01-data-model.md "Permissions layer" is centerId × Role × action,
  // and Role has no STUDENT value), so there is nothing to load. A denied
  // experience loads nothing either: it grants nothing (SEC-09).
  //
  // The settings row and the grants are independent reads, so they go out
  // together — one round trip, not two (docs/08 §4.6.2).
  const [settings, grants, locale] = await Promise.all([
    prisma.centerSettings.findUnique({ where: { centerId: relation.center.id } }),
    role === "STUDENT" || experienceDenied
      ? Promise.resolve<PermissionGrants>({})
      : loadPermissionGrants(prisma, relation.center.id, role),
    getLocale(),
  ]);

  return {
    user,
    locale,
    center: relation.center,
    settings,
    membership,
    studentProfile: relation.studentProfile,
    role,
    roles: relation.roles,
    grants,
    // Y20: in support mode the admin sees the branch as its Owner does —
    // the visibility window included.
    isPlatformAdmin: relation.support ? false : user.isPlatformAdmin,
    experienceDenied,
    rollupOrganizationId: null,
    support: relation.support ?? null,
  };
}

/**
 * Resolves who is asking, which center they are in, and what they may do.
 * Called at the top of every protected loader and every Server Action.
 * Redirects (never returns) when there is no valid user/center relationship.
 *
 * A layout and the page(s) it wraps both call this on every request, so it is
 * wrapped in React's `cache()` (docs/02-architecture.md §14) — one request
 * resolves the user, the relations and the settings row **once**, no matter
 * how many components ask. It takes `experience` as a plain optional string
 * rather than an options object on purpose: `cache()` keys object arguments
 * by reference, so a fresh `{ experience: "center" }` literal at every call
 * site would never hit the cache — a primitive keys by value instead.
 *
 * Security fix 17 (M12, docs/00-master-product-spec.md §5, criterion 20):
 * a role/grant change must take effect on the very next request, never on the
 * next login. React's `cache()` here is per-request only — it never survives
 * past the response — and no cookie or JWT anywhere in this app carries a
 * role, a permission, or a grant: `kayedu_center` (`lib/auth/active-center.ts`)
 * holds only a center/organization selection, and Supabase's own session
 * cookie holds only the auth identity. `role`/`grants` are re-derived from
 * `Membership`/`PermissionGrant` fresh on every request via
 * `getUserCenterRelations()`/`loadPermissionGrants()` above, so there is no
 * snapshot to invalidate — the very next request already reads the changed
 * row. This is the mechanism `check:permissions` asserts directly: writing a
 * `PermissionGrant`/`Membership.role` change and re-resolving immediately
 * (no fresh login, no cache warm-up) must show the new value.
 */
export const getTenantContext = cache(
  async (experience?: Experience): Promise<TenantContext> => {
    const user = await getCurrentUser();
    if (!user) return redirectTo(ROUTES.login);

    const relations = await getUserCenterRelations(user.id);

    // Y20 (D-Y20): support mode — the session's branch, whatever the
    // active-branch cookie says (it never names this branch for an admin).
    const supportRelationInUse = relations.find((item) => item.support);
    if (supportRelationInUse) return buildContext(user, supportRelationInUse, experience);

    if (relations.length === 0) {
      if (user.isPlatformAdmin) return redirectTo(ROUTES.adminCenters);
      // A zero-relation user requesting the teacher experience lands on the
      // centre directory, never the generic (student-leaning) empty state
      // (M15, spec §5.1 "Teacher onboarding") — `requireTeacherUser()` is the
      // gate that actually renders `/teacher/centers` itself without ever
      // reaching this redirect, so this only covers a teacher-experience page
      // reached some other way (a direct `/teacher/dashboard` URL, say).
      // W8a (D-W38 item 11): unless they own a workspace — then that is home.
      if (experience === "teacher") {
        return redirectTo((await ownsWorkspaceOnce(user.id)) ? ROUTES.teacherWorkspaces : ROUTES.teacherCenters);
      }
      // Y2 (D-Y02): their own home without a branch — a parent's children, a
      // workspace owner's workspaces — else the hub (as before). This is where
      // someone whose only branch was taken away lands, never an error page.
      return redirectTo(await homeWithoutBranch(user));
    }

    const selectionId = await getActiveCenterId();
    let relation = selectionId
      ? relations.find((item) => item.center.id === selectionId)
      : undefined;

    // Not a branch id this user holds — it may be an Organization id from an
    // Owner's "Whole Management" choice (M11). One cookie, one value, two
    // things it can name; this is the one place that distinction is made
    // (lib/auth/active-center.ts's doc comment). `getOwnerOrgGroups` already
    // only returns organizations this user is actually an Owner of, so
    // finding a match here is itself the authorization check — nothing here
    // trusts the cookie value beyond that lookup.
    let rollupOrganizationId: string | null = null;
    if (!relation && selectionId) {
      const orgGroups = await getOwnerOrgGroups(user.id);
      const group = orgGroups.find((item) => item.organizationId === selectionId);
      if (group) {
        // A representative branch — sorted deterministically by
        // getOwnerOrgGroups — is what every operational query still scopes
        // on; the roll-up is Analytics' own concern, read off the flag below.
        relation = relations.find((item) => item.center.id === group.branches[0].id);
        rollupOrganizationId = selectionId;
      }
    }

    // Y2 (D-Y02): the branch this browser was using is no longer theirs — the
    // membership was deactivated or removed, the branch grant revoked, the
    // teacher membership ended. Never an error page: they land where sign-in
    // would land them (`singleExperienceHome`: their one experience, else the
    // hub), and the shell's toast says why (`AccessNoticeToasts`). When that
    // landing is one staff branch, this request simply resolves at it — a
    // redirect could not change the stale cookie and would loop.
    if (!relation && selectionId) {
      const landing = await singleExperienceHome(user);
      const landingRelation = landing?.centerId
        ? relations.find((item) => item.center.id === landing.centerId)
        : undefined;
      if (!landingRelation) return redirectTo(landing?.href ?? ROUTES.selectCenter);
      relation = landingRelation;
    }

    if (!relation) {
      // Auto-select when there is exactly one center; otherwise go pick one.
      // (A Server Component cannot write the cookie — selecting persists it.)
      if (relations.length === 1) {
        relation = relations[0];
      } else {
        return redirectTo(ROUTES.selectCenter);
      }
    }

    const ctx = await buildContext(user, relation, experience);
    return { ...ctx, rollupOrganizationId };
  },
);

/**
 * Every center this user teaches at, each resolved into its own full
 * `TenantContext` — not just the single center the active-center cookie
 * names. This is the seam the teacher portal's cross-center dashboard reads
 * through (M7, docs/01-data-model.md §4 "Teacher cross-center visibility"):
 * the caller loops over the returned contexts and runs the *same* scoped
 * queries (`scoped(ctx)`) it would for a single center, then unions the
 * results in memory — never a query that spans centers at the database
 * layer. Ignores the active-center cookie entirely; it is not "which one is
 * active", it is "every one this teacher belongs to".
 */
export const getTeacherContexts = cache(
  async (userId: string): Promise<TenantContext[]> => {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return [];

    const relations = await getUserCenterRelations(userId);
    const teacherRelations = relations.filter((relation) =>
      relation.roles.includes("TEACHER"),
    );

    return Promise.all(
      teacherRelations.map((relation) => buildContext(user, relation, "teacher")),
    );
  },
);

/**
 * The student's own row for the two resolvers below. Every caller names the
 * signed-in person, whose row this request has already read: it is not asked
 * for again (ADD1). Any other id is read as before.
 */
async function studentUser(userId: string): Promise<User | null> {
  const current = await getCurrentUser();
  return current?.id === userId ? current : prisma.user.findUnique({ where: { id: userId } });
}

/**
 * Every center this user has an active `StudentProfile` at, each resolved
 * into its own full `TenantContext` — the student-portal mirror of
 * `getTeacherContexts` (M7), used for the Schedule page's per-center
 * `scoped(ctx)` queries, unioned in memory (docs/01-data-model.md §4).
 *
 * Deliberately narrower than the student *experience* itself: a student can
 * have a PENDING `Reservation` at a center with no `StudentProfile` there yet
 * (M8, `lib/db/reservations.ts`) — that center has nothing to loop over here
 * until the request is confirmed or instantly enrolled. "My reservations"
 * reads across every center by `studentId` directly instead
 * (`lib/db/student-portal.ts`), the same identity-scoped shape
 * `getUserCenterRelations` already uses.
 */
export const getStudentContexts = cache(
  async (userId: string): Promise<TenantContext[]> => {
    const user = await studentUser(userId);
    if (!user) return [];

    const relations = await getUserCenterRelations(userId);
    const studentRelations = relations.filter((relation) =>
      relation.roles.includes("STUDENT"),
    );

    return Promise.all(
      studentRelations.map((relation) => buildContext(user, relation, "student")),
    );
  },
);

/**
 * **The opt-in student resolver** (W8b, D-W39 item 8): `getStudentContexts`
 * plus one context per PERSONAL workspace where this account holds its **own**
 * active, linked profile (`studentWorkspaceProfiles` — archived workspaces
 * included, so history stays). Used **only** by the schedule, the calendar
 * and the attendance history they carry, U8's leave (which those rows
 * render), **W9 (D-W42 item 4): the student's exams and homework** — every
 * page, action and the page-close route through `studentBranches`
 * (`app/[locale]/(student)/student/assessments/scope.ts`) — and, through its
 * input, `studentWorkspaceProfiles`, the session- and assessment-notice
 * re-check and the "soon" notices (`lib/notifications/reach.ts`). Y17
 * (D-Y17): My classes and the join dialogs' clash check read their profiles
 * through `studentBranches` too — no new reader of this resolver. So does a
 * session's own page (BUG5, D-BUG5-10).
 * Everything else — the hub, the switcher, staff and teacher resolution,
 * ratings, My requests, Discover and Explore — keeps
 * `getStudentContexts` / `getUserCenterRelations` and so `BRANCH_ONLY`.
 *
 * A workspace context is a STUDENT context like a branch's (no grants), and is
 * told apart by `center.kind === "PERSONAL"`, which the pages read to tag
 * "Private class".
 */
export const getStudentScheduleContexts = cache(
  async (userId: string): Promise<TenantContext[]> => {
    const [branchContexts, user, profiles] = await Promise.all([
      getStudentContexts(userId),
      studentUser(userId),
      studentWorkspaceProfilesOnce(userId),
    ]);
    if (!user || profiles.length === 0) return branchContexts;
    const workspaceContexts = await Promise.all(
      profiles.map(({ center, ...profile }) =>
        buildContext(user, { center, memberships: [], studentProfile: profile, roles: ["STUDENT"] }, "student"),
      ),
    );
    return [...branchContexts, ...workspaceContexts];
  },
);

export type TeacherSession =
  | { hasCenter: true; workspaceOnly: false; user: User; relations: CenterRelation[] }
  | {
      hasCenter: false;
      /** W8a (D-W38 item 11): teaches at no branch but owns a PERSONAL workspace. */
      workspaceOnly: boolean;
      user: User;
      relations: CenterRelation[];
    };

/**
 * The (teacher) route group's gate — deliberately **not**
 * `requireExperience("teacher")` on its own. A teacher who belongs to zero
 * centres must land on the centre directory (`/teacher/centers`, M15, spec
 * §5.1 "Teacher onboarding") rather than being swept into `/select-center`'s
 * generic empty state, which — before this milestone — only ever pointed a
 * zero-relation user at the student Discover screen (the exact "wrong
 * fall-through" the spec calls out). This mirrors `requireStudentUser()`
 * exactly: only a signed-in `User` is required, and the caller (the teacher
 * layout) decides what to render when there is no `TEACHER` relation yet.
 */
export async function requireTeacherUser(): Promise<TeacherSession> {
  const user = await getCurrentUser();
  if (!user) return redirectTo(ROUTES.login);

  const relations = await getUserCenterRelations(user.id);
  const hasTeacherCenter = relations.some((relation) => relation.roles.includes("TEACHER"));

  // U7: which branch(es) the portal reads is `getTeacherScope()`'s concern
  // (`lib/auth/teacher-scope.ts`) — All branches by default, never the staff
  // experience's `kayedu_center`.
  if (hasTeacherCenter) return { hasCenter: true, workspaceOnly: false, user, relations };
  // W8a: only an account with no branch pays for the workspace read.
  return { hasCenter: false, workspaceOnly: await ownsWorkspaceOnce(user.id), user, relations };
}

export type StudentSession = {
  user: User;
  /** Every center this user is connected to, in any role. */
  relations: CenterRelation[];
};

/**
 * The (student) route group's gate — deliberately **not**
 * `requireExperience("student")`. Discover is the mechanism by which a
 * brand-new sign-up becomes a student at all (spec §4.3, docs/02 §3 "students
 * by discovery/enroll"): requiring an existing `StudentProfile`/role before a
 * user can even reach Discover would make that self-serve path unreachable —
 * `getTenantContext` redirects a zero-relation user to `/select-center`
 * before any role check runs. This only requires a signed-in `User`; a person
 * with zero relations anywhere still gets a `StudentSession`, so they can
 * browse and make their first reservation. Every student shell carries the
 * platform brand (U7).
 */
export async function requireStudentUser(): Promise<StudentSession> {
  const user = await getCurrentUser();
  if (!user) return redirectTo(ROUTES.login);

  const relations = await getUserCenterRelations(user.id);
  // U7: the student shell names no branch and offers no switcher — the
  // portal is the student's own data across every branch.
  return { user, relations };
}

export type ParentChildOption = {
  linkId: string;
  centerId: string;
  centerName: string;
  centerLogoUrl: string | null;
  centerThemeColor: string;
  studentProfileId: string;
  childName: string;
  /** AA9 (T49): a premium teacher's workspace, not a branch — its classes are private, and no money is shown. */
  workspace: boolean;
  /** ADD7 (D-ADD7-4): null, the whole record; else only these teachers' classes and sessions of it. Every read takes it. */
  onlyTeachers: RecordPart;
};

/** One linked child, whether or not they are at a branch yet. */
export type ParentLinkedChild = {
  linkId: string;
  /** The child's account name. */
  childName: string;
  /** Active profiles at accessible branches — 0 before the child joins one. */
  branchCount: number;
};

export type ParentChildren = {
  /** One option per (child, active branch profile) — what the selector offers. */
  options: ParentChildOption[];
  /** Every ACTIVE link, including a child who has joined no branch yet. */
  linked: ParentLinkedChild[];
};

/**
 * A parent's readable children — the **only** child list any parent-portal
 * page may build on (F3, `lib/db/parents.ts`'s `activeChildLinks`: ACTIVE
 * family links, and per child only the active profiles at accessible
 * branches that the link opens — GO3B, D-GO3B-1). A pending invitation is not a link and contributes nothing; a
 * revoked link is gone from the next request.
 */
export const getParentChildren = cache(async (parentUserId: string): Promise<ParentChildren> => {
  // Z12 (D-Z12): the child's name in the page's language.
  const [links, locale] = await Promise.all([childLinksOnce(parentUserId), getLocale()]);
  return {
    options: links.flatMap((link) =>
      link.studentUser.studentProfiles.map((profile) => ({
        linkId: link.id,
        centerId: profile.center.id,
        centerName: branchName(profile.center, locale),
        centerLogoUrl: centerLogoSrc(profile.center),
        centerThemeColor: profile.center.themeColor,
        studentProfileId: profile.id,
        childName: localDisplayName(profile, link.studentUser, locale),
        workspace: profile.center.kind === "PERSONAL",
        onlyTeachers: profile.onlyTeachers,
      })),
    ),
    linked: links.map((link) => ({
      linkId: link.id,
      // GO3B (D-GO3B-4): the name on a record this parent can see.
      childName: displayName(childNameOf(link), locale),
      branchCount: link.studentUser.studentProfiles.length,
    })),
  };
});

/**
 * Where a signed-in user with NO centre relation belongs (SYS): the platform
 * admin's console, the parent portal when they hold an active family link
 * (a link is not a centre relation, so the hub would otherwise tell a parent
 * "not connected to a branch" with no way to their children), their own
 * workspaces when they own one (W8a, D-W38 item 11 — a workspace is not a
 * centre relation either), else the hub's empty state.
 */
export async function homeWithoutBranch(user: Pick<User, "id" | "isPlatformAdmin">): Promise<string> {
  if (user.isPlatformAdmin) return ROUTES.adminCenters;
  const [children, ownsWorkspace] = await Promise.all([getParentChildren(user.id), ownsWorkspaceOnce(user.id)]);
  if (children.linked.length > 0) return ROUTES.parentHome;
  return ownsWorkspace ? ROUTES.teacherWorkspaces : ROUTES.selectCenter;
}

/**
 * Where a sign-in or sign-up with no branch lands (F4): the same answer as
 * `homeWithoutBranch`, except that a person who declared a sign-up intent and
 * would otherwise reach the empty hub goes to their own onboarding instead.
 * The admin console and a parent's linked children are never overridden.
 * Account settings keeps asking `homeWithoutBranch` — an intent is not an
 * experience.
 */
export async function landingWithoutBranch(
  user: Pick<User, "id" | "isPlatformAdmin" | "signupIntent" | "gradeId">,
): Promise<string> {
  const home = await homeWithoutBranch(user);
  if (home !== ROUTES.selectCenter) return home;
  return onboardingPath(user) ?? home;
}

export type ExperienceHome = { href: string; centerId?: string };

/**
 * Where a signed-in person lands (U7, spec §4.3 item 0): straight into their
 * one experience, or `null` when they hold several and the hub offers them.
 * An experience is the student portal (a profile at any branch), the teacher
 * portal (a TEACHER role at any branch — it opens in All branches), the parent
 * portal (an active family link), the platform console, or **one staff
 * branch** each (and a Whole Management roll-up). So a student at two
 * branches or a teacher at two branches has one experience, and a manager who
 * also teaches has two. `centerId` is the staff branch to make active. With
 * none at all, `landingWithoutBranch` decides (onboarding or the empty hub).
 */
export async function singleExperienceHome(
  user: Pick<User, "id" | "isPlatformAdmin" | "signupIntent" | "gradeId">,
): Promise<ExperienceHome | null> {
  const homes = await experienceHomes(user);
  if (homes.length === 0) return { href: await landingWithoutBranch(user) };
  return homes.length === 1 ? homes[0] : null;
}

/** Every experience this person holds, one home each: `listExperiences`, see `singleExperienceHome`. */
export async function experienceHomes(user: Pick<User, "id">): Promise<ExperienceHome[]> {
  const entries = await listExperiences(user.id);
  return entries.map((entry) => ({ href: entry.href, centerId: entry.centerId }));
}

export type ParentSession = {
  user: User;
  /** Selectable (child, branch) pairs — see `getParentChildren`. */
  children: ParentChildOption[];
  /** Every linked child, including one at no branch yet. */
  linkedChildren: ParentLinkedChild[];
};

/**
 * The (parent) route group's gate (M16, F3; spec §4.5 "Parent portal"). Any
 * signed-in `User` — a parent with no linked child yet sees "Link your
 * child", rendered by the page rather than a redirect (mirroring
 * `requireStudentUser`'s "zero relations is a valid state to render" shape).
 */
export async function requireParentUser(): Promise<ParentSession> {
  const user = await getCurrentUser();
  if (!user) return redirectTo(ROUTES.login);

  const children = await getParentChildren(user.id);
  return { user, children: children.options, linkedChildren: children.linked };
}

export function hasExperience(ctx: TenantContext, experience: Experience): boolean {
  switch (experience) {
    case "center":
      return ctx.roles.some((role) => isCenterStaffRole(role));
    case "teacher":
      return ctx.roles.includes("TEACHER");
    case "student":
      return ctx.roles.includes("STUDENT");
  }
}

/** Route-group role gate: resolves context and bounces users who don't belong. */
export async function requireExperience(
  experience: Experience,
): Promise<TenantContext> {
  const ctx = await getTenantContext(experience);
  if (ctx.experienceDenied || !hasExperience(ctx, experience)) {
    return redirectTo(homePathForRole(ctx.role));
  }
  return ctx;
}

/**
 * The Server Action guard (SEC-09, SEC-44). A layout's `requireExperience`
 * protects pages, never actions — so every `(teacher)` action that has no
 * permission check of its own, and anything else that needs it, resolves its
 * context through here: `null` (the caller answers FORBIDDEN, never a
 * redirect) unless the user holds an **active** role of this experience at
 * the active centre. `ctxCan` refuses a denied context on its own too, which
 * is what covers every `(center)` action.
 */
export async function actionContext(experience: Experience): Promise<TenantContext | null> {
  const ctx = await getTenantContext(experience);
  if (ctx.experienceDenied || !hasExperience(ctx, experience)) return null;
  return ctx;
}

/**
 * A context for a branch the request **names** rather than the active one
 * (F1: Settings → Staff "Invite" and Teachers → "Add teacher" take a Branch).
 * The posted id is never trusted: it is looked up among the actor's own
 * relations — the same `getUserCenterRelations()` resolution (Owner
 * widening, branch grants, lifecycle filter) and the same `buildContext()`
 * every request uses — so a branch the actor does not hold resolves to
 * `null`, and so does one where they hold no role of this experience. The
 * caller then checks its permission with `ctxCan` on the returned context
 * and writes through `scoped()` on it, exactly as with the active branch.
 */
export async function getTenantContextForBranch(
  centerId: string,
  experience: Experience,
): Promise<TenantContext | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const relations = await getUserCenterRelations(user.id);
  const relation = relations.find((item) => item.center.id === centerId);
  if (!relation) return null;
  const ctx = await buildContext(user, relation, experience);
  if (ctx.experienceDenied || !hasExperience(ctx, experience)) return null;
  return ctx;
}

export type BranchOption = {
  id: string;
  name: string;
  /** "Any teacher can send class and session requests" there (AA2, T52) — what Add teacher shows for that branch. */
  openToRequests: boolean;
};

/**
 * The branches where this user holds `permission` as centre staff (F1) —
 * what a branch-aware "Invite" / "Add teacher" offers. Each branch is
 * resolved through `buildContext()` and checked with `ctxCan`, so the list is
 * exactly the set the action would accept.
 */
export const branchesWithPermission = cache(
  async (permission: Permission): Promise<BranchOption[]> => {
    const user = await getCurrentUser();
    if (!user) return [];
    const [relations, locale] = await Promise.all([getUserCenterRelations(user.id), getLocale()]);
    const contexts = await Promise.all(
      relations
        .filter((relation) => relation.roles.some((role) => isCenterStaffRole(role)))
        .map((relation) => buildContext(user, relation, "center")),
    );
    return contexts
      .filter((ctx) => ctxCan(ctx, permission))
      .map((ctx) => ({
        id: ctx.center.id,
        name: branchName(ctx.center, locale),
        openToRequests: openToTeacherRequests(ctx.settings),
      }));
  },
);

/**
 * Authoritative permission check bound to the resolved context. A context
 * whose requested experience was denied grants nothing (SEC-09) — this is the
 * one choke point every `(center)` Server Action already passes through.
 */
export function ctxCan(ctx: TenantContext, permission: Permission): boolean {
  return canInContext(ctx, permission);
}

export async function requirePermission(
  ctx: TenantContext,
  permission: Permission,
): Promise<void> {
  if (!ctxCan(ctx, permission)) {
    await redirectTo(homePathForRole(ctx.role));
  }
}

export async function requirePlatformAdmin(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) return redirectTo(ROUTES.login);
  if (!user.isPlatformAdmin) {
    const relations = await getUserCenterRelations(user.id);
    const role = relations[0] ? (roleForExperience(relations[0]) ?? "STUDENT") : "STUDENT";
    return redirectTo(homePathForRole(role));
  }
  return user;
}

function experienceForRole(role: TenantRole): ShellExperience {
  if (role === "TEACHER") return "teacher";
  if (isCenterStaffRole(role)) return "center";
  if (role === "PARENT") return "parent";
  if (role === "PLATFORM_ADMIN") return "admin";
  return "student";
}

/**
 * Which shell Account settings renders in (F2): the experience the person
 * came from — the user menu's `?from=` — when they may be there, else the one
 * their sign-in would land them in. The hint only picks chrome: the page
 * reads and writes nothing but the caller's own `User`, and each shell still
 * runs its own gate. A `center` hint is honoured only while the active
 * branch grants a staff role (`requireExperience` would otherwise bounce the
 * page away); `teacher`, `student` and `parent` admit any signed-in user,
 * exactly as their own layouts do.
 */
export async function resolveAccountExperience(hint: string | undefined): Promise<AccountOrigin> {
  const user = await getCurrentUser();
  if (!user) return redirectTo(ROUTES.login);

  // U1: from the branch hub no branch is active, so there is no tenant context
  // to resolve — and resolving one is what used to bounce back to the hub.
  if (hint === ACCOUNT_HUB_HINT) return ACCOUNT_HUB_HINT;

  const wanted = SHELL_EXPERIENCES.find((experience) => experience === hint);
  if (wanted === "admin" && user.isPlatformAdmin) return "admin";
  if (wanted === "teacher" || wanted === "student" || wanted === "parent") return wanted;

  const relations = await getUserCenterRelations(user.id);
  if (relations.length === 0) {
    const home = await homeWithoutBranch(user);
    if (home === ROUTES.adminCenters) return "admin";
    if (home === ROUTES.teacherWorkspaces) return "teacher";
    return home === ROUTES.parentHome ? "parent" : "student";
  }

  if (wanted === "center") {
    const ctx = await getTenantContext("center");
    if (!ctx.experienceDenied && hasExperience(ctx, "center")) return "center";
  }
  const ctx = await getTenantContext();
  return experienceForRole(ctx.role);
}
