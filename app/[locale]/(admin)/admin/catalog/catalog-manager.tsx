"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Library, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { formatDayMonth, formatMoney, formatMonthName, formatNumber } from "@/lib/format";

import {
  createCatalogEntryAction,
  deleteCatalogEntryAction,
  moveCatalogGradeAction,
  toggleCatalogEntryAction,
  updateCatalogEntryAction,
} from "@/app/[locale]/(admin)/admin/catalog/actions";
import {
  IDLE_CATALOG_ADMIN_ACTION_STATE,
  type CatalogAdminActionState,
} from "@/app/[locale]/(admin)/admin/catalog/action-state";
import { CutExample } from "@/components/shared/cut-field";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { CATALOG_NAME_MAX, catalogLabel } from "@/lib/catalog";
import type { CatalogAdminRow, CatalogUsage } from "@/lib/db/catalog-admin";
import { piastresToInputValue } from "@/lib/money";
import { foldSearchText } from "@/lib/search";
import { cn } from "@/lib/utils";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

type Kind = CatalogAdminRow["kind"];

/** Y18 — the year-end pickers' options; the server decides whether the pair is a real day. */
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);
const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);

const KINDS: Kind[] = ["EDUCATION_SYSTEM", "GRADE", "SUBJECT"];

/** `kind` → the `AdminCatalog.kinds.*` / `placeholders.*` message key. */
const KIND_KEY: Record<Kind, "educationSystem" | "grade" | "subject"> = {
  EDUCATION_SYSTEM: "educationSystem",
  GRADE: "grade",
  SUBJECT: "subject",
};

/**
 * The management surface behind `/admin/catalog` (R8): three kinds in tabs
 * (the lists are small and already loaded, so switching is instant), a
 * type-ahead search over both names, and the add-via-dialog pattern (docs/04
 * §5) with side-by-side English and Arabic fields. AA4: the three lists are
 * independent — grades are one ordered list, and a subject has no grades.
 * Responsive per docs/04 §6: tabs are an equal-width three-up control, rows
 * are stacked cards below `md`, 44px targets, the dialog a full-screen sheet
 * below `sm`.
 */
export function CatalogManager({
  systems,
  grades,
  subjects,
}: {
  systems: CatalogAdminRow[];
  grades: CatalogAdminRow[];
  subjects: CatalogAdminRow[];
}) {
  const t = useTranslations("AdminCatalog");
  const tabLocale = useLocale();
  const [kind, setKind] = useState<Kind>("EDUCATION_SYSTEM");
  const [query, setQuery] = useState("");

  const rowsByKind: Record<Kind, CatalogAdminRow[]> = {
    EDUCATION_SYSTEM: systems,
    GRADE: grades,
    SUBJECT: subjects,
  };
  const rows = rowsByKind[kind];

  // A short, client-side list: filtered on each render (the React compiler
  // memoises what is worth it).
  const words = foldSearchText(query).split(" ").filter(Boolean);
  const visible =
    words.length === 0
      ? rows
      : rows.filter((row) => {
          const haystack = foldSearchText(`${row.nameEn} ${row.nameAr}`);
          return words.every((word) => haystack.includes(word));
        });

  const key = KIND_KEY[kind];

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t("title")} className="grid grid-cols-3 gap-1 rounded-xl bg-surface-subtle p-1">
        {KINDS.map((tabKind) => {
          const selected = tabKind === kind;
          return (
            <button
              key={tabKind}
              type="button"
              role="tab"
              id={`catalog-tab-${tabKind}`}
              aria-selected={selected}
              aria-controls="catalog-panel"
              onClick={() => {
                setKind(tabKind);
                setQuery("");
              }}
              className={cn(
                "focus-ring flex min-h-11 min-w-0 flex-col items-center justify-center rounded-lg px-2 py-1.5 text-sm font-medium transition-ui-fast sm:flex-row sm:gap-2",
                selected
                  ? "bg-surface text-text-primary shadow-sm"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              <span className="truncate">{t(`tabs.${KIND_KEY[tabKind]}`)}</span>
              <span className="text-xs font-normal tabular-nums text-text-secondary">
                {formatNumber(rowsByKind[tabKind].length, tabLocale)}
              </span>
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t(`sections.${key}.title`)}</CardTitle>
          <CardDescription>{t(`sections.${key}.description`)}</CardDescription>
          <CardAction>
            <DialogLauncher
              button={(openDialog) => (
                <Button className="h-11 px-4" onClick={openDialog}>
                  <Plus className="size-4" />
                  {t("add")}
                </Button>
              )}
              render={(dialog) => (
                <EntryDialog {...dialog} mode="create" kind={kind} />
              )}
            />
          </CardAction>
        </CardHeader>
        <CardContent id="catalog-panel" role="tabpanel" aria-labelledby={`catalog-tab-${kind}`} className="flex flex-col gap-4">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-text-muted"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("search")}
              className="ps-9"
            />
          </div>

          {rows.length === 0 ? (
            <EmptyState compact icon={<Library />} title={t(`sections.${key}.empty`)} description={t("emptyHint")} />
          ) : visible.length === 0 ? (
            <EmptyState compact icon={<Search />} title={t("noMatches")} description={t("noMatchesHint")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {visible.map((row) => (
                <CatalogRow key={row.id} row={row} total={rows.length} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── One entry ───────────────────────────────────────────────────────────────

/** The parts of a usage record worth naming — zero counts are left out. */
function usageParts(usage: CatalogUsage, t: ReturnType<typeof useTranslations>): string[] {
  return (
    [
      ["centres", usage.centres],
      ["classes", usage.classes],
      ["students", usage.students],
      ["sessions", usage.sessions],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([name, count]) => t(`usage.${name}`, { count }));
}

type Confirming = "deactivate" | "delete" | null;

function CatalogRow({ row, total }: { row: CatalogAdminRow; total: number }) {
  const t = useTranslations("AdminCatalog");
  const tErrors = useTranslations("AdminCatalog.errors");
  const locale = useLocale();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [toggleState, toggleAction, togglePending] = useGuardedActionState(
    toggleCatalogEntryAction,
    IDLE_CATALOG_ADMIN_ACTION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(toggleState, { success: () => tToast("saved"), error: (key) => tErrors(key) });
  const [deleteState, deleteAction, deletePending] = useGuardedActionState(
    deleteCatalogEntryAction,
    IDLE_CATALOG_ADMIN_ACTION_STATE,
  );
  useActionFeedback(deleteState, {
    success: () => tToast("deleted"),
    // In use: the row says by what too, and offers Deactivate instead.
    error: (key, answer) =>
      key === "inUse" ? t("deleteBlocked", { parts: answer.usage ? usageParts(answer.usage, t).join(" · ") : "" }) : tErrors(key),
  });

  // A finished deactivate flips `row.active` (the page revalidates), which is
  // what closes its confirmation: the panel only shows for an active entry.
  const confirmingDeactivate = confirming === "deactivate" && row.active;

  const meta = [
    row.defaultFixedCenterShare !== null
      ? t("defaultShareValue", { amount: formatMoney(row.defaultFixedCenterShare, locale) })
      : null,
    // Y18: the school year's end, when set.
    row.kind === "EDUCATION_SYSTEM" && row.yearEndMonth !== null && row.yearEndDay !== null
      ? t("yearEndValue", { date: formatDayMonth(row.yearEndMonth, row.yearEndDay, locale) })
      : null,
    t("usage.summary", { centres: row.usage.centres, classes: row.usage.classes }),
  ].filter(Boolean);

  const blockers = deleteState.error === "inUse" && deleteState.usage ? usageParts(deleteState.usage, t) : [];
  const error = toggleState.error ?? (deleteState.error === "inUse" ? undefined : deleteState.error);

  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border p-3 sm:p-4",
        !row.active && "bg-surface-subtle",
      )}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2 sm:gap-4">
          <div className="min-w-0">
            {/* The paragraph keeps the page's direction so the value starts
                under its label; the name is an isolated run in its own
                language (docs/04 §7). */}
            <p className="text-xs text-text-secondary">{t("fields.nameEn")}</p>
            <p className="truncate text-sm font-medium text-text-primary">
              <bdi dir="ltr" lang="en">{row.nameEn}</bdi>
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-text-secondary">{t("fields.nameAr")}</p>
            <p className="truncate text-sm font-medium text-text-primary">
              <bdi dir="rtl" lang="ar">{row.nameAr}</bdi>
            </p>
          </div>
          <p className="text-xs text-text-secondary sm:col-span-2">{meta.join(" · ")}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {row.kind === "GRADE" && row.position !== null ? (
            <GradeOrderControls row={row} position={row.position} total={total} />
          ) : null}
          <Badge variant={row.active ? "success" : "neutral"}>{row.active ? t("active") : t("inactive")}</Badge>
          <DialogLauncher
            button={(openDialog) => (
              <Button type="button" variant="outline" className="h-11 px-3 md:h-9" onClick={openDialog}>
                <Pencil className="size-4" />
                {t("edit")}
              </Button>
            )}
            render={(dialog) => <EntryDialog {...dialog} mode="edit" kind={row.kind} row={row} />}
          />
          {row.active ? (
            <Button
              type="button"
              variant="ghost"
              className="h-11 px-3 md:h-9"
              onClick={() => setConfirming(confirming === "deactivate" ? null : "deactivate")}
            >
              {t("deactivate")}
            </Button>
          ) : (
            <form action={toggleAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="kind" value={row.kind} />
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="active" value="true" />
              <Button type="submit" variant="ghost" className="h-11 px-3 md:h-9" disabled={togglePending}>
                {t("reactivate")}
              </Button>
            </form>
          )}
          {/* Quiet at rest — the red fill is for its confirmation panel, not
              for every row of reference data (docs/04 §14.6). */}
          <Button
            type="button"
            variant="ghost"
            className="h-11 px-3 text-danger-fg hover:bg-danger-bg md:h-9"
            onClick={() => setConfirming(confirming === "delete" ? null : "delete")}
          >
            <Trash2 className="size-4" aria-hidden />
            {t("delete")}
          </Button>
        </div>
      </div>

      {confirmingDeactivate ? (
        <form action={toggleAction} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="kind" value={row.kind} />
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="active" value="false" />
          <p className="text-sm text-text-secondary">{t("deactivateConfirm")}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" className="h-11 sm:h-9" disabled={togglePending}>
              {t("deactivateYes")}
            </Button>
            <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={() => setConfirming(null)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : null}

      {confirming === "delete" ? (
        <form action={deleteAction} className="flex flex-col gap-2 rounded-lg border border-danger/30 bg-danger-bg p-3">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="kind" value={row.kind} />
          <input type="hidden" name="id" value={row.id} />
          <p className="text-sm text-danger-fg">{t("deleteConfirm")}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" variant="destructive" className="h-11 sm:h-9" disabled={deletePending}>
              {t("deleteYes")}
            </Button>
            <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={() => setConfirming(null)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : null}

      {blockers.length > 0 ? (
        <div className="flex flex-col gap-2">
          <FormMessage silent>{t("deleteBlocked", { parts: blockers.join(" · ") })}</FormMessage>
          {row.active ? (
            <form action={toggleAction}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="kind" value={row.kind} />
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="active" value="false" />
              <Button type="submit" variant="outline" className="h-11 w-full sm:h-9 sm:w-auto" disabled={togglePending}>
                {t("deactivateInstead")}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
      {error ? <FormMessage silent>{tErrors(error)}</FormMessage> : null}
    </li>
  );
}

// ── Y7: a grade's place in the list ─────────────────────────────────────────

/**
 * "3 of 12" with a Move up and a Move down button (D-Y07): each is a real
 * button posting one swap with the neighbour, so Tab reaches it and Enter or
 * Space moves the grade. After a move the row re-renders in its new place and
 * the button pressed gets focus back, so a keyboard user can press it again.
 * The first grade has no Move up, the last no Move down (disabled, still
 * announced).
 */
function GradeOrderControls({ row, position, total }: { row: CatalogAdminRow; position: number; total: number }) {
  const t = useTranslations("AdminCatalog");
  const tErrors = useTranslations("AdminCatalog.errors");
  const locale = useLocale();
  const name = catalogLabel(locale, row);
  return (
    <div className="flex items-center gap-1" role="group" aria-label={t("order.label", { name })}>
      <span className="pe-1 text-xs tabular-nums text-text-secondary">
        {t("order.position", { position: formatNumber(position, locale), total: formatNumber(total, locale) })}
      </span>
      <MoveGradeButton id={row.id} direction="up" disabled={position <= 1} label={t("order.up", { name })} errorLabel={tErrors} />
      <MoveGradeButton id={row.id} direction="down" disabled={position >= total} label={t("order.down", { name })} errorLabel={tErrors} />
    </div>
  );
}

function MoveGradeButton({
  id,
  direction,
  disabled,
  label,
  errorLabel,
}: {
  id: string;
  direction: "up" | "down";
  disabled: boolean;
  label: string;
  errorLabel: ReturnType<typeof useTranslations>;
}) {
  const locale = useLocale();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [state, action, pending] = useGuardedActionState(moveCatalogGradeAction, IDLE_CATALOG_ADMIN_ACTION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("orderSaved"), error: (key) => errorLabel(key) });
  useEffect(() => {
    // The row moved in the list; keep the keyboard where it was.
    if (state.status === "moved") buttonRef.current?.focus();
  }, [state]);
  const Icon = direction === "up" ? ChevronUp : ChevronDown;
  return (
    <form action={action}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="direction" value={direction} />
      <Button
        ref={buttonRef}
        type="submit"
        variant="outline"
        size="icon"
        className="size-11 md:size-9"
        disabled={disabled || pending}
        aria-label={label}
        title={state.error ? errorLabel(state.error) : label}
      >
        <Icon className="size-4" aria-hidden />
      </Button>
    </form>
  );
}

// ── Add / edit dialog ───────────────────────────────────────────────────────

function EntryDialog({
  open,
  onOpenChange,
  mode,
  kind,
  row,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  kind: Kind;
  row?: CatalogAdminRow;
}) {
  const t = useTranslations("AdminCatalog");
  const tErrors = useTranslations("AdminCatalog.errors");
  const locale = useLocale();
  const key = KIND_KEY[kind];

  const [state, formAction, pending] = useGuardedActionState<CatalogAdminActionState>(
    mode === "create" ? createCatalogEntryAction : updateCatalogEntryAction,
    IDLE_CATALOG_ADMIN_ACTION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: (status) => tToast(status === "created" ? "added" : "saved") });
  useEffect(() => {
    if (state.status === "created" || state.status === "saved") onOpenChange(false);
  }, [state.status, onOpenChange]);

  const idPrefix = `catalog-${mode}-${row?.id ?? kind}`;
  const fieldErrors = state.fieldErrors ?? {};
  const fieldError = (name: string) => (fieldErrors[name] ? tErrors(fieldErrors[name]) : undefined);
  const [share, setShare] = useState(row?.defaultFixedCenterShare != null ? piastresToInputValue(row.defaultFixedCenterShare) : "");

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={mode === "create" ? t(`dialog.create.${key}`) : t(`dialog.edit.${key}`)}
      description={t("dialog.description")}
      formProps={{ action: formAction, noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={mode === "create" ? t("add") : t("save")}
      submitPending={pending}
    >
      <div className="flex flex-col gap-3">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="kind" value={kind} />
        {row ? <input type="hidden" name="id" value={row.id} /> : null}

        {state.error ? <AnswerMessage answer={state}>{tErrors(state.error)}</AnswerMessage> : null}

        <FieldGrid>
          <Field id={`${idPrefix}-name-en`} label={t("fields.nameEn")} error={fieldError("nameEn")}>
            <Input
              id={`${idPrefix}-name-en`}
              name="nameEn"
              dir="ltr"
              lang="en"
              required
              maxLength={CATALOG_NAME_MAX}
              defaultValue={row?.nameEn ?? ""}
              placeholder={t(`placeholders.${key}.en`)}
              aria-invalid={fieldErrors.nameEn ? true : undefined}
            />
          </Field>
          <Field id={`${idPrefix}-name-ar`} label={t("fields.nameAr")} error={fieldError("nameAr")}>
            <Input
              id={`${idPrefix}-name-ar`}
              name="nameAr"
              dir="rtl"
              lang="ar"
              required
              maxLength={CATALOG_NAME_MAX}
              defaultValue={row?.nameAr ?? ""}
              placeholder={t(`placeholders.${key}.ar`)}
              aria-invalid={fieldErrors.nameAr ? true : undefined}
            />
          </Field>
        </FieldGrid>

        {kind === "EDUCATION_SYSTEM" ? (
          <div className="flex flex-col gap-3">
            <Field
              id={`${idPrefix}-share`}
              label={t("fields.defaultShare")}
              hint={t("fields.defaultShareHint")}
              error={fieldError("defaultFixedCenterShare")}
              optional
            >
              <MoneyInput
                id={`${idPrefix}-share`}
                name="defaultFixedCenterShare"
                value={share}
                onChange={(event) => setShare(event.target.value)}
                placeholder="40.00"
                aria-invalid={fieldErrors.defaultFixedCenterShare ? true : undefined}
              />
            </Field>
            <CutExample price={null} type="FIXED" value={share} />
          </div>
        ) : null}

        {/* Y18 (D-Y18): the day this system's school year ends — both empty = students are never asked. */}
        {kind === "EDUCATION_SYSTEM" ? (
          <FieldGrid>
            <Field
              id={`${idPrefix}-year-end-month`}
              label={t("fields.yearEndMonth")}
              hint={t("fields.yearEndHint")}
              error={fieldError("yearEndMonth")}
              optional
            >
              <Select
                id={`${idPrefix}-year-end-month`}
                name="yearEndMonth"
                defaultValue={row?.yearEndMonth != null ? String(row.yearEndMonth) : ""}
                aria-invalid={fieldErrors.yearEndMonth ? true : undefined}
              >
                <option value="">{t("noYearEnd")}</option>
                {MONTHS.map((month) => (
                  <option key={month} value={String(month)}>
                    {formatMonthName(month, locale)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              id={`${idPrefix}-year-end-day`}
              label={t("fields.yearEndDay")}
              error={fieldError("yearEndDay")}
              optional
            >
              <Select
                id={`${idPrefix}-year-end-day`}
                name="yearEndDay"
                defaultValue={row?.yearEndDay != null ? String(row.yearEndDay) : ""}
                aria-invalid={fieldErrors.yearEndDay ? true : undefined}
              >
                <option value="">{t("noYearEnd")}</option>
                {DAYS.map((day) => (
                  <option key={day} value={String(day)}>
                    {formatNumber(day, locale)}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldGrid>
        ) : null}
      </div>
    </DialogShell>
  );
}
