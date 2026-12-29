import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { PublicFooter } from "@/components/explore/public-footer";
import { SessionSwitch } from "@/components/explore/session-switch";
import { LinkButton } from "@/components/shared/link-button";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { KayEduLogo } from "@/components/shared/kayedu-logo";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Explore's card grids use a wide screen by adding columns (UI1, D-UI1-1, docs/04 §19.1). `/kayedu` keeps its bands' own width. */
const PUBLIC_WIDE = "2xl:max-w-7xl 3xl:max-w-[100rem] 4xl:max-w-[128rem]";

/**
 * The public shell (F5, docs/04 §11.24): the chrome of the Explore pages a
 * guest browses without an account — the KayEdu mark, What is KayEdu? (Z14),
 * Explore, Plans, the language toggle, and Sign in / Create account (or "Go to my
 * dashboard" for someone already signed in, which goes through `/` and so
 * lands exactly where it always did) — and the footer (Z14). Below `md` the
 * header is two rows (mark, What is KayEdu? and the toggle, then the nav full
 * width), so nothing is squeezed under 44px at 375px.
 *
 * Z14 (D-Z14): `signedIn` is `null` on a page rendered once for everyone (the
 * static `/kayedu`) — it reads no session, so it starts with the guest links
 * and the browser asks whether to show "Go to my dashboard" (`SessionSwitch`).
 * `bleed` hands the page the full width (its own bands set their columns);
 * `onKayEdu` marks What is KayEdu? as the page you are on.
 */
export async function PublicShell({
  signedIn,
  bleed,
  onKayEdu,
  children,
}: {
  signedIn: boolean | null;
  bleed?: boolean;
  onKayEdu?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations("Explore.shell");
  const member = (
    <LinkButton href="/" variant="default">
      {t("dashboard")}
    </LinkButton>
  );
  const guest = (
    <span className="flex items-center gap-1 md:gap-2">
      <LinkButton href={ROUTES.login} variant="ghost" className="px-2 md:px-3">
        {t("signIn")}
      </LinkButton>
      <LinkButton href={ROUTES.register} variant="default" className="px-3 md:px-4">
        {t("register")}
      </LinkButton>
    </span>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary">
      <header className="border-b border-border bg-surface print:hidden">
        <div className={cn("mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 pt-1 pb-2 sm:px-6 md:gap-x-4 md:pb-1", !bleed && PUBLIC_WIDE)}>
          <Link href={ROUTES.explore} className="flex min-h-11 items-center rounded-lg focus-ring" aria-label={t("home")}>
            {/* BUG9: it fills the bar, 4px from each edge. On a phone the two toggles
                share its row (AA3), so a wider logo would be drawn smaller there. */}
            <KayEduLogo size="md" className="[--logo-h:4.5rem] max-md:[--logo-h:3.5rem] max-md:[--logo-max:7rem] md:max-lg:[--logo-max:8.5rem]" />
          </Link>

          <LinkButton
            href={ROUTES.kayedu}
            variant="ghost"
            aria-current={onKayEdu ? "page" : undefined}
            className="ms-auto px-2 md:ms-0 md:px-3"
          >
            {t("about")}
          </LinkButton>

          {/* AA3: light/dark beside the language, the two as one block. */}
          <span className="flex items-center md:order-last">
            <LocaleToggle />
            <ThemeToggle />
          </span>

          <nav
            aria-label={t("nav")}
            className="flex w-full items-center justify-between gap-2 md:w-auto md:flex-1 md:justify-end"
          >
            <span className="flex items-center md:me-auto">
              <LinkButton href={ROUTES.explore} variant="ghost" className="px-2 md:px-3">
                {t("explore")}
              </LinkButton>
              <LinkButton href={ROUTES.plans} variant="ghost" className="px-2 md:px-3">
                {t("plans")}
              </LinkButton>
            </span>
            {signedIn === null ? <SessionSwitch guest={guest} member={member} /> : signedIn ? member : guest}
          </nav>
        </div>
      </header>

      {bleed ? (
        <main className="flex flex-1 flex-col">{children}</main>
      ) : (
        <main className={cn("mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8", PUBLIC_WIDE)}>
          {children}
        </main>
      )}

      <PublicFooter className={bleed ? undefined : PUBLIC_WIDE} />
    </div>
  );
}
