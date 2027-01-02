import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { KayEduLogo } from "@/components/shared/kayedu-logo";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { FullscreenToggle } from "@/components/shell/fullscreen-toggle";
import type { ShellUser } from "@/components/shell/app-shell";
import { ExperienceSwitcher } from "@/components/shell/experience-switcher";
import { shellExperiences } from "@/components/shell/experience-switcher-data";
import { NotificationBell } from "@/components/shell/notification-bell";
import { UserMenu } from "@/components/shell/user-menu";
import { listExperiences } from "@/lib/auth/tenant";
import { DraftOwner } from "@/lib/client/form-draft";
import { Link } from "@/lib/i18n/navigation";
import { ACCOUNT_HUB_HINT, ROUTES } from "@/lib/routes";
import { hasFullscreenButtonOnHub } from "@/lib/ui/fullscreen";

/**
 * The neutral shell for pages opened from the branch hub (U1, docs/04 §5): the
 * app bar (platform name, language, role switcher, user menu) and a back link to
 * the hub — no sidebar, no branch switcher, because no branch is active there. Used by
 * Account settings and the notification inbox (W1) when opened from
 * `/select-center`.
 */
export async function HubShell({
  userId,
  user,
  unreadNotifications,
  children,
}: {
  /** W5: whose experiences the role switcher lists. */
  userId: string;
  user: ShellUser;
  /** W1: the bell's count, server-rendered (the hub has a bell too). */
  unreadNotifications: number;
  children: ReactNode;
}) {
  const [t, experiences, kinds] = await Promise.all([
    getTranslations("Shell"),
    // The hub is no experience of its own, so nothing is current here.
    shellExperiences(userId, null),
    listExperiences(userId),
  ]);

  return (
    <div className="min-h-dvh bg-canvas text-text-primary">
      <header className="sticky top-0 z-20 short:static border-b border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="flex h-16 items-center gap-2 px-3 sm:px-6">
          {/* Y23: the hub has no branch — KayEdu's logo, where the name had been. */}
          <span className="flex min-w-0 flex-1 items-center">
            <KayEduLogo size="md" className="[--logo-h:3.5rem] max-sm:[--logo-max:7rem]" />
          </span>
          <div className="content-edge-end ms-auto flex items-center sm:gap-2">
            <LocaleToggle />
            <ThemeToggle />
            {hasFullscreenButtonOnHub(kinds.map((entry) => entry.kind)) ? <FullscreenToggle /> : null}
            <NotificationBell unread={unreadNotifications} from={ACCOUNT_HUB_HINT} />
            {experiences ? <ExperienceSwitcher data={experiences} /> : null}
            <UserMenu user={user} experience={ACCOUNT_HUB_HINT} />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="p-4 outline-none sm:p-6">
        <div className="content-shell flex flex-col gap-4">
          {/* `?switch=1` keeps the hub open even for someone with a single branch. */}
          <Link
            href={`${ROUTES.selectCenter}?switch=1`}
            className="inline-flex min-h-11 w-fit items-center gap-1 rounded-lg pe-3 text-sm font-medium text-text-secondary transition-ui focus-ring hover:text-text-primary"
          >
            <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
            {t("backToHub")}
          </Link>
          <DraftOwner id={userId}>{children}</DraftOwner>
        </div>
      </main>
    </div>
  );
}
