"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { remindYearLaterAction } from "@/app/[locale]/account/year-actions";
import { YearEndChoice, type YearPromptView } from "@/components/student/year-end-choice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The year-end dialog (Y18, D-Y18): on the first page of each sign-in, after
 * the rating pop-up when both apply (the shell passes `null` while ratings are
 * pending), "The 2025/26 school year has ended. Move to Grade 10?" with
 * **Move to Grade 10** · **Stay in Grade 9** · **Remind me later**.
 *
 * Like the rating pop-up it is answered, not dismissed: no close button,
 * Escape and an outside click do nothing. Remind me later writes nothing to
 * the database — a cookie for this sign-in only (`remindYearLaterAction`) —
 * so the next sign-in asks again. After Move or Stay it says what happened
 * and closes on Done.
 *
 * The shell always renders this component (with `null` when nothing is owed),
 * so it keeps its place in the tree — and its result — when the decision's
 * revalidation re-renders the shell without a prompt.
 */
export function YearEndDialog({ prompt }: { prompt: YearPromptView | null }) {
  const t = useTranslations("YearEnd");
  const locale = useLocale();
  const [view, setView] = useState(prompt);
  const [closed, setClosed] = useState(false);

  // A new prompt (a first one after the rating pop-up, or another year) replaces the kept one.
  if (prompt && (prompt.systemId !== view?.systemId || prompt.yearKey !== view?.yearKey)) {
    setView(prompt);
    setClosed(false);
  }
  if (!view || closed) return null;

  const later = (
    <form action={remindYearLaterAction} onSubmit={() => setClosed(true)} className="w-full sm:w-auto">
      <input type="hidden" name="locale" value={locale} />
      <Button type="submit" variant="ghost" className="h-11 w-full px-4 sm:w-auto md:dense:h-10">
        {t("later")}
      </Button>
    </form>
  );
  const done = (
    <Button type="button" className="h-11 w-full px-4 sm:w-fit md:dense:h-10" onClick={() => setClosed(true)}>
      {t("done")}
    </Button>
  );

  return (
    <Dialog open onOpenChange={() => undefined} disablePointerDismissal>
      <DialogContent showClose={false}>
        <DialogHeader className="pe-4 sm:pe-6">
          <DialogTitle>{t("title", { year: view.year })}</DialogTitle>
          <DialogDescription>{t("question", { grade: view.toGrade })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t("accountOnly", { grade: view.fromGrade })}</p>
          <YearEndChoice prompt={view} later={later} done={done} fromDialog />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
