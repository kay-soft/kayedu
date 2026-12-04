import { getTranslations } from "next-intl/server";

import { ChildSelector } from "@/app/[locale]/(parent)/parent/child-selector";
import type { ParentChildOption } from "@/lib/auth/tenant";

/**
 * The selected child above a parent page (Y17, from the calendar's pattern):
 * the selector when there are two or more (child, branch) options, else the
 * one child's name and branch as plain text.
 */
export async function ChildHeading({
  options,
  selected,
}: {
  options: ParentChildOption[];
  selected: ParentChildOption;
}) {
  const t = await getTranslations("ParentPortal");
  if (options.length > 1) {
    return (
      <ChildSelector
        options={options.map((child) => ({ id: child.studentProfileId, label: `${child.childName} · ${child.centerName}` }))}
        selectedId={selected.studentProfileId}
        label={t("childSelectorLabel")}
      />
    );
  }
  return (
    <div>
      <p className="text-xs font-medium text-text-secondary">{t("childSelectorLabel")}</p>
      <p className="text-sm text-text-primary">
        {selected.childName} · {selected.centerName}
      </p>
    </div>
  );
}

/** The `?child=` option, re-checked against the parent's own list — never trusted; the first when absent or unknown. */
export function selectedChild(options: ParentChildOption[], requested: string | undefined): ParentChildOption | null {
  return options.find((child) => child.studentProfileId === requested?.trim()) ?? options[0] ?? null;
}
