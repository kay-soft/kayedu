"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { confirmPromotionAction } from "@/app/[locale]/(center)/students/actions";
import { DialogShell } from "@/components/shared/dialog-shell";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Ltr } from "@/components/shared/ltr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PROMOTION_UNDO_DAYS } from "@/lib/promotion";
import { matchesPerson } from "@/lib/search";
import { IDLE_PEOPLE_STATE } from "@/lib/validation/people";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type PreviewStudent = {
  id: string;
  code: string;
  name: string;
  /** The name in the other language — found by, never shown. */
  altName: string;
  /** The student's own account grade, only when it differs from the branch's. */
  accountGrade: string | null;
  activeEnrollments: number;
};

/**
 * Steps 2 and 3 — the preview and the confirm (docs/04 §11.23). Every active
 * student at this branch in the From grade, all ticked; untick to leave
 * someone out; search narrows the list, and Select all / none act on what the
 * search shows. Nothing is written until the confirmation dialog's Promote
 * (Y7, D-Y07): it repeats what will happen — "Move 34 students from Grade 9
 * to Grade 10 at Downtown. Their enrolments stay. You can undo this for 14
 * days." — and Promote stays disabled until "I've checked this list" is
 * ticked. It posts exactly the ticked ids; the server then re-checks each is
 * still active and still in the From grade, and that To is still From's next
 * grade.
 *
 * It states what promotion never touches. The rows say enrolments are kept
 * because they are: only this branch's grade on file moves.
 */
export function PromotionPreview({
  students,
  fromId,
  toId,
  fromLabel,
  toLabel,
  branchName,
}: {
  students: PreviewStudent[];
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel: string;
  /** This branch's name, for the confirmation's sentence. */
  branchName: string;
}) {
  const t = useTranslations("Students.promote");
  const tErrors = useTranslations("People.errors");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(confirmPromotionAction, IDLE_PEOPLE_STATE);
  useActionFeedback(state, {
    success: (_status, answer) =>
      t("done", { count: answer.count ?? 0, days: PROMOTION_UNDO_DAYS }) + (answer.skipped ? ` ${t("doneSkipped", { skipped: answer.skipped })}` : ""),
  });
  // The action state the dialog was opened on: a finished confirm (success or
  // refusal) produces a new state, which closes the dialog by itself; its
  // message shows above the list.
  const [openedOn, setOpenedOn] = useState<typeof state | null>(null);
  const confirming = openedOn !== null && openedOn === state;
  const [checkedList, setCheckedList] = useState(false);
  // Unticked rather than ticked: a fresh preview is "everyone", and a row that
  // vanishes after a promotion simply stops mattering.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");

  // AA14: by the one person search (`lib/search.ts`).
  const visible = useMemo(
    () => students.filter((student) => matchesPerson(query, { names: [student.name, student.altName], codes: [student.code] })),
    [students, query],
  );

  const ticked = students.filter((student) => !unticked.has(student.id));

  function setMany(ids: string[], checked: boolean) {
    setUnticked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-4">

      {state.error ? <AnswerMessage answer={state}>{tErrors.has(state.error) ? tErrors(state.error) : tErrors("generic")}</AnswerMessage> : null}

      {students.length === 0 ? (
        <FormMessage tone="info">{t("noStudents", { from: fromLabel })}</FormMessage>
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="relative sm:max-w-xs sm:flex-1">
              <label htmlFor="promote-search" className="sr-only">
                {t("searchLabel")}
              </label>
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
                aria-hidden
              />
              <Input
                id="promote-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("searchPlaceholder")}
                autoComplete="off"
                className="ps-9"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => setMany(visible.map((student) => student.id), true)}
              >
                {t("selectAll")}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => setMany(visible.map((student) => student.id), false)}
              >
                {t("selectNone")}
              </Button>
            </div>
          </div>

          <p className="text-sm text-text-secondary" aria-live="polite">
            {t("selectedCount", { selected: ticked.length, total: students.length })}
          </p>

          {visible.length === 0 ? (
            <FormMessage tone="info">{t("noSearchMatches")}</FormMessage>
          ) : (
            <ul className="flex flex-col gap-2">
              {visible.map((student) => {
                const checked = !unticked.has(student.id);
                return (
                  <li key={student.id}>
                    <label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 transition-ui-fast hover:bg-surface-hover has-[[data-checked]]:border-brand/40 has-[[data-checked]]:bg-brand/5">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(next) => setMany([student.id], next === true)}
                        aria-label={t("tick", { name: student.name })}
                        className="mt-0.5"
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-1 md:flex-row md:items-center md:gap-4">
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <Badge variant="brand">
                            <Ltr>{student.code}</Ltr>
                          </Badge>
                          <span className="min-w-0 break-words text-sm font-medium text-text-primary">{student.name}</span>
                        </span>
                        {student.accountGrade ? (
                          <Badge variant="warning" className="w-fit">
                            {t("accountSays", { grade: student.accountGrade })}
                          </Badge>
                        ) : null}
                        <span className="text-xs text-text-secondary md:w-60 md:text-end">
                          {student.activeEnrollments > 0
                            ? t("enrollments", { count: student.activeEnrollments })
                            : t("noEnrollments")}
                          {" · "}
                          {t("enrollmentKept")}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <p className="text-xs text-text-secondary">{t("confirmNote", { days: PROMOTION_UNDO_DAYS })}</p>
            <Button
              type="button"
              className="h-11 w-full sm:w-fit"
              disabled={ticked.length === 0}
              onClick={() => {
                setCheckedList(false);
                setOpenedOn(state);
              }}
            >
              <ArrowUpRight className="size-4" aria-hidden />
              {t("confirm", { count: ticked.length, from: fromLabel, to: toLabel })}
            </Button>
          </div>

          <DialogShell
            open={confirming}
            onOpenChange={(next) => setOpenedOn(next ? state : null)}
            size="narrow"
            title={t("confirmTitle")}
            description={t("confirmSentence", {
              count: ticked.length,
              from: fromLabel,
              to: toLabel,
              branch: branchName,
              days: PROMOTION_UNDO_DAYS,
            })}
            formProps={{ action: formAction, noValidate: true }}
            cancelLabel={t("confirmBack")}
            submitLabel={t("confirmYes")}
            submitPending={pending}
            submitDisabled={!checkedList || ticked.length === 0}
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="fromGradeId" value={fromId} />
            <input type="hidden" name="toGradeId" value={toId} />
            {ticked.map((student) => (
              <input key={student.id} type="hidden" name="studentIds" value={student.id} />
            ))}
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-primary">
              <Checkbox checked={checkedList} onCheckedChange={(next) => setCheckedList(next === true)} />
              {t("checkedList")}
            </label>
          </DialogShell>
        </>
      )}
    </div>
  );
}
