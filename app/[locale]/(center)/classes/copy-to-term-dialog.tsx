"use client";

import { useEffect, useMemo, useState, useTransition, type FormEvent } from "react";
import { ArrowLeft, CheckCircle2, CopyPlus, XCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  copyClassAction,
  listCopyClassesAction,
  previewClassCopyAction,
} from "@/app/[locale]/(center)/classes/copy-actions";
import type { SelectOption } from "@/components/center/class-fields";
import { ClassPeriodFields, type ClassPeriodValue, type TermOption } from "@/components/center/class-period-fields";
import { ToggleRow } from "@/components/settings/toggle-row";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogLauncher, DialogShell, FormSection } from "@/components/shared/dialog-shell";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { SlotConflictNotice } from "@/components/shared/slot-conflicts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import { useDraftState } from "@/lib/client/form-draft";
import { useRouter } from "@/lib/i18n/navigation";
import { slotQuestion } from "@/lib/slot-answer";
import {
  COPY_CLASSES_LIMIT,
  type ClassCopyPreviewRow,
  type ClassCopyState,
  type CopyClassOption,
} from "@/lib/validation/class-copy";

type CopyToTermProps = {
  teachers: SelectOption[];
  /** The list page's own filter catalog (grades and education systems). */
  catalog: CatalogPickerData;
  /** Every term, for the filter; an inactive one may still group classes. */
  allTerms: SelectOption[];
  /** Active terms that are not over — where classes may be copied. */
  targetTerms: TermOption[];
  todayIso: string;
};

/**
 * "Copy to next term" on the Classes page (AA5, T13, D-AA5-3; docs/04 §11.15)
 * — three steps in one dialog, so nothing is written before the person has
 * seen what it makes:
 *
 * 1. **Choose** — the term (or typed dates), the classes (a checkbox list with
 *    filters and Select all) and whether their students come along (on).
 * 2. **Check** — one card per class: the sessions it would have, its students
 *    against its seats, its room and teacher clashes with their own "I
 *    understand" tick. A class with an unticked clash, or one that cannot be
 *    copied, is simply left out; the button says how many go.
 * 3. **Done** — one class after another, each its own write: what was made,
 *    who did not fit and why, and what failed (the others still went through).
 *
 * The old classes are not touched; the first step says so.
 */
export function CopyToTermDialog(props: CopyToTermProps) {
  const t = useTranslations("Classes.copy");
  return (
    <DialogLauncher
      draft="copy-to-term"
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <CopyPlus className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <CopyToTermContent {...dialog} {...props} />}
    />
  );
}

type Result = { classGroupId: string; state: ClassCopyState };
type StateFilter = "active" | "inactive" | "all";

const ANY = "";

function CopyToTermContent({
  open,
  onOpenChange,
  teachers,
  catalog,
  allTerms,
  targetTerms,
  todayIso,
}: CopyToTermProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("Classes.copy");
  const tFilters = useTranslations("Classes.filters");
  const tFields = useTranslations("Classes.fields");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const router = useRouter();

  const [classes, setClasses] = useState<CopyClassOption[] | null>(null);
  const [failure, setFailure] = useState<{ key: string; question: string | null } | null>(null);

  // What the person chose survives a language switch; a preview is worked out again.
  const [period, setPeriod] = useDraftState<ClassPeriodValue>("copyPeriod", { startDate: "", endDate: "", termId: "" });
  const [chosen, setChosen] = useDraftState<string[]>("copyClasses", []);
  const [moveStudents, setMoveStudents] = useDraftState("copyMoveStudents", true);
  const [termId, setTermId] = useDraftState("copyFilterTerm", ANY);
  const [teacherId, setTeacherId] = useDraftState("copyFilterTeacher", ANY);
  const [gradeId, setGradeId] = useDraftState("copyFilterGrade", ANY);
  const [systemId, setSystemId] = useDraftState("copyFilterSystem", ANY);
  const [state, setState] = useDraftState<StateFilter>("copyFilterState", "active");

  const [chosenStep, setStep] = useState<"choose" | "check" | "done">("choose");
  const [checkedCopy, setPreview] = useState<{ question: string; period: string; rows: ClassCopyPreviewRow[] } | null>(null);
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [going, setGoing] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    listCopyClassesAction(locale)
      .then((list) => {
        if (!live) return;
        if (list.classes) setClasses(list.classes);
        else setFailure({ key: list.error ?? "failed", question: null });
      })
      .catch(() => {
        if (live) setFailure({ key: "failed", question: null });
      });
    return () => {
      live = false;
    };
  }, [locale]);

  const byId = useMemo(() => new Map((classes ?? []).map((row) => [row.id, row])), [classes]);
  const listed = (classes ?? []).filter(
    (row) =>
      (termId === ANY || row.termId === termId) &&
      (teacherId === ANY || row.teacherId === teacherId) &&
      (gradeId === ANY || row.gradeId === gradeId) &&
      (systemId === ANY || row.educationSystemId === systemId) &&
      (state === "all" || row.active === (state === "active")),
  );
  const chosenSet = new Set(chosen);
  const allListedChosen = listed.length > 0 && listed.every((row) => chosenSet.has(row.id));
  const tooMany = chosen.length > COPY_CLASSES_LIMIT;

  function toggle(id: string, on: boolean) {
    setChosen(on ? [...chosen, id] : chosen.filter((entry) => entry !== id));
  }

  function toggleListed() {
    const ids = new Set(listed.map((row) => row.id));
    setChosen(allListedChosen ? chosen.filter((id) => !ids.has(id)) : [...new Set([...chosen, ...ids])]);
  }

  const target = { termId: period.termId ?? "", startDate: period.startDate, endDate: period.endDate };
  // BUG2 (note 4) — a check, and a refusal, are about the period and the classes they were asked for:
  // once either changes, the refusal goes and a late check does not open the next step.
  const question = slotQuestion({ target, chosen });
  const preview = checkedCopy?.question === question ? checkedCopy : null;
  const step = chosenStep === "check" && !preview ? "choose" : chosenStep;
  const error = failure && (failure.question === null || failure.question === question) ? failure.key : null;
  const reason = (key: string) => (t.has(`reasons.${key}`) ? t(`reasons.${key}`) : t("reasons.failed"));

  const copyable = (preview?.rows ?? []).filter((row) => !row.refusal);
  const waiting = copyable.filter((row) => row.conflicts.length > 0 && !confirmed.has(row.classGroupId));
  const ready = copyable.filter((row) => !waiting.includes(row));

  function confirm(classGroupId: string, on: boolean) {
    const next = new Set(confirmed);
    if (on) next.add(classGroupId);
    else next.delete(classGroupId);
    setConfirmed(next);
  }

  function check() {
    startTransition(async () => {
      try {
        const answer = await previewClassCopyAction({ locale, target, classGroupIds: chosen });
        if (!answer.rows) {
          setFailure({ key: answer.error ?? "failed", question });
          return;
        }
        setFailure(null);
        setConfirmed(new Set());
        setPreview({ question, period: answer.period ?? "", rows: answer.rows });
        setStep("check");
      } catch {
        setFailure({ key: "failed", question });
      }
    });
  }

  function copy() {
    const rows = ready;
    setResults([]);
    setGoing(rows.length);
    setStep("done");
    startTransition(async () => {
      for (const row of rows) {
        let outcome: ClassCopyState;
        try {
          outcome = await copyClassAction({
            locale,
            target,
            classGroupId: row.classGroupId,
            moveStudents,
            confirmConflicts: row.conflicts.length > 0,
          });
        } catch {
          outcome = { ok: false, error: "failed" };
        }
        setResults((current) => [...current, { classGroupId: row.classGroupId, state: outcome }]);
      }
      router.refresh();
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === "choose") check();
    else if (step === "check") copy();
  }

  // A copy under way is finished, not abandoned: the rest of the list would be silently skipped.
  function close(next: boolean) {
    if (!next && step === "done" && pending) return;
    onOpenChange(next);
  }

  const submit =
    step === "choose"
      ? { label: t("check"), disabled: chosen.length === 0 || tooMany || period.startDate === "" || period.endDate === "" }
      : step === "check"
        ? { label: t("copy", { count: ready.length }), disabled: ready.length === 0 }
        : undefined;

  return (
    <DialogShell
      open={open}
      onOpenChange={close}
      size="wide"
      title={t("title")}
      description={step === "check" ? t("checkDescription", { period: preview?.period ?? "" }) : t("description")}
      formProps={{ onSubmit, noValidate: true }}
      cancelLabel={step === "done" ? t("close") : tCommon("cancel")}
      submitLabel={submit?.label}
      submitDisabled={submit?.disabled}
      submitPending={pending}
      footerExtra={
        step === "check" ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full px-4 sm:w-auto md:h-10"
            onClick={() => setStep("choose")}
            disabled={pending}
          >
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
            {t("back")}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <AnswerMessage answer={failure}>{reason(error)}</AnswerMessage> : null}

        {/* Hidden, not unmounted, after the first step: Back finds it as it was. */}
        <div className={step === "choose" ? "flex flex-col gap-3" : "hidden"}>
          <ClassPeriodFields
            idPrefix="copy"
            terms={targetTerms}
            defaultValue={period}
            minIso={todayIso}
            onChange={setPeriod}
          />

          <FormSection title={t("classesTitle")} description={t("classesHint")} wide>
            <FieldGrid cols={3}>
              <FilterSelect id="copy-filter-term" label={t("filterTerm")} value={termId} onChange={setTermId} options={allTerms} />
              <FilterSelect
                id="copy-filter-teacher"
                label={tFilters("teacher")}
                value={teacherId}
                onChange={setTeacherId}
                options={teachers}
              />
              <FilterSelect
                id="copy-filter-system"
                label={tFields("educationSystem")}
                value={systemId}
                onChange={setSystemId}
                options={catalog.systems}
              />
              <FilterSelect
                id="copy-filter-grade"
                label={tFields("grade")}
                value={gradeId}
                onChange={setGradeId}
                options={catalog.grades}
              />
              <Field id="copy-filter-state" label={tCommon("status")}>
                <Select id="copy-filter-state" value={state} onValueChange={(next) => setState(next as StateFilter)}>
                  <option value="active">{tCommon("active")}</option>
                  <option value="inactive">{tCommon("inactive")}</option>
                  <option value="all">{tFilters("all")}</option>
                </Select>
              </Field>
            </FieldGrid>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-text-secondary" aria-live="polite">
                {t("chosen", { count: chosen.length })}
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full px-4 sm:w-auto md:h-10"
                onClick={toggleListed}
                disabled={listed.length === 0}
              >
                {allListedChosen ? t("clearListed") : t("selectListed", { count: listed.length })}
              </Button>
            </div>
            {tooMany ? <FormMessage tone="warning">{t("tooMany", { max: COPY_CLASSES_LIMIT })}</FormMessage> : null}

            {classes === null && !error ? (
              <p className="flex items-center gap-2 py-4 text-sm text-text-muted" role="status">
                <Spinner />
                {t("loading")}
              </p>
            ) : listed.length === 0 ? (
              <p className="py-4 text-sm text-text-muted">{t("none")}</p>
            ) : (
              <ul className="grid gap-2 @2xl:grid-cols-2">
                {listed.map((row) => (
                  <li key={row.id}>
                    <label
                      htmlFor={`copy-class-${row.id}`}
                      className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2 hover:bg-surface-hover"
                    >
                      <Checkbox
                        id={`copy-class-${row.id}`}
                        className="mt-0.5"
                        checked={chosenSet.has(row.id)}
                        onCheckedChange={(on) => toggle(row.id, on === true)}
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium break-words text-text-primary">{row.label}</span>
                        <span className="text-xs text-text-secondary">
                          <bdi>{row.teacherName}</bdi>
                        </span>
                        <span className="text-xs text-text-muted">
                          {[row.termName, row.period, t("students", { count: row.students })].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {row.active ? null : (
                        <Badge variant="neutral" className="ms-auto shrink-0">
                          {tCommon("inactive")}
                        </Badge>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>

          <ToggleRow
            name="moveStudents"
            label={t("moveStudents")}
            description={t("moveStudentsHint")}
            checked={moveStudents}
            onCheckedChange={setMoveStudents}
          />
          <FormMessage tone="info">{t("oldStay")}</FormMessage>
        </div>

        {step === "check" && preview ? (
          <>
            {waiting.length > 0 ? <FormMessage tone="warning">{t("waiting", { count: waiting.length })}</FormMessage> : null}
            <ul className="flex flex-col gap-3">
              {preview.rows.map((row) => (
                <li key={row.classGroupId} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                  <ClassHeading row={byId.get(row.classGroupId)} />
                  {row.refusal ? (
                    <FormMessage>{reason(row.refusal)}</FormMessage>
                  ) : (
                    <>
                      <p className="text-sm text-text-secondary">
                        {[
                          t("sessions", { count: row.sessions }),
                          moveStudents ? t("studentsMove", { count: row.students }) : t("studentsStay"),
                        ].join(" · ")}
                      </p>
                      {row.sessions === 0 ? <FormMessage tone="warning">{t("noSessions")}</FormMessage> : null}
                      {moveStudents && row.seats > 0 && row.students > row.seats ? (
                        <FormMessage tone="warning">{t("seatsShort", { seats: row.seats, students: row.students })}</FormMessage>
                      ) : null}
                      <SlotConflictNotice
                        idPrefix={`copy-${row.classGroupId}`}
                        conflicts={row.conflicts}
                        confirmed={confirmed.has(row.classGroupId)}
                        onConfirmedChange={(on) => confirm(row.classGroupId, on)}
                        labels={{ confirm: t("confirmConflicts") }}
                      />
                      {row.moreConflicts > 0 ? (
                        <p className="text-xs text-text-muted">{t("moreConflicts", { count: row.moreConflicts })}</p>
                      ) : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {step === "done" ? (
          <>
            <p className="flex items-center gap-2 text-sm font-medium text-text-primary" role="status">
              {pending ? <Spinner /> : null}
              {pending
                ? t("progress", { done: results.length, total: going })
                : t("finished", { done: results.filter((row) => row.state.ok).length, total: going })}
            </p>
            <ul className="flex flex-col gap-2">
              {results.map((row) => (
                <ResultCard
                  key={row.classGroupId}
                  heading={<ClassHeading row={byId.get(row.classGroupId)} />}
                  outcome={row.state}
                  moveStudents={moveStudents}
                  reason={reason}
                />
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </DialogShell>
  );
}

/** One of the picker's filters: All, then the options. */
function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
}) {
  const tFilters = useTranslations("Classes.filters");
  return (
    <Field id={id} label={label}>
      <Select id={id} value={value} onValueChange={onChange}>
        <option value={ANY}>{tFilters("all")}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function ResultCard({
  heading,
  outcome,
  moveStudents,
  reason,
}: {
  heading: React.ReactNode;
  outcome: ClassCopyState;
  moveStudents: boolean;
  reason: (key: string) => string;
}) {
  const t = useTranslations("Classes.copy");
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <div className="flex items-start gap-2">
        {outcome.ok ? (
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden />
        ) : (
          <XCircle className="mt-0.5 size-4 shrink-0 text-danger-fg" aria-hidden />
        )}
        {heading}
      </div>
      {!outcome.ok ? (
        <FormMessage>{reason(outcome.error)}</FormMessage>
      ) : (
        <>
          <p className="text-sm text-text-secondary">
            {[
              t("sessions", { count: outcome.sessions }),
              ...(moveStudents ? [t("studentsMoved", { count: outcome.enrolled })] : []),
            ].join(" · ")}
          </p>
          {outcome.skipped.length > 0 ? (
            <div className="flex flex-col gap-1 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm text-warning-fg">
              <p className="font-medium">{t("skipped", { count: outcome.skipped.length })}</p>
              <ul className="flex flex-col gap-1 ps-5">
                {outcome.skipped.map((student, index) => (
                  <li key={index} className="list-disc text-text-primary">
                    <bdi>{student.name}</bdi> — {reason(student.reason)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

function ClassHeading({ row }: { row: CopyClassOption | undefined }) {
  if (!row) return null;
  return (
    <p className="min-w-0 text-sm">
      <span className="font-medium break-words text-text-primary">{row.label}</span>{" "}
      <bdi className="text-text-secondary">{row.teacherName}</bdi>
    </p>
  );
}
