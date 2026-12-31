"use client";

import { useRef, useState } from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
type Preview = {
  status: "preview";
  fingerprint: string;
  total: number;
  valid: { row: number; name: string; link: boolean; differs?: { file: string; account: string }[] }[];
  errors: Issue[];
  duplicates: Issue[];
  /** ADD6: how many are in another grade or education system than the class. */
  otherStudy?: number;
};
type Done = {
  status: "done";
  created: { row: number; name: string; linked: boolean; code?: string }[];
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
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);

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
      if (mode === "import" && preview) body.set("fingerprint", preview.fingerprint);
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
      if (answer.status === "preview") setPreview(answer);
      else {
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
              badge: row.linked ? t("linkedBadge") : null,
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

  const importable = preview?.valid.length ?? 0;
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

        {error ? <FormMessage>{error}</FormMessage> : null}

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
            <RowList
              title={t("validTitle", { count: importable })}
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
