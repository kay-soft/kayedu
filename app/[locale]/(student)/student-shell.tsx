import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";

import {
  RatingPopup,
  type PendingRatingSessionView,
} from "@/app/[locale]/(student)/rating-popup";
import { ProfileCompletionForm } from "@/app/[locale]/(student)/student/profile/profile-completion-form";
import { YearEndDialog } from "@/app/[locale]/(student)/year-end-dialog";
import { PLATFORM_BRAND, shellUser, type ShellFrame } from "@/components/shell/from-context";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { navForExperience } from "@/components/shell/nav";
import { getSessionClaims } from "@/lib/auth/session";
import { requireStudentUser } from "@/lib/auth/tenant";
import { branchName } from "@/lib/branch-name";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import { catalogLabel, catalogLabelWithSelection } from "@/lib/catalog";
import { centerEducationSystems, centerGrades } from "@/lib/db/catalog";
import { prisma } from "@/lib/db/client";
import { teacherDisplayNames } from "@/lib/db/discover";
import { attendedSessionsToRate } from "@/lib/db/ratings";
import { pendingYearPrompt } from "@/lib/db/school-year";
import { YEAR_PROMPT_LATER_COOKIE, YEAR_PROMPT_NO_SESSION } from "@/lib/ui/year-prompt-cookie";
import { yearPromptView } from "@/lib/year-prompt-view";
import { formatDate } from "@/lib/format";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";
import { centerNamesByIds } from "@/lib/db/platform";
import { catalogSubjectsWithSelections } from "@/lib/db/catalog";
import { localPersonName } from "@/lib/person-name";

/**
 * The M17 login pop-up's read side: sessions this student attended in the
 * last 7 days, not yet rated or skipped (`attendedSessionsToRate`, itself
 * identity-scoped across every centre — never one `centerId`). Resolved into
 * display strings here, the same "compose display names in the page/layout,
 * not in lib/db" shape the Discover page already uses for teacher names
 * (`lib/db/discover.ts`'s `teacherDisplayNames`).
 */
async function pendingRatingViews(
  studentUserId: string,
  locale: string,
): Promise<PendingRatingSessionView[]> {
  const now = new Date();
  const pending = await attendedSessionsToRate(prisma, studentUserId, now);
  if (pending.length === 0) return [];

  const centerIds = [...new Set(pending.map((row) => row.centerId))];
  const subjectIds = [...new Set(pending.map((row) => row.subjectId).filter((id): id is string => id !== null))];

  const [centers, subjects, teacherNamesByCenter] = await Promise.all([
    centerNamesByIds(prisma, centerIds),
    subjectIds.length > 0
      ? // Each centre's own rename travels with the subject (R8): a row is
        // labelled with the selections of *its* centre only.
        catalogSubjectsWithSelections(prisma, subjectIds, centerIds)
      : Promise.resolve([]),
    Promise.all(
      centerIds.map(async (centerId) => {
        const teacherIds = [
          ...new Set(pending.filter((row) => row.centerId === centerId).map((row) => row.teacherId)),
        ];
        return [centerId, await teacherDisplayNames(prisma, centerId, teacherIds, locale)] as const;
      }),
    ).then((entries) => new Map(entries)),
  ]);

  const centerNameById = new Map(centers.map((center) => [center.id, branchName(center, locale)]));
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
  const subjectForCenter = (subjectId: string, centerId: string) => {
    const subject = subjectById.get(subjectId);
    return subject
      ? { ...subject, selections: subject.selections.filter((selection) => selection.centerId === centerId) }
      : null;
  };

  return pending.map((row) => ({
    sessionId: row.sessionId,
    date: formatDate(row.date, locale),
    centerName: centerNameById.get(row.centerId) ?? "",
    teacherName: teacherNamesByCenter.get(row.centerId)?.get(row.teacherId) ?? "—",
    // R5: a one-time session leads with its own title.
    subjectName:
      [
        row.title,
        row.subjectId
          ? catalogLabelWithSelection(locale, subjectForCenter(row.subjectId, row.centerId))
          : null,
      ]
        .filter(Boolean)
        .join(" · ") || null,
  }));
}

/**
 * The student portal's shell (F2: shared by `(student)/layout.tsx` and
 * Account settings). Role gate: any signed-in `User` — not
 * `requireExperience("student")`. A brand-new sign-up has zero relations
 * anywhere until they discover and reserve/enroll in their first class, so
 * this gate cannot require a `StudentProfile` up front (see
 * `requireStudentUser`'s doc comment, `lib/auth/tenant.ts`).
 *
 * `interruptions` (default on) is the M18 completion gate and the M17 rating
 * pop-up. Account settings (F2) turns them off: changing a password is not
 * part of the student portal, and must not wait on finishing a profile.
 */
export async function studentShell({ interruptions = true }: { interruptions?: boolean } = {}): Promise<ShellFrame> {
  const session = await requireStudentUser();
  const [defaultCollapsed, locale, unreadNotifications, experiences] = await Promise.all([
    cookies().then((store) => store.get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"),
    getLocale(),
    // W1: the bell's count.
    unreadNotificationCount(session.user.id),
    // W5: the role switcher.
    shellExperiences(session.user.id, "student"),
  ]);

  // M18 (spec §4.3 item 4): a self-registered student's `StudentProfile` is
  // an auto-seeded stub (name/email/phone/altPhone only, from
  // `ensureStudentProfile`) until they complete it themselves — never a
  // permanent stub. Every request under /student goes through this layout, so
  // gating here (by substituting the form for `children`, not redirecting)
  // covers the whole route group with no pathname check needed, and a
  // receptionist-added student (whose profile is already whole,
  // `profileCompletedAt` stamped at creation) never sees it at all.
  const incomplete = session.relations.find(
    (relation) => relation.studentProfile && !relation.studentProfile.profileCompletedAt,
  );

  if (interruptions && incomplete?.studentProfile) {
    const profile = incomplete.studentProfile;
    // SEC-49: the grades and (AA4) education systems this branch offers (its own
    // catalog selection, under its own display names) — the action accepts
    // nothing else.
    const [grades, systems] = await Promise.all([
      centerGrades(prisma, incomplete.center.id),
      centerEducationSystems(prisma, incomplete.center.id),
    ]);
    const tCommon = await getTranslations("Settings.common");
    const gradeOptions = grades
      .filter((grade) => (grade.active && grade.catalogActive) || grade.id === profile.gradeId)
      .map((grade) => ({
        value: grade.id,
        label: catalogLabel(locale, grade, grade),
      }));
    const systemOptions = systems
      .filter((system) => (system.active && system.catalogActive) || system.id === profile.educationSystemId)
      .map((system) => ({ value: system.id, label: catalogLabel(locale, system, system) }));

    return {
      props: {
        experience: "student",
        nav: navForExperience("student", "STUDENT"),
        brand: PLATFORM_BRAND,
        user: shellUser(session.user, "STUDENT", await getLocale()),
        experiences,
        defaultCollapsed,
        unreadNotifications,
      },
      replace: (
        <ProfileCompletionForm
          centerId={incomplete.center.id}
          studentProfileId={profile.id}
          centerName={branchName(incomplete.center, locale)}
          name={localPersonName(profile, session.user)}
          contact={{
            email: profile.email ?? "",
            phone: profile.phone ?? "",
            altPhone: profile.altPhone ?? "",
          }}
          student={{
            gradeId: profile.gradeId ?? "",
            educationSystemId: profile.educationSystemId ?? "",
            parentFirstName: profile.parentFirstName ?? "",
            parentLastName: profile.parentLastName ?? "",
            parentFirstNameAr: profile.parentFirstNameAr ?? "",
            parentLastNameAr: profile.parentLastNameAr ?? "",
            parentPhone: profile.parentPhone ?? "",
            parentAltPhone: profile.parentAltPhone ?? "",
          }}
          grades={gradeOptions}
          systems={systemOptions}
          noneLabel={tCommon("none")}
        />
      ),
    };
  }

  const pendingRatings = interruptions ? await pendingRatingViews(session.user.id, locale) : [];
  // Y18 (D-Y18): the year-end dialog — only once no rating is pending (it comes
  // after the rating pop-up), and not while "Remind me later" names this sign-in.
  const yearPrompt =
    interruptions && pendingRatings.length === 0 ? await owedYearPrompt(session.user.id, locale) : null;

  return {
    props: {
      experience: "student",
      nav: navForExperience("student", "STUDENT"),
      // U7: the student portal is the student's own data across every branch
      // — no branch switcher and no branch in the shell; each class, session
      // and booking names its own branch.
      brand: PLATFORM_BRAND,
      user: shellUser(session.user, "STUDENT", await getLocale()),
        experiences,
      defaultCollapsed,
      unreadNotifications,
    },
    lead: interruptions ? (
      <>
        <RatingPopup sessions={pendingRatings} />
        <YearEndDialog prompt={yearPrompt} />
      </>
    ) : null,
  };
}

/** The year-end prompt this sign-in still has to show, or null — "Remind me later" holds for the session it names. */
async function owedYearPrompt(userId: string, locale: string) {
  const [store, claims] = await Promise.all([cookies(), getSessionClaims()]);
  const later = store.get(YEAR_PROMPT_LATER_COOKIE)?.value;
  if (later && later === (claims.sessionId ?? YEAR_PROMPT_NO_SESSION)) return null;
  const prompt = await pendingYearPrompt(prisma, userId, new Date());
  return prompt ? yearPromptView(prompt, locale) : null;
}
