import { useTranslations } from "next-intl";
import { Info } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * "What is KayEdu?" (Z14, D-Z14) — under the sign-in and sign-up cards, for
 * someone who arrived from an ad or a link and has not decided yet. A quiet
 * text link (44px tall for a thumb), never a second call to action.
 */
export function AboutKayEduLink() {
  const t = useTranslations("Auth.about");
  return (
    <p className="mt-4 flex justify-center">
      <Link
        href={ROUTES.kayedu}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-text-secondary transition-ui hover:text-text-primary focus-ring"
      >
        <Info aria-hidden className="size-4" />
        {t("link")}
      </Link>
    </p>
  );
}
