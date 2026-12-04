import { useTranslations } from "next-intl";

import { LinkButton } from "@/components/shared/link-button";
import { ROUTES } from "@/lib/routes";

/**
 * "Continue as guest" (Y1, D-Y01): the secondary way past sign-in and
 * sign-up — the public Explore pages (F5). A ghost link under the form's main
 * button; it carries nothing (no `next`, no form state) and signs no one in.
 */
export function GuestLink() {
  const t = useTranslations("Auth.guest");
  return (
    <LinkButton href={ROUTES.explore} variant="ghost" className="w-full">
      {t("link")}
    </LinkButton>
  );
}
