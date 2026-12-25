"use client";

import { useLocale, useTranslations } from "next-intl";

import { remindYearLaterAction } from "@/app/[locale]/account/year-actions";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import type { GradeBlockerView } from "@/lib/validation/school-year";

/**
 * Y18 (D-Y18): why the account grade can't change yet — the running classes
 * of the current grade, each with **Leave class** (its My classes page, where
 * U8's Leave dialog is). Inside the year-end dialog (`fromDialog`) the link is
 * a form: it first answers "Remind me later" for this sign-in, so the class
 * page opens without the dialog in the way.
 */
export function GradeBlockers({ blockers, fromDialog = false }: { blockers: GradeBlockerView[]; fromDialog?: boolean }) {
  const t = useTranslations("YearEnd.blockers");
  const locale = useLocale();
  if (blockers.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <FormMessage>{t("title")}</FormMessage>
      <p className="text-sm text-text-secondary">{t("body")}</p>
      <ul className="flex flex-col gap-2">
        {blockers.map((blocker) => (
          <li
            key={blocker.key}
            className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="break-words text-sm font-medium text-text-primary">{blocker.className}</p>
              <p className="truncate text-xs text-text-secondary">{blocker.branch}</p>
            </div>
            {fromDialog ? (
              <form action={remindYearLaterAction} className="w-full sm:w-auto">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="next" value={blocker.href} />
                <Button type="submit" variant="outline" className="h-11 w-full sm:w-auto md:dense:h-10">
                  {t("leave")}
                </Button>
              </form>
            ) : (
              <LinkButton href={blocker.href} className="w-full sm:w-auto">
                {t("leave")}
              </LinkButton>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
