"use client";

import { createContext, startTransition, useContext, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";

import { previewStudentBulkAction, runStudentBulkAction } from "@/app/[locale]/(center)/students/bulk-actions";
import { AnswerMessage } from "@/components/shared/answer-message";
import { ActionBarButton, RowActions } from "@/components/shared/action-bar";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_STUDENT_BULK_STATE, STUDENT_BULK_MAX, type StudentBulkAct, type StudentBulkPreview } from "@/lib/validation/student-bulk";

/**
 * ADD7 (decision 8, docs/04 §31.7) — **many students at once** on the Students page,
 * while Teacher, Class or Private students is in the filter. The ticks stay while the
 * list turns its pages and are forgotten when a filter changes (the page gives a new
 * `key`). Every act asks first, with the numbers and the names the server worked out.
 */

type Ticks = { ticked: ReadonlySet<string>; full: boolean; tick: (studentProfileId: string, on: boolean) => void };
const TicksContext = createContext<Ticks | null>(null);

/** One row's box. Nothing when the list has no bulk actions. */
export function StudentTick({ studentProfileId, name }: { studentProfileId: string; name: string }) {
  const t = useTranslations("Students.bulk");
  const ticks = useContext(TicksContext);
  if (!ticks) return null;
  const on = ticks.ticked.has(studentProfileId);
  return (
    <Checkbox
      className="mt-0.5 tbl:mt-0"
      checked={on}
      disabled={!on && ticks.full}
      onCheckedChange={(next) => ticks.tick(studentProfileId, next === true)}
      aria-label={t("tick", { name })}
    />
  );
}

export function StudentBulk({
  acts,
  ids,
  total,
  teacherUserId,
  classGroupId,
  place,
  children,
}: {
  /** What this reader may do here, in the order shown. */
  acts: StudentBulkAct[];
  /** Everybody the filter finds, at most `STUDENT_BULK_MAX`. */
  ids: string[];
  total: number;
  teacherUserId: string;
  classGroupId: string;
  /** The class of the filter, or its teacher: what "Remove from class" names. */
  place: { kind: "class" | "teacher"; name: string } | null;
  children: ReactNode;
}) {
  const t = useTranslations("Students.bulk");
  const tErrors = useTranslations("Students.bulk.errors");
  const tShared = useTranslations("Shared");
  const locale = useLocale();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState<StudentBulkAct>("deactivate");
  const [preview, setPreview] = useState<StudentBulkPreview | null>(null);
  const asked = useRef(0);
  const [state, send, pending] = useGuardedActionState(runStudentBulkAction, IDLE_STUDENT_BULK_STATE);

  useActionFeedback(state, {
    success: (_status, done) => t("done", { removed: done.removed ?? 0, deactivated: done.deactivated ?? 0, deleted: done.deleted ?? 0 }),
    error: (key) => tErrors(key),
  });

  const count = ticked.size;
  const allTicked = count > 0 && ids.every((id) => ticked.has(id));
  const chosen = { ids: [...ticked].join(","), teacherUserId, classGroupId };

  async function ask(next: StudentBulkAct) {
    const turn = ++asked.current;
    setAct(next);
    setPreview(null);
    setOpen(true);
    let answer: StudentBulkPreview;
    try {
      answer = await previewStudentBulkAction({ locale, act: next, ...chosen });
    } catch {
      answer = { error: "generic" };
    }
    // Another button was pressed meanwhile: this answer is not about it.
    if (turn === asked.current) setPreview(answer);
  }

  const plan = preview?.plan;
  const nothing = plan !== undefined && plan.removed + plan.deactivated + plan.deleted === 0;

  return (
    <TicksContext.Provider
      value={{
        ticked,
        full: count >= STUDENT_BULK_MAX,
        tick: (id, on) =>
          setTicked((before) => {
            const after = new Set(before);
            if (on) after.add(id);
            else after.delete(id);
            return after;
          }),
      }}
    >
      <div
        role="group"
        aria-label={t("label")}
        className="sticky top-16 z-10 flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 short:static sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      >
        <label className="flex min-h-11 min-w-0 items-center gap-3 text-sm md:min-h-10">
          <Checkbox
            checked={allTicked}
            indeterminate={count > 0 && !allTicked}
            onCheckedChange={(next) => setTicked(next === true ? new Set(ids) : new Set())}
          />
          <span className="min-w-0 break-words" aria-live="polite">
            {count > 0 ? t("chosen", { count }) : total > ids.length ? t("selectFirst", { count: ids.length, total }) : t("selectAll", { count: total })}
          </span>
        </label>
        {count > 0 ? (
          <RowActions>
            {acts.map((name) => (
              <ActionBarButton key={name} variant={name === "delete" ? "destructive" : "outline"} disabled={pending} onClick={() => void ask(name)}>
                {t(`acts.${name}`)}
              </ActionBarButton>
            ))}
          </RowActions>
        ) : null}
      </div>

      {children}

      <DialogShell
        open={open}
        onOpenChange={setOpen}
        size="narrow"
        title={act === "remove" ? t("titles.remove", { count, place: place?.name ?? "", kind: place?.kind ?? "class" }) : t(`titles.${act}`, { count })}
        cancelLabel={tShared("keep")}
        submitLabel={nothing || preview?.error ? undefined : t(`acts.${act}`)}
        submitVariant={act === "delete" ? "destructive" : "default"}
        submitPending={pending}
        submitDisabled={!plan}
        formProps={{
          onSubmit: (event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            setOpen(false);
            setTicked(new Set());
            startTransition(() => send(formData));
          },
        }}
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="act" value={act} />
        <input type="hidden" name="ids" value={chosen.ids} />
        <input type="hidden" name="teacherUserId" value={teacherUserId} />
        <input type="hidden" name="classGroupId" value={classGroupId} />
        <div className="flex flex-col gap-3 text-sm text-text-secondary" aria-live="polite">
          {preview?.error ? <AnswerMessage answer={preview}>{tErrors(preview.error)}</AnswerMessage> : null}
          {preview ? null : (
            <p className="flex items-center gap-2">
              <Spinner />
              {t("counting")}
            </p>
          )}
          {plan ? (
            <>
              <ul className="flex flex-col gap-2 text-text-primary">
                {plan.removed > 0 ? <li>{t("plan.removed", { count: plan.removed })}</li> : null}
                {plan.deleted > 0 ? <li>{t("plan.deleted", { count: plan.deleted })}</li> : null}
                {plan.deactivated > 0 ? <li>{act === "delete" ? t("plan.kept", { count: plan.deactivated }) : t("plan.deactivated", { count: plan.deactivated })}</li> : null}
                {plan.leaves.classes + plan.leaves.sessions + plan.leaves.requests > 0 ? <li>{t("plan.leaves", plan.leaves)}</li> : null}
                {plan.deactivated > 0 ? <li>{t("plan.notBack")}</li> : null}
                {plan.unchanged > 0 ? <li>{t("plan.unchanged", { count: plan.unchanged })}</li> : null}
              </ul>
              {plan.elsewhere.length > 0 ? (
                <div className="flex flex-col gap-1 rounded-lg border border-warning/30 bg-warning-bg p-3 text-warning-fg">
                  <p className="font-medium">{act === "remove" ? t("plan.staysElsewhere", { count: plan.elsewhere.length }) : t("plan.alsoElsewhere", { count: plan.elsewhere.length })}</p>
                  <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto overscroll-contain ps-5 text-text-primary">
                    {plan.elsewhere.map((name, index) => (
                      <li key={index} className="list-disc break-words">
                        {name}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </DialogShell>
    </TicksContext.Provider>
  );
}
