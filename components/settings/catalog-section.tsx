"use client";

import { startTransition, useState } from "react";
import { Inbox, Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  deselectCatalogEntryAction,
  selectCatalogEntryAction,
  toggleCatalogSelectionAction,
  updateCatalogSelectionAction,
} from "@/app/[locale]/(center)/settings/actions";
import {
  SETTINGS_ACTION_BUTTON,
  SETTINGS_QUIET_DANGER,
  SettingsList,
  SettingsListHeader,
  SettingsListRow,
} from "@/components/settings/settings-list";
import { FormMessage } from "@/components/shared/form-message";
import { Field } from "@/components/shared/field";
import { SubmitButton } from "@/components/shared/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";
import { CATALOG_NAME_MAX, type SystemCut } from "@/lib/catalog";
import { formatMoney, formatPercent } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/shared/empty-state";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";

export type CatalogEntryKind = "EDUCATION_SYSTEM" | "GRADE" | "SUBJECT";

export type CatalogSelectionItem = {
  selectionId: string;
  catalogId: string;
  /** What the centre sees in this language: its own rename if it set one, else the catalog name (`catalogLabel`). */
  name: string;
  /** The catalog's own name in this language, shown beside a rename so staff see what it overrides. */
  canonicalName: string;
  /** The catalog's names in both languages: the placeholders of the two rename fields. */
  nameAr: string;
  nameEn: string;
  /** The centre's own optional renames, one per language. */
  displayNameAr: string | null;
  displayNameEn: string | null;
  /** The centre's own switch for this pick. */
  active: boolean;
  /** False once the platform has deactivated the entry: it keeps resolving in history but cannot be picked again. */
  catalogActive: boolean;
  /** An education system's defaults (AA4, T20): piastres, and the branch's own cut or null. */
  basePrice?: number | null;
  ownCut?: SystemCut | null;
  /** What a form fills in when the branch set no cut: the catalog's fixed amount, or null. */
  catalogCut?: SystemCut | null;
  /** A subject's limit (AA4): the two lists, both empty = everywhere. */
  scope?: { gradeIds: string[]; educationSystemIds: string[] };
  /** The limit in words ("Only Grade 10, Grade 11 · IGCSE"), or "Every grade and system". */
  scopeSummary?: string;
};

export type CatalogPickOption = { value: string; label: string };

/** What "Where we teach it" offers: this branch's own picks. */
export type SubjectScopeOptions = { grades: CatalogPickOption[]; systems: CatalogPickOption[] };

/**
 * One academic-catalog section (Education Systems / Grades / Subjects, M13)
 * on `/settings/catalog`: this centre's own picks (rename-for-itself in both
 * languages, deactivate, deselect; AA4 — a system's default price and cut, and
 * where a subject is taught) and a picker for anything active in
 * the global catalog not yet selected. Nothing here ever writes to the
 * canonical catalog row, only to this centre's own `CenterCatalogSelection`
 * rows. There is no "suggest" control (R8): a centre that needs an entry the
 * catalog lacks contacts the platform, who adds it.
 */
export function CatalogSection({
  kind,
  items,
  pickOptions,
  scopeOptions,
  labels,
}: {
  kind: CatalogEntryKind;
  items: CatalogSelectionItem[];
  pickOptions: CatalogPickOption[];
  /** Subjects only. */
  scopeOptions?: SubjectScopeOptions;
  labels: {
    title: string;
    description: string;
    pickTitle: string;
    pickPlaceholder: string;
    empty: string;
  };
}) {
  const t = useTranslations("Settings.catalog");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const hasPricing = kind === "EDUCATION_SYSTEM";
  const showDetails = kind !== "GRADE";

  const [pickState, pickFormAction] = useGuardedActionState(selectCatalogEntryAction, IDLE_ACTION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(pickState, { success: tToast("catalogAdded") });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{labels.title}</CardTitle>
        <CardDescription>{labels.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {pickOptions.length > 0 ? (
          <form
            key={`pick-${items.length}`}
            action={pickFormAction}
            className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-end sm:gap-3"
          >
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="kind" value={kind} />

            <Field id={`${kind}-pick`} label={labels.pickTitle} className="flex-1">
              <Select id={`${kind}-pick`} name="catalogId" required defaultValue="">
                <option value="" disabled>
                  {labels.pickPlaceholder}
                </option>
                {pickOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>

            <SubmitButton className="sm:w-auto">
              <Plus className="size-4" />
              {t("select")}
            </SubmitButton>
          </form>
        ) : (
          <FormMessage tone="info">{t("nothingLeftToPick")}</FormMessage>
        )}
        {pickState.error ? <FormMessage>{tErrors(pickState.error)}</FormMessage> : null}
        <p className="text-xs text-text-muted">{t("contactUs")}</p>

        {items.length === 0 ? (
          <EmptyState compact icon={<Inbox />} title={labels.empty} description={t("emptyHint")} />
        ) : (
          <SettingsList>
            <SettingsListHeader
              columns={[
                { key: "name", label: t("fields.name") },
                ...(showDetails ? [{ key: "details", label: t("fields.details"), className: "min-w-0 tbl:flex-[1.8]" }] : []),
              ]}
              statusLabel={tCommon("status")}
              actionsLabel={tCommon("actions")}
              actionsSize="wide"
            />
            {items.map((item) => (
              <CatalogRow
                key={item.selectionId}
                hasPricing={hasPricing}
                showDetails={showDetails}
                scopeOptions={scopeOptions}
                item={item}
              />
            ))}
          </SettingsList>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * AA4 (T20) — an education system's "Default price" and "Branch cut": what a
 * new class or session on this system starts from. Blank = none set; with no
 * cut of its own the branch starts from the catalog's amount, named in the hint.
 */
function SystemDefaultFields({
  idPrefix,
  price,
  cut,
  catalogCut,
  errors,
}: {
  idPrefix: string;
  price: number | null;
  cut: SystemCut | null;
  catalogCut: SystemCut | null;
  errors?: Record<string, string>;
}) {
  const t = useTranslations("Settings.catalog");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [type, setType] = useState<SystemCut["type"]>(cut?.type ?? "FIXED");
  const error = (name: string) => (errors?.[name] ? tErrors(errors[name]) : undefined);
  return (
    <div className="grid gap-3 sm:basis-full sm:grid-cols-3">
      <Field id={`${idPrefix}-price`} label={t("fields.defaultPrice")} hint={t("fields.defaultPriceHint")} optional error={error("basePrice")}>
        <Input
          id={`${idPrefix}-price`}
          name="basePrice"
          type="number"
          dir="ltr"
          inputMode="decimal"
          min={0}
          step="0.01"
          defaultValue={price ? piastresToInputValue(price) : ""}
          aria-invalid={errors?.basePrice ? true : undefined}
        />
      </Field>
      <Field id={`${idPrefix}-cut-type`} label={t("fields.cutType")}>
        <Select
          id={`${idPrefix}-cut-type`}
          name="defaultShareType"
          value={type}
          onValueChange={(next) => setType(next as SystemCut["type"])}
        >
          <option value="FIXED">{t("fields.cutFixed")}</option>
          <option value="PERCENTAGE">{t("fields.cutPercent")}</option>
        </Select>
      </Field>
      <Field
        id={`${idPrefix}-cut-value`}
        label={type === "FIXED" ? t("fields.cutValueEgp") : t("fields.cutValuePct")}
        hint={
          catalogCut
            ? t("fields.cutHintCatalog", { amount: formatMoney(catalogCut.value, locale) })
            : t("fields.cutHintNone")
        }
        optional
        error={error("shareValue")}
      >
        <Input
          id={`${idPrefix}-cut-value`}
          name="shareValue"
          type="number"
          dir="ltr"
          inputMode="decimal"
          min={0}
          {...(type === "FIXED" ? { step: "0.01" } : { step: 1, max: 100 })}
          defaultValue={cut ? (cut.type === "FIXED" ? piastresToInputValue(cut.value) : String(cut.value)) : ""}
          aria-invalid={errors?.shareValue ? true : undefined}
        />
      </Field>
    </div>
  );
}

/**
 * AA4 (T11) — "Where we teach it": everywhere (the default), or only in chosen
 * grades and/or systems. Grades and systems both chosen mean those grades **of**
 * those systems.
 */
function SubjectScopeFields({
  idPrefix,
  scope,
  options,
  error,
}: {
  idPrefix: string;
  scope: { gradeIds: string[]; educationSystemIds: string[] };
  options: SubjectScopeOptions;
  error?: string;
}) {
  const t = useTranslations("Settings.catalog.scope");
  const limited = scope.gradeIds.length > 0 || scope.educationSystemIds.length > 0;
  const [mode, setMode] = useState<"all" | "chosen">(limited ? "chosen" : "all");

  const group = (name: string, legend: string, list: CatalogPickOption[], chosen: string[]) => (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-sm font-medium text-text-primary">{legend}</legend>
      {list.length === 0 ? <p className="text-xs text-text-muted">{t("nonePicked")}</p> : null}
      <div className="grid grid-cols-2 gap-x-2 @md:grid-cols-3">
        {list.map((option) => {
          const id = `${idPrefix}-${name}-${option.value}`;
          return (
            <label key={option.value} htmlFor={id} className="flex min-h-11 md:dense:min-h-9 cursor-pointer items-center gap-2 text-sm text-text-primary">
              <Checkbox id={id} name={name} value={option.value} defaultChecked={chosen.includes(option.value)} />
              <span className="min-w-0 break-words">{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );

  return (
    <div className="@container flex flex-col gap-3 sm:basis-full">
      <Field id={`${idPrefix}-scope`} label={t("label")} hint={mode === "all" ? t("allHint") : t("chosenHint")} error={error}>
        <Select
          id={`${idPrefix}-scope`}
          name="scopeMode"
          value={mode}
          onValueChange={(next) => setMode(next as "all" | "chosen")}
          className="sm:max-w-sm"
        >
          <option value="all">{t("all")}</option>
          <option value="chosen">{t("chosen")}</option>
        </Select>
      </Field>
      {mode === "chosen" ? (
        <div className="grid gap-4 rounded-xl border border-border bg-surface p-3 @2xl:grid-cols-2">
          {group("scopeGradeId", t("grades"), options.grades, scope.gradeIds)}
          {group("scopeSystemId", t("systems"), options.systems, scope.educationSystemIds)}
        </div>
      ) : null}
    </div>
  );
}

function CatalogRow({
  hasPricing,
  showDetails,
  scopeOptions,
  item,
}: {
  hasPricing: boolean;
  showDetails: boolean;
  scopeOptions?: SubjectScopeOptions;
  item: CatalogSelectionItem;
}) {
  const t = useTranslations("Settings.catalog");
  const tCommon = useTranslations("Settings.common");
  const tErrors = useTranslations("Settings.errors");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [updateState, updateFormAction] = useGuardedActionState(
    updateCatalogSelectionAction,
    IDLE_ACTION_STATE,
  );
  const [deselectState, deselectFormAction] = useGuardedActionState(
    deselectCatalogEntryAction,
    IDLE_ACTION_STATE,
  );
  const [toggleState, toggleFormAction] = useGuardedActionState(
    toggleCatalogSelectionAction,
    IDLE_ACTION_STATE,
  );
  const tToast = useTranslations("Toasts");
  useActionFeedback(updateState, { success: tToast("saved") });
  // A save went through: the row goes back to showing what was saved. It used to stay in
  // edit mode behind the "Saved" toast, so nothing on the row said it had saved (AA-FINAL).
  const [seenUpdate, setSeenUpdate] = useState(updateState);
  if (updateState !== seenUpdate) {
    setSeenUpdate(updateState);
    if (updateState.status) setEditing(false);
  }
  useActionFeedback(deselectState, { success: tToast("catalogRemoved") });
  useActionFeedback(toggleState, { success: tToast("saved") });

  if (editing) {
    return (
      <li className="rounded-xl border border-brand/30 bg-surface-subtle p-3">
        {/* Submitted without `<form action>`, which empties the fields after a refusal. */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            startTransition(() => updateFormAction(formData));
          }}
          noValidate
          className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="selectionId" value={item.selectionId} />

          {updateState.error ? (
            <div className="sm:basis-full">
              <FormMessage>{tErrors(updateState.error, updateState.errorValues)}</FormMessage>
            </div>
          ) : null}

          <div className="grid gap-3 sm:basis-full sm:grid-cols-2">
            <Field
              id={`edit-${item.selectionId}-name-en`}
              label={t("fields.displayNameEn")}
              hint={t("fields.displayNameHint")}
              optional
            >
              <Input
                id={`edit-${item.selectionId}-name-en`}
                name="displayNameEn"
                dir="ltr"
                lang="en"
                defaultValue={item.displayNameEn ?? ""}
                placeholder={item.nameEn}
                maxLength={CATALOG_NAME_MAX}
              />
            </Field>
            <Field
              id={`edit-${item.selectionId}-name-ar`}
              label={t("fields.displayNameAr")}
              hint={t("fields.displayNameHint")}
              optional
            >
              <Input
                id={`edit-${item.selectionId}-name-ar`}
                name="displayNameAr"
                dir="rtl"
                lang="ar"
                defaultValue={item.displayNameAr ?? ""}
                placeholder={item.nameAr}
                maxLength={CATALOG_NAME_MAX}
              />
            </Field>
          </div>

          {hasPricing ? (
            <SystemDefaultFields
              idPrefix={`edit-${item.selectionId}`}
              price={item.basePrice ?? null}
              cut={item.ownCut ?? null}
              catalogCut={item.catalogCut ?? null}
              errors={updateState.fieldErrors}
            />
          ) : null}
          {scopeOptions && item.scope ? (
            <SubjectScopeFields
              idPrefix={`edit-${item.selectionId}`}
              scope={item.scope}
              options={scopeOptions}
              error={updateState.fieldErrors?.scope ? tErrors(updateState.fieldErrors.scope) : undefined}
            />
          ) : null}

          <div className="flex gap-2">
            <SubmitButton>{tCommon("save")}</SubmitButton>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {tCommon("cancel")}
            </Button>
          </div>
        </form>
      </li>
    );
  }

  // AA4: what a form starts from on this system, or where the subject is taught.
  const cut = item.ownCut ?? item.catalogCut ?? null;
  const details = hasPricing
    ? [
        item.basePrice ? t("summary.price", { amount: formatMoney(item.basePrice, locale) }) : t("summary.noPrice"),
        cut
          ? t(item.ownCut ? "summary.cut" : "summary.cutCatalog", {
              cut: cut.type === "FIXED" ? formatMoney(cut.value, locale) : formatPercent(cut.value, locale),
            })
          : t("summary.noCut"),
      ].join(" · ")
    : (item.scopeSummary ?? "");

  return (
    <SettingsListRow
      actionsSize="wide"
      cells={[
        {
          key: "name",
          label: t("fields.name"),
          content: (
            <span className="break-words text-sm font-medium text-text-primary">
              {item.name}
              {item.name !== item.canonicalName ? (
                <span className="ms-2 text-xs font-normal text-text-secondary">
                  ({item.canonicalName})
                </span>
              ) : null}
            </span>
          ),
        },
        ...(showDetails
          ? [
              {
                key: "details",
                label: t("fields.details"),
                className: "min-w-0 tbl:flex-[1.8]",
                // The price is money: formatted with its currency in the
                // locale's digits — it had been a bare "200.00".
                content: (
                  <span className="min-w-0 break-words text-sm text-text-secondary">{details || "—"}</span>
                ),
              },
            ]
          : []),
      ]}
      status={
        <div className="flex flex-col items-end gap-1 md:items-start">
          <Badge variant={item.active ? "success" : "neutral"}>
            {item.active ? tCommon("active") : tCommon("inactive")}
          </Badge>
          {item.catalogActive ? null : <Badge variant="warning">{t("retired")}</Badge>}
        </div>
      }
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            className={SETTINGS_ACTION_BUTTON}
            onClick={() => setEditing(true)}
          >
            <Pencil className="size-4" aria-hidden />
            {tCommon("edit")}
          </Button>
          <form action={toggleFormAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="selectionId" value={item.selectionId} />
            {item.active ? null : <input type="hidden" name="active" value="true" />}
            <Button type="submit" variant="outline" className={SETTINGS_ACTION_BUTTON}>
              {item.active ? tCommon("deactivate") : tCommon("activate")}
            </Button>
          </form>
          <form action={deselectFormAction} className="grid grid-cols-2 gap-2 md:flex">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="selectionId" value={item.selectionId} />
            {confirmingDelete ? (
              <>
                <Button type="submit" variant="destructive" className={SETTINGS_ACTION_BUTTON}>
                  {tCommon("deleteYes")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={SETTINGS_ACTION_BUTTON}
                  onClick={() => setConfirmingDelete(false)}
                >
                  {tCommon("cancel")}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className={cn(SETTINGS_ACTION_BUTTON, SETTINGS_QUIET_DANGER, "col-span-2 md:col-auto")}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="size-4" aria-hidden />
                {t("deselect")}
              </Button>
            )}
          </form>
        </>
      }
      notice={
        deselectState.error || toggleState.error ? (
          <FormMessage>
            {tErrors((deselectState.error ?? toggleState.error)!, deselectState.errorValues)}
          </FormMessage>
        ) : null
      }
    />
  );
}
