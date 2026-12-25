import { getTranslations } from "next-intl/server";

import { onePerChild } from "@/app/[locale]/(parent)/parent/child-places";
import { ChildSelector } from "@/app/[locale]/(parent)/parent/child-selector";
import { MissingCenterHint } from "@/components/family/missing-center-hint";
import type { ParentChildOption } from "@/lib/auth/tenant";

/**
 * The selected child above a parent page (Y17, from the calendar's pattern):
 * the selector when there are two or more (child, branch) options, else the
 * one child's name and branch as plain text — and, under either, "Missing a
 * center?" (GO3B).
 */
export function ChildHeading(props: ChildHeadingProps) {
  return (
    <div className="flex flex-col gap-2">
      <SelectedChild {...props} />
      <MissingCenterHint />
    </div>
  );
}

type ChildHeadingProps = {
  options: ParentChildOption[];
  selected: ParentChildOption;
  /**
   * AA12 (T50, T51): one choice per child (their first option), named by the
   * child alone — for the pages that read every branch and workspace of the
   * child together (Homework & exams, Performance).
   */
  perChild?: boolean;
};

async function SelectedChild({
  options: all,
  selected: chosen,
  perChild = false,
}: ChildHeadingProps) {
  const t = await getTranslations("ParentPortal");
  const options = perChild ? onePerChild(all) : all;
  const selected = perChild ? (options.find((option) => option.linkId === chosen.linkId) ?? chosen) : chosen;
  if (perChild) {
    return options.length > 1 ? (
      <ChildSelector
        options={options.map((child) => ({ id: child.studentProfileId, label: child.childName }))}
        selectedId={selected.studentProfileId}
        label={t("childOnlyLabel")}
      />
    ) : (
      <div>
        <p className="text-xs font-medium text-text-secondary">{t("childOnlyLabel")}</p>
        <p className="text-sm text-text-primary">{selected.childName}</p>
      </div>
    );
  }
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
