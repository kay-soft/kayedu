import { getTranslations } from "next-intl/server";

import { LinkButton } from "@/components/shared/link-button";
import { KayEduLogo } from "@/components/shared/kayedu-logo";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * The foot of every public page (Z14, D-Z14 — Explore and `/kayedu`): the
 * KayEdu mark with one line on what it is, and its links — What is KayEdu?,
 * Explore classes, Create an account (left out for someone signed in), Contact
 * us (BUG6), and the Terms of Use and the Privacy Policy (GO1). Not printed.
 * Static: it reads nothing.
 */
export async function PublicFooter({ signedIn, className }: { signedIn: boolean | null; className?: string }) {
  const t = await getTranslations("Explore.footer");

  return (
    <footer className="border-t border-border bg-surface print:hidden">
      <div className={cn("mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-6 sm:px-6 md:flex-row md:items-center md:justify-between", className)}>
        <p className="flex items-center gap-2 text-sm text-text-secondary">
          <KayEduLogo variant="mark" size="md" decorative />
          <span>{t("tagline")}</span>
        </p>
        <nav aria-label={t("nav")} className="-mx-3 flex flex-wrap items-center gap-x-1 gap-y-1">
          <LinkButton href={ROUTES.kayedu} variant="ghost" className="px-3">
            {t("about")}
          </LinkButton>
          <LinkButton href={ROUTES.explore} variant="ghost" className="px-3">
            {t("explore")}
          </LinkButton>
          {signedIn ? null : (
            <LinkButton href={ROUTES.register} variant="ghost" className="px-3">
              {t("register")}
            </LinkButton>
          )}
          <LinkButton href={ROUTES.contact} variant="ghost" className="px-3">
            {t("contact")}
          </LinkButton>
          <LinkButton href={ROUTES.terms} variant="ghost" className="px-3">
            {t("terms")}
          </LinkButton>
          <LinkButton href={ROUTES.privacy} variant="ghost" className="px-3">
            {t("privacy")}
          </LinkButton>
        </nav>
      </div>
    </footer>
  );
}
