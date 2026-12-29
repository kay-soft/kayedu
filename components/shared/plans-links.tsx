import { Building2, Presentation } from "lucide-react";
import { useTranslations } from "next-intl";

import { LinkButton } from "@/components/shared/link-button";
import { ROUTES } from "@/lib/routes";

/** Under the sign-up card: straight to what KayEdu costs, for a center or for a teacher. */
export function PlansLinks() {
  const t = useTranslations("Auth.about");
  return (
    <nav aria-label={t("plansTitle")} className="mt-4 flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <p className="text-sm font-medium text-text-primary">{t("plansTitle")}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <LinkButton href={ROUTES.plansOf("center")} className="w-full sm:flex-1">
          <Building2 className="size-4" aria-hidden />
          {t("plansCenter")}
        </LinkButton>
        <LinkButton href={ROUTES.plansOf("premium")} className="w-full sm:flex-1">
          <Presentation className="size-4" aria-hidden />
          {t("plansTeacher")}
        </LinkButton>
      </div>
    </nav>
  );
}
