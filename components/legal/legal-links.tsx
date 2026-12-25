import { useTranslations } from "next-intl";

import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Terms of Use · Privacy Policy (GO1) — the quiet pair under sign-in and sign-up, and on Account. */
export function LegalLinks({ className }: { className?: string }) {
  const t = useTranslations("Legal");
  return (
    <nav aria-label={t("nav")} className={cn("flex flex-wrap justify-center gap-x-2", className)}>
      {(["terms", "privacy"] as const).map((page) => (
        <Link
          key={page}
          href={ROUTES[page]}
          className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-text-secondary transition-ui hover:text-text-primary focus-ring"
        >
          {t(page)}
        </Link>
      ))}
    </nav>
  );
}
