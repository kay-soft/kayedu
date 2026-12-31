import type { AssessmentType } from "@prisma/client";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * ADD5 (D-ADD5-8): the reason beside an absence — "Came, but was not let in:
 * homework not done". The badge stays Absent; this is never colour alone.
 */
export function NotLetInNote({ type, className }: { type: AssessmentType; className?: string }) {
  const t = useTranslations("RequiredEntry");
  return (
    <p className={cn("text-xs break-words text-warning-fg", className)} data-not-let-in>
      {t("cameNotLetIn", { type })}
    </p>
  );
}
