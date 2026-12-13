import { getLocale } from "next-intl/server";
import { cookies } from "next/headers";

import { PLATFORM_BRAND, shellUser, type ShellFrame } from "@/components/shell/from-context";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { navForExperience } from "@/components/shell/nav";
import { requireParentUser } from "@/lib/auth/tenant";
import { unreadNotificationCount } from "@/lib/notifications/reach";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/ui/sidebar-cookie";

/**
 * The parent portal's shell (F2: shared by `(parent)/layout.tsx` and Account
 * settings), under the platform default brand — a parent has no "home"
 * branch of their own (M16). Role gate: any signed-in `User` (spec §4.5
 * "Parent portal") — a parent with no linked child yet sees "Link your
 * child" on `/parent` itself, not a redirect (see `requireParentUser`'s
 * doc comment, `lib/auth/tenant.ts`; F3).
 */
export async function parentShell(): Promise<ShellFrame> {
  const session = await requireParentUser();
  const [defaultCollapsed, unreadNotifications, experiences] = await Promise.all([
    cookies().then((store) => store.get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1"),
    // W1: the bell's count (parents are not notified in v1 — backlog).
    unreadNotificationCount(session.user.id),
    // W5: the role switcher.
    shellExperiences(session.user.id, "parent"),
  ]);

  return {
    props: {
      experience: "parent",
      nav: navForExperience("parent", "PARENT"),
      brand: PLATFORM_BRAND,
      user: shellUser(session.user, "PARENT", await getLocale()),
      experiences,
      defaultCollapsed,
      unreadNotifications,
    },
  };
}
