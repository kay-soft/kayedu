import { getLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { PLATFORM_BRAND, type ShellFrame } from "@/components/shell/from-context";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { assistantExperienceKey } from "@/lib/auth/experiences";
import { assistantNavItems } from "@/lib/assistant-nav";
import { getAssistantScope } from "@/lib/auth/assistant-context";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import { ACCOUNT_HUB_HINT } from "@/lib/routes";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";
import { displayInitials, displayName } from "@/lib/person-name";

/**
 * The assistant experience's shell (W7a, D-W36; W7b, D-W37; docs/04 §11.36):
 * one per teacher the account assists, under the platform brand — no branch,
 * no branch switcher. Role gate: an **effective** link for the route's teacher
 * (`getAssistantScope`, re-resolved on every request); anything else is
 * not-found. **The nav is dynamic per permission** (W7b): Home, then each
 * working page only when `assistantCan` grants its key at one or more of the
 * teacher's branches that allow assistants — never a centre nav, never
 * settlements, money or the teacher's account pages.
 * Account settings and the inbox open from here in the hub shell
 * (`ACCOUNT_HUB_HINT`): their frame would need this route's teacher.
 */
export async function assistantShell(teacherUserId: string): Promise<ShellFrame> {
  const locale = await getLocale();
  const session = await getAssistantScope(teacherUserId);
  if (!session) notFound();

  const [defaultCollapsed, unreadNotifications, experiences] = await Promise.all([
    cookies().then((store) => store.get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"),
    // W1: the bell's count.
    unreadNotificationCount(session.user.id),
    // W5: the role switcher, this teacher's entry current.
    shellExperiences(session.user.id, assistantExperienceKey(teacherUserId)),
  ]);

  return {
    props: {
      experience: ACCOUNT_HUB_HINT,
      nav: assistantNavItems(teacherUserId, session.acting),
      brand: PLATFORM_BRAND,
      user: {
        id: session.user.id,
        name: displayName(session.user, locale),
        email: session.user.email,
        initials: displayInitials(session.user, locale),
        roleKey: "ASSISTANT",
      },
      experiences,
      defaultCollapsed,
      unreadNotifications,
    },
  };
}
