"use client";

import { useRef, useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { SamePersonLine } from "@/components/center/same-person";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Radio } from "@/components/ui/radio";
import type { SamePerson } from "@/lib/validation/people";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * Import from Excel (AA9, T3 — docs/04 §11.60): a branch's Students or
 * Teachers page. **Download template**, choose the filled file, **Check
 * file** — the server reads it and shows the valid rows (a row that will be
 * linked to an existing KayEdu person says so), the rows with errors (row,
 * column, message) and the duplicates. Nothing is written until **Import N
 * rows**, which sends the same file again; then the result lists what was
 * created and what failed. Records only — no classes, no enrolments.
 * Stacked lists at every width; a full-screen sheet on a phone (DialogShell).
 *
 * ADD6: `private` is a teacher's own students into one of their classes at a
 * branch: another route, its own words (`PeopleImport.private`), and "Added" for
 * every row that is in the class, without saying who was already registered.
 */

type Kind = "students" | "teachers" | "private";
/** Where a teacher's own students go: posted with the file, and checked again there. */
type PrivatePlace = { centerId: string; classId: string };
type Issue = { row: number; name: string; column: string; message: string; params?: Record<string, string | number> };
type Question = { row: number; name: string; people: SamePerson[] };
type Preview = {
  status: "preview";
  fingerprint: string;
  total: number;
  valid: { row: number; name: string; link: boolean; differs?: { file: string; account: string }[] }[];
  errors: Issue[];
  duplicates: Issue[];
  /** ADD7: rows whose phone a teacher typed for a student here: answered here, or not imported. */
  questions?: Question[];
  /** ADD6: how many are in another grade or education system than the class. */
  otherStudy?: number;
};
type Done = {
  status: "done";
  created: { row: number; name: string; linked: boolean; same?: boolean; code?: string }[];
  failed: { row: number; name: string; message: string }[];
  skipped: number;
};
type Answer = Preview | Done | { error: string; column?: string | null };

export function PeopleImportButton({ kind, place }: { kind: Exclude<Kind, "private">; place?: undefined } | { kind: "private"; place: PrivatePlace }) {
  const t = useTranslations("PeopleImport");
  return (
    <DialogLauncher
      button={(open) => (
        <Button type="button" variant="outline" onClick={open} className="w-full sm:w-auto">
          <FileSpreadsheet className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <PeopleImportDialog {...dialog} kind={kind} place={place} />}
    />
  );
}

/** One message key, looked up where it was minted: the import's, the people forms', the name rules'. */
function useIssueText(kind: Kind) {
  const t = useTranslations("PeopleImport.errors");
  const tOwn = useTranslations("PeopleImport.private.errors");
  const tPeople = useTranslations("People.errors");
  const tName = useTranslations("PersonName.errors");
  return (key: string, params?: Record<string, string | number>): string => {
    if (kind === "private" && tOwn.has(key)) return tOwn(key);
    if (t.has(key)) return t(key, params);
    if (tPeople.has(key)) return tPeople(key);
    if (tName.has(key)) return tName(key);
    return t("generic");
  };
}

function PeopleImportDialog({
  open,
  onOpenChange,
  kind,
  place,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: Kind;
  place?: PrivatePlace;
}) {
  const t = useTranslations("PeopleImport");
  /** The private import's own words where it has them. */
  const own = kind === "private" ? ("private." as const) : "";
  const tColumns = useTranslations("PeopleImport.columns");
  const issueText = useIssueText(kind);
  const locale = useLocale();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  const setError = (text: string | null) => setFailure(text === null ? null : { text });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});

  const endpoint = place ? "/api/private-students-import" : `/api/people-import/${kind}`;
  const template = place ? `${endpoint}?${new URLSearchParams({ center: place.centerId, class: place.classId, locale })}` : `${endpoint}?locale=${locale}`;
  const columnLabel = (key: string) => (tColumns.has(key) ? tColumns(key) : key);

  async function send(mode: "preview" | "import") {
    if (!file) {
      setError(t("errors.fileMissing"));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("locale", locale);
      body.set("mode", mode);
      if (place) {
        body.set("centerId", place.centerId);
        body.set("classId", place.classId);
      }
      if (mode === "import" && preview) {
        body.set("fingerprint", preview.fingerprint);
        body.set("answers", JSON.stringify(answers));
      }
      const response = await fetch(endpoint, { method: "POST", body });
      const answer = (await response.json().catch(() => ({ error: "generic" }))) as Answer;
      if ("error" in answer) {
        setError(
          answer.error === "wrongTemplate" && answer.column
            ? t("errors.wrongTemplateColumn", { column: columnLabel(answer.column) })
            : issueText(answer.error),
        );
        if (answer.error === "fileChanged") setPreview(null);
        return;
      }
      if (answer.status === "preview") {
        setAnswers({});
        setPreview(answer);
      } else {
        setDone(answer);
        router.refresh();
      }
    } catch {
      setError(t("errors.generic"));
    } finally {
      setPending(false);
    }
  }

  function startAgain() {
    setPreview(null);
    setDone(null);
    setFile(null);
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const title = t(`title.${kind}`);

  if (done) {
    return (
      <DialogShell open={open} onOpenChange={onOpenChange} size="wide" title={title} description={t(`${own}resultDescription`)} cancelLabel={t("close")}>
        <div className="flex flex-col gap-4">
          <FormMessage tone={done.failed.length > 0 ? "warning" : "success"}>
            {t(`${own}resultSummary`, { created: done.created.length, failed: done.failed.length, skipped: done.skipped })}
          </FormMessage>
          <RowList
            title={t(`${own}createdTitle`, { count: done.created.length })}
            rows={done.created.map((row) => ({
              key: `c-${row.row}`,
              row: row.row,
              name: row.name,
              detail: row.code ? t("codeIs", { code: row.code }) : null,
              badge: row.linked ? t("linkedBadge") : row.same ? t("sameBadge") : null,
            }))}
          />
          {done.failed.length > 0 ? (
            <RowList
              tone="danger"
              title={t("failedTitle", { count: done.failed.length })}
              rows={done.failed.map((row) => ({ key: `f-${row.row}`, row: row.row, name: row.name, detail: issueText(row.message) }))}
            />
          ) : null}
          <Button type="button" variant="outline" className="w-full sm:w-fit" onClick={startAgain}>
            {t("startAgain")}
          </Button>
        </div>
      </DialogShell>
    );
  }

  const questions = preview?.questions ?? [];
  const importable = (preview?.valid.length ?? 0) + questions.filter((question) => answers[question.row]).length;
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={title}
      description={t(`description.${kind}`)}
      cancelLabel={t("cancel")}
      submitLabel={preview ? t(`${own}import`, { count: importable }) : t("check")}
      submitPending={pending}
      submitDisabled={pending || (preview !== null && importable === 0)}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          void send(preview ? "import" : "preview");
        },
      }}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-subtle p-3">
          <p className="text-sm text-text-secondary">{t("templateHint")}</p>
          <a
            href={template}
            download
            className={cn(buttonVariants({ variant: "outline" }), "w-full sm:w-fit")}
          >
            <Download className="size-4" aria-hidden />
            {t("download")}
          </a>
        </div>

        <Field id={`import-${kind}-file`} label={t("fileLabel")} hint={t(`${own}fileHint`)}>
          <Input
            ref={fileRef}
            id={`import-${kind}-file`}
            name="file"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="py-2.5"
            onChange={(event) => {
              setFile(event.currentTarget.files?.[0] ?? null);
              setPreview(null);
              setError(null);
            }}
          />
        </Field>

        {failure ? <AnswerMessage answer={failure}>{failure.text}</AnswerMessage> : null}

        {preview ? (
          <div className="flex flex-col gap-4">
            <FormMessage tone={importable > 0 ? "info" : "warning"}>
              {t("previewSummary", {
                total: preview.total,
                valid: importable,
                errors: new Set(preview.errors.map((issue) => issue.row)).size,
                duplicates: preview.duplicates.length,
              })}
            </FormMessage>
            {preview.otherStudy ? <FormMessage tone="warning">{t("private.otherStudy", { count: preview.otherStudy })}</FormMessage> : null}
            {questions.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-text-primary">{t("questionsTitle", { count: questions.length })}</h3>
                <p className="text-sm text-text-secondary">{t("questionsHint")}</p>
                <ul className="flex flex-col gap-2">
                  {questions.map((question) => (
                    <QuestionRow
                      key={question.row}
                      question={question}
                      answer={answers[question.row]}
                      onAnswer={(value) => setAnswers((current) => ({ ...current, [question.row]: value }))}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
            <RowList
              title={t("validTitle", { count: preview.valid.length })}
              rows={preview.valid.map((row) => ({
                key: `v-${row.row}`,
                row: row.row,
                name: row.name,
                badge: row.link ? t("willLink") : null,
                // BUG3 (note 12): the account and the file name different grades or systems.
                warning: row.differs?.map((half) => t("differs", half)).join(" ") ?? null,
              }))}
            />
            {preview.errors.length > 0 ? (
              <RowList
                tone="danger"
                title={t("errorsTitle", { count: new Set(preview.errors.map((issue) => issue.row)).size })}
                rows={preview.errors.map((issue, index) => ({
                  key: `e-${issue.row}-${index}`,
                  row: issue.row,
                  name: issue.name,
                  detail: `${columnLabel(issue.column)}: ${issueText(issue.message, issue.params)}`,
                }))}
              />
            ) : null}
            {preview.duplicates.length > 0 ? (
              <RowList
                tone="warning"
                title={t("duplicatesTitle", { count: preview.duplicates.length })}
                rows={preview.duplicates.map((issue) => ({
                  key: `d-${issue.row}`,
                  row: issue.row,
                  name: issue.name,
                  detail: `${columnLabel(issue.column)}: ${issueText(issue.message, issue.params)}`,
                }))}
              />
            ) : null}
            <Button type="button" variant="ghost" className="w-full sm:w-fit" onClick={startAgain}>
              <Upload className="size-4" aria-hidden />
              {t("chooseAnother")}
            </Button>
          </div>
        ) : null}
      </div>
    </DialogShell>
  );
}

/** ADD7 — "This number is already a student here: Sara, code 1023. Is it the same person?", for one row. */
function QuestionRow({ question, answer, onAnswer }: { question: Question; answer?: string; onAnswer: (value: string) => void }) {
  const t = useTranslations("PeopleImport");
  const tSame = useTranslations("PrivateStudent.same");
  const choices = [
    ...question.people.map((person) => ({
      value: person.studentProfileId,
      label: question.people.length > 1 ? tSame("yesNamed", { name: person.name, code: person.code }) : tSame("yes"),
    })),
    { value: "no", label: tSame("no") },
  ];
  return (
    <li className="rounded-lg border border-info/30 p-3">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="contents">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs font-medium text-text-secondary tabular-nums">{t("rowLabel", { row: question.row })}</span>
            <span className="min-w-0 text-sm font-medium break-words text-text-primary" dir="auto">
              {question.name}
            </span>
          </span>
          <span className="text-sm break-words text-text-secondary">
            <SamePersonLine people={question.people} />
          </span>
        </legend>
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-5">
          {choices.map((choice) => (
            <label key={choice.value} className="flex min-h-11 items-center gap-2 text-sm text-text-primary md:min-h-10">
              <Radio name={`same-${question.row}`} value={choice.value} checked={answer === choice.value} onChange={() => onAnswer(choice.value)} className="size-4 shrink-0 accent-brand" />
              {choice.label}
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}

const ROW_TONE = {
  neutral: "border-border",
  danger: "border-danger/30",
  warning: "border-warning/40",
} as const;

/** A titled list of rows — "Row 7 · Name" over a detail line; stacked at every width. */
function RowList({
  title,
  rows,
  tone = "neutral",
}: {
  title: string;
  rows: { key: string; row: number; name: string; detail?: string | null; badge?: string | null; warning?: string | null }[];
  tone?: keyof typeof ROW_TONE;
}) {
  const t = useTranslations("PeopleImport");
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
      <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
        {rows.map((item) => (
          <li key={item.key} className={cn("flex flex-col gap-1 rounded-lg border p-3", ROW_TONE[tone])}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-medium text-text-secondary tabular-nums">{t("rowLabel", { row: item.row })}</span>
              <span className="min-w-0 break-words text-sm font-medium text-text-primary" dir="auto">
                {item.name}
              </span>
              {item.badge ? <Badge variant="info">{item.badge}</Badge> : null}
            </div>
            {item.detail ? <p className="text-xs break-words text-text-secondary">{item.detail}</p> : null}
            {item.warning ? <p className="text-xs break-words text-warning-fg">{item.warning}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
