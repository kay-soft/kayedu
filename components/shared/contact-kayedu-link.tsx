import { Mail, Tags } from "lucide-react";
import { useTranslations } from "next-intl";

import { LinkButton } from "@/components/shared/link-button";
import type { PlanKey } from "@/lib/plans";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * **Every "contact KayEdu to subscribe" in the app is this link (BUG6,
 * D-BUG6-6)**: it opens the contact page with the package already chosen.
 * `plans` adds "See plans" beside it. A sentence that says "contact KayEdu"
 * never stands alone: put this under it.
 */
export function ContactKayEduLink({
  plan,
  plans = false,
  label,
  className,
}: {
  plan: PlanKey;
  /** Also offer the Plans section of What is KayEdu. */
  plans?: boolean;
  /** Another wording for the button; "Contact KayEdu" when left out. */
  label?: string;
  className?: string;
}) {
  const t = useTranslations("ContactLink");
  return (
    <div className={cn("flex flex-col gap-2 sm:flex-row sm:flex-wrap", className)}>
      <LinkButton href={ROUTES.contactAbout(plan)} className="w-full sm:w-fit" data-contact-plan={plan}>
        <Mail className="size-4" aria-hidden />
        {label ?? t("contact")}
      </LinkButton>
      {plans ? (
        <LinkButton href={ROUTES.plans} variant="ghost" className="w-full sm:w-fit">
          <Tags className="size-4" aria-hidden />
          {t("plans")}
        </LinkButton>
      ) : null}
    </div>
  );
}
