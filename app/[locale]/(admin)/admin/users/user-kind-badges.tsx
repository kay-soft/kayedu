import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { UserKind } from "@/lib/admin-user-filters";

/** What an account is (Y19): staff, teacher, student, parent, admin — or none of them. Neutral facts, not statuses. */
export function UserKindBadges({ kinds }: { kinds: UserKind[] }) {
  const t = useTranslations("AdminUsers.filters.kinds");
  return (
    <span className="flex flex-wrap gap-1">
      {kinds.map((kind) => (
        <Badge key={kind} variant={kind === "admin" ? "brand" : "neutral"}>
          {t(kind)}
        </Badge>
      ))}
    </span>
  );
}
