"use client";

import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Trash2,
  Upload,
  HandCoins,
  PackageMinus,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Undo2,
  UserRound,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useProductText } from "@/components/workbooks/product-text";
import { useWorkbookScope, WorkbookScopeFields } from "@/components/workbooks/workbook-scope";
import { SoldCodesList } from "@/components/center/sold-codes";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { formatMoney, formatNumber } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { useRouter } from "@/lib/i18n/navigation";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { cn } from "@/lib/utils";
import { CODE_FILE_ACCEPT, MAX_CODES_PER_BATCH, lineList, parseCodeBatch } from "@/lib/workbook-codes";
import {
  CODE_ID_FIELD,
  IDLE_WORKBOOK_STATE,
  WORKBOOK_BUYER_RULES,
  WORKBOOK_BUYER_NAME_MAX,
  WORKBOOK_NOTE_MAX,
  WORKBOOK_TITLE_MAX,
  workbookCodesAddSchema,
  workbookCreateSchema,
  workbookSaleSchema,
  workbookStockSchema,
  workbookTeacherPaySchema,
  workbookUpdateSchema,
  workspaceWorkbookCodesAddSchema,
  workspaceWorkbookCreateSchema,
  workspaceWorkbookSaleSchema,
  workspaceWorkbookStockSchema,
  workspaceWorkbookUpdateSchema,
  type WorkbookActionState,
  type WorkbookBuyerRuleValue,
  type WorkbookKindValue,
} from "@/lib/validation/workbooks";
import { useDraftState, useUnstoredField } from "@/lib/client/form-draft";

/**
 * The workbook dialogs (Y13, D-Y13; docs/04 §11.44). Every one is the shared
 * `DialogShell` (a full-screen sheet below `md`), mounted fresh on each open
 * (`DialogLauncher`), submitting through `startTransition` with its own
 * FormData so a refusal keeps everything typed (docs/04 §14.7). The client
 * runs the action's own zod schema first; the server re-checks everything
 * under the workbook's row lock. No cut arithmetic runs here (rule 3): the
 * Sell dialog shows the unit price × copies, never a share.
 *
 * Z6 (D-Z06): New workbook takes "Copies received now"; both forms take "Who
 * can buy"; Receive copies takes a new price and cut (pre-filled with the
 * current ones); Sell follows the buyer rule (the walk-in hidden for "This
 * class's students only", a warning and "Sell anyway" for "This class's
 * students"); Delete is offered once the workbook is empty and settled.
 *
 * Z7 (D-Z07): the same dialogs serve a codes product (`kind`), worded for
 * codes (`useProductText`). New adds no copies; **Add codes** takes pasted
 * or uploaded codes, one per line (checked here by the server's own parser,
 * so a bad line is named before posting); the codes in stock are a list —
 * masked, **Show** for `workbook.manage` — whose ticked codes are returned
 * to the teacher or written off; Sell's done screen shows the codes it
 * handed out; Void offers "This code was already used".
 *
 * Z8 (D-Z08 item 2): the same dialogs serve a premium teacher's PERSONAL
 * workspace. Where they post, the hidden fields they carry and where their
 * links go come from the scope (`useWorkbookScope` — a branch's by
 * default). In a workspace there is no teacher pick, no cut and no payment
 * method on any form (the owner, the forced 0 and the hidden Cash are the
 * server's), and the workspace schemas validate.
 */

export type Option = { value: string; label: string };
export type ClassOption = Option & { teacherId: string };

/**
 * Translates a workbook refusal, filling its numbers (`onHand`, `owed`,
 * `count`) and, for codes (Z7), its line numbers (`lines` and `more`;
 * `badCodeLines` lists blank, repeated and over-long lines in turn). A codes
 * product's own wording wins where it has one.
 */
function useErrorText(kind: WorkbookKindValue = "WORKBOOK") {
  const t = useTranslations("Workbooks.errors");
  const tCodes = useTranslations("Codes.errors");
  const locale = useLocale();
  return useCallback(
    (key: string | undefined, values?: Record<string, number | string>) => {
      if (!key) return undefined;
      const lines = (value: number | string | undefined) =>
        String(value ?? "")
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => formatNumber(Number(part), locale))
          .join(tCodes("lineSeparator"));
      const more = (value: number | string | undefined) => {
        const count = Number(value ?? 0);
        return count > 0 ? tCodes("linesMore", { count, countLabel: formatNumber(count, locale) }) : "";
      };
      if (key === "badCodeLines") {
        const parts = (["blank", "duplicate", "tooLong"] as const)
          .filter((part) => String(values?.[part] ?? "") !== "")
          .map((part) => tCodes(`badLines.${part}`, { lines: lines(values?.[part]), more: more(values?.[`${part}More`]) }));
        return [tCodes("badLines.lead"), ...parts].join(" ");
      }
      const own = kind === "CODE" && tCodes.has(key);
      const translate = own ? tCodes : t;
      const safe = own || t.has(key) ? key : "failed";
      return translate(safe, {
        onHand: formatNumber(Number(values?.onHand ?? 0), locale),
        owed: formatMoney(Number(values?.owed ?? 0), locale),
        count: formatNumber(Number(values?.count ?? 0), locale),
        lines: lines(values?.lines),
        more: more(values?.more),
      });
    },
    [t, tCodes, kind, locale],
  );
}

/** Submits a dialog's form through `startTransition` after the client check. */
function submitWith(check: (form: HTMLFormElement, data: FormData) => boolean, dispatch: (data: FormData) => void) {
  return (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    if (!check(event.currentTarget, formData)) return;
    startTransition(() => dispatch(formData));
  };
}

/** A pressed-button choice (Branch-cut type, buyer kind, payment kind). 44px below md. */
function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  name,
  hint,
}: {
  label: string;
  options: { value: T; label: string; icon?: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  /** Posts the choice as a hidden field. */
  name?: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text-primary">{label}</span>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              disabled={option.disabled}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-ui focus-ring md:min-h-10",
                "disabled:cursor-not-allowed disabled:opacity-60",
                selected
                  ? "border-brand bg-brand/10 text-brand ring-2 ring-brand/30"
                  : "border-border-control bg-surface text-text-secondary hover:border-border-control-hover hover:bg-surface-hover active:bg-surface-active",
              )}
            >
              {option.icon}
              <span className="truncate">{option.label}</span>
            </button>
          );
        })}
      </div>
      {hint ? <p className="text-xs text-text-muted">{hint}</p> : null}
    </div>
  );
}

// ── New / edit workbook ─────────────────────────────────────────────────────

export type WorkbookFormInitial = {
  id: string;
  title: string;
  teacherName: string;
  teacherId: string;
  classGroupId: string | null;
  price: number;
  centerShareType: "FIXED" | "PERCENTAGE";
  centerShareValue: number;
  active: boolean;
  /** Z6 — who may buy, and how many sessions it is attached to (a rule needs a class or a session). */
  buyerRule: WorkbookBuyerRuleValue;
  attachedSessions: number;
};

/** Z6 (D-Z06 item 4) — the "Who can buy" choice, Anyone first. */
function BuyerRuleChoice({
  value,
  onChange,
  hasClass,
  error,
}: {
  value: WorkbookBuyerRuleValue;
  onChange: (value: WorkbookBuyerRuleValue) => void;
  /** The workbook has a class (picked on the form) or an attached session. */
  hasClass: boolean;
  error?: string;
}) {
  const t = useTranslations("Workbooks.form");
  return (
    <div className="flex flex-col gap-1">
      <Choice
        label={t("buyerRule")}
        name="buyerRule"
        value={hasClass ? value : "ANYONE"}
        onChange={onChange}
        options={WORKBOOK_BUYER_RULES.map((rule) => ({
          value: rule,
          label: t(`buyerRules.${rule}`),
          disabled: rule !== "ANYONE" && !hasClass,
        }))}
        hint={hasClass ? t(`buyerRuleHints.${value}`) : t("buyerRuleNeedsClass")}
      />
      {error ? <FormMessage className="text-xs">{error}</FormMessage> : null}
    </div>
  );
}

export function WorkbookFormButton({
  teachers,
  classes,
  initial,
  kind = "WORKBOOK",
}: {
  teachers: Option[];
  classes: ClassOption[];
  /** Omit to create. */
  initial?: WorkbookFormInitial;
  /** Z7 — a workbook (default) or a codes product. */
  kind?: WorkbookKindValue;
}) {
  const t = useProductText(kind);
  return (
    <DialogLauncher
      draft={initial ? `workbook-${initial.id}` : `new-${kind}`}
      button={(open) =>
        initial ? (
          <Button variant="outline" className="h-11 px-4 md:h-10" onClick={open}>
            <Pencil className="size-4" aria-hidden />
            {t("edit")}
          </Button>
        ) : (
          <Button className="h-11 px-4" onClick={open}>
            <Plus className="size-4" aria-hidden />
            {t("add")}
          </Button>
        )
      }
      render={(dialog) => <WorkbookFormDialog {...dialog} teachers={teachers} classes={classes} initial={initial} kind={kind} />}
    />
  );
}

function WorkbookFormDialog({
  open,
  onOpenChange,
  teachers,
  classes,
  initial,
  kind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teachers: Option[];
  classes: ClassOption[];
  initial?: WorkbookFormInitial;
  kind: WorkbookKindValue;
}) {
  const t = useProductText(kind, "form");
  const tToast = useProductText(kind, "toasts");
  const errorText = useErrorText(kind);
  const locale = useLocale();
  const editing = Boolean(initial);
  const [teacherId, setTeacherId] = useDraftState("teacherId", initial?.teacherId ?? teachers[0]?.value ?? "");
  const [cutType, setCutType] = useDraftState<"FIXED" | "PERCENTAGE">("cutType", initial?.centerShareType ?? "PERCENTAGE");
  const [active, setActive] = useDraftState("active", initial?.active ?? true);
  const [classId, setClassId] = useDraftState("classId", initial?.classGroupId ?? "");
  const [buyerRule, setBuyerRule] = useDraftState<WorkbookBuyerRuleValue>("buyerRule", initial?.buyerRule ?? "ANYONE");
  const hasClass = classId !== "" || (initial?.attachedSessions ?? 0) > 0;
  const scope = useWorkbookScope();
  const inWorkspace = scope.workspace;
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await (editing ? scope.update : scope.create)(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: editing ? tToast("saved") : tToast("created") });
  const { clientErrors, check } = useClientValidation(
    inWorkspace
      ? editing
        ? workspaceWorkbookUpdateSchema
        : workspaceWorkbookCreateSchema
      : editing
        ? workbookUpdateSchema
        : workbookCreateSchema,
  );
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const err = (name: string) => errorText(fieldErrors?.[name], state.errorValues);
  // Z8: a workspace's classes are all its owner's — there is no teacher to pick.
  const classOptions = inWorkspace ? classes : classes.filter((option) => option.teacherId === teacherId);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? t("editTitle") : t("addTitle")}
      description={editing ? t("editDescription") : t("addDescription")}
      formProps={{ onSubmit: submitWith(check, dispatch), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={editing ? t("save") : t("create")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      {initial ? <input type="hidden" name="id" value={initial.id} /> : <input type="hidden" name="kind" value={kind} />}
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <ErrorSummary fieldErrors={fieldErrors} />

        <Field id="workbook-title" label={t("title")} error={err("title")}>
          <Input id="workbook-title" name="title" defaultValue={initial?.title} maxLength={WORKBOOK_TITLE_MAX} required autoComplete="off" />
        </Field>

        <FieldGrid>
          {/* Z8: in a workspace the teacher is its owner — nothing to pick or show. */}
          {inWorkspace ? null : initial ? (
            <Field id="workbook-teacher" label={t("teacher")} hint={t("teacherFixed")}>
              <Input id="workbook-teacher" value={initial.teacherName} readOnly disabled />
            </Field>
          ) : (
            <Field id="workbook-teacherId" label={t("teacher")} error={err("teacherId")}>
              <Select
                id="workbook-teacherId"
                name="teacherId"
                value={teacherId}
                onValueChange={(value) => {
                  setTeacherId(value);
                  setClassId("");
                }}
                options={teachers}
                placeholder={t("teacherPick")}
              />
            </Field>
          )}
          <Field id="workbook-classGroupId" label={t("class")} optional error={err("classGroupId")}>
            <Select
              // A new teacher has a new list; the class resets with it.
              key={teacherId}
              id="workbook-classGroupId"
              name="classGroupId"
              value={classId}
              onValueChange={setClassId}
              options={[{ value: "", label: t("noClass") }, ...classOptions]}
            />
          </Field>
        </FieldGrid>

        <FieldGrid>
          <Field id="workbook-price" label={t("price")} hint={inWorkspace ? t("priceHintWorkspace") : t("priceHint")} error={err("price")}>
            <Input
              id="workbook-price"
              name="price"
              type="text"
              inputMode="decimal"
              dir="ltr"
              defaultValue={initial ? piastresToInputValue(initial.price) : ""}
              required
              autoComplete="off"
            />
          </Field>
          {/* Z8 (D-Z08 item 1): a workspace product takes no cut — the teacher keeps 100%. */}
          {inWorkspace ? null : (
          <Field
            id="workbook-shareValue"
            label={cutType === "PERCENTAGE" ? t("cutPercent") : t("cutFixed")}
            hint={cutType === "PERCENTAGE" ? t("cutPercentHint") : t("cutFixedHint")}
            error={err("shareValue")}
          >
            <Input
              id="workbook-shareValue"
              name="shareValue"
              type="text"
              inputMode="decimal"
              dir="ltr"
              defaultValue={
                initial
                  ? initial.centerShareType === "PERCENTAGE"
                    ? String(initial.centerShareValue)
                    : piastresToInputValue(initial.centerShareValue)
                  : ""
              }
              required
              autoComplete="off"
            />
          </Field>
          )}
        </FieldGrid>

        {inWorkspace ? null : (
          <Choice
            label={t("cutType")}
            name="centerShareType"
            value={cutType}
            onChange={setCutType}
            options={[
              { value: "PERCENTAGE", label: t("cutTypePercent") },
              { value: "FIXED", label: t("cutTypeFixed") },
            ]}
            hint={t("cutTypeHint")}
          />
        )}

        {/* Z7: a codes product's stock comes from Add codes on its page. */}
        {editing || kind === "CODE" ? null : (
          <Field
            id="workbook-initialCopies"
            label={t("initialCopies")}
            optional
            hint={t("initialCopiesHint")}
            error={err("initialCopies")}
          >
            <Input
              id="workbook-initialCopies"
              name="initialCopies"
              type="text"
              inputMode="numeric"
              dir="ltr"
              autoComplete="off"
              className="sm:max-w-40"
            />
          </Field>
        )}

        <BuyerRuleChoice value={buyerRule} onChange={setBuyerRule} hasClass={hasClass} error={err("buyerRule")} />

        {initial ? (
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 md:min-h-10">
            <span className="flex flex-col">
              <span className="text-sm font-medium text-text-primary">{t("active")}</span>
              <span className="text-xs text-text-muted">{t("activeHint")}</span>
            </span>
            <Switch checked={active} onCheckedChange={setActive} aria-label={t("active")} />
            {active ? <input type="hidden" name="active" value="on" /> : null}
          </label>
        ) : null}
      </div>
    </DialogShell>
  );
}

// ── Stock: receive, return, adjust ──────────────────────────────────────────

export type StockKind = "RECEIVED" | "RETURNED" | "ADJUSTMENT";

const STOCK_ICON: Record<StockKind, ReactNode> = {
  RECEIVED: <PackagePlus className="size-4" aria-hidden />,
  RETURNED: <Undo2 className="size-4" aria-hidden />,
  ADJUSTMENT: <PackageMinus className="size-4" aria-hidden />,
};

/** Z6 — the price and cut Receive copies pre-fills (and posts back as `shown*`). */
export type RestockDefaults = {
  price: number;
  centerShareType: "FIXED" | "PERCENTAGE";
  centerShareValue: number;
  /** Inactive now: receiving copies makes it active again. */
  inactive: boolean;
};

export function StockButton({
  workbookId,
  kind,
  onHand,
  disabled,
  restock,
}: {
  workbookId: string;
  kind: StockKind;
  onHand: number;
  disabled?: boolean;
  /** RECEIVED only (Z6): the current price and cut. */
  restock?: RestockDefaults;
}) {
  const t = useTranslations("Workbooks.stockDialog");
  return (
    <DialogLauncher
      draft={`stock-${workbookId}-${kind}`}
      button={(open) => (
        <Button
          variant={kind === "RECEIVED" ? "default" : "outline"}
          className="h-11 w-full px-4 sm:w-auto md:h-10"
          onClick={open}
          disabled={disabled}
        >
          {STOCK_ICON[kind]}
          {t(`button.${kind}`)}
        </Button>
      )}
      render={(dialog) => <StockDialog {...dialog} workbookId={workbookId} kind={kind} onHand={onHand} restock={restock} />}
    />
  );
}

function StockDialog({
  open,
  onOpenChange,
  workbookId,
  kind,
  onHand,
  restock,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  kind: StockKind;
  onHand: number;
  restock?: RestockDefaults;
}) {
  const t = useTranslations("Workbooks.stockDialog");
  const tForm = useTranslations("Workbooks.form");
  const [cutType, setCutType] = useDraftState<"FIXED" | "PERCENTAGE">("cutType", restock?.centerShareType ?? "PERCENTAGE");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const scope = useWorkbookScope();
  const inWorkspace = scope.workspace;
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.stock(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: tToast(`stock.${kind}`) });
  const { clientErrors, check } = useClientValidation(inWorkspace ? workspaceWorkbookStockSchema : workbookStockSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const isAdjustment = kind === "ADJUSTMENT";

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(`title.${kind}`)}
      description={t(`description.${kind}`, { onHand: formatNumber(onHand, locale) })}
      formProps={{ onSubmit: submitWith(check, dispatch), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t(`confirm.${kind}`)}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        {restock?.inactive ? <FormMessage tone="info">{t("reactivates")}</FormMessage> : null}
        <Field id="stock-quantity" label={t("quantity")} error={errorText(fieldErrors?.quantity, state.errorValues)}>
          <Input id="stock-quantity" name="quantity" type="text" inputMode="numeric" dir="ltr" required autoComplete="off" autoFocus />
        </Field>
        <Field
          id="stock-note"
          label={isAdjustment ? t("reason") : t("note")}
          optional={!isAdjustment}
          hint={isAdjustment ? t("reasonHint") : undefined}
          error={errorText(fieldErrors?.note)}
        >
          <Input id="stock-note" name="note" maxLength={WORKBOOK_NOTE_MAX} required={isAdjustment} autoComplete="off" />
        </Field>
        {restock ? (
          // Z6 (D-Z06 item 2) — restock at a price: pre-filled with the
          // current price and cut; only a changed value is applied.
          <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium text-text-primary">{t("priceLegend")}</legend>
            <input type="hidden" name="shownPrice" value={String(restock.price)} />
            {inWorkspace ? null : (
              <>
                <input type="hidden" name="shownShareType" value={restock.centerShareType} />
                <input type="hidden" name="shownShareValue" value={String(restock.centerShareValue)} />
              </>
            )}
            <p className="text-xs text-text-muted">{inWorkspace ? t("priceHintWorkspace") : t("priceHint")}</p>
            <FieldGrid>
              <Field id="stock-price" label={tForm("price")} error={errorText(fieldErrors?.price)}>
                <Input
                  id="stock-price"
                  name="price"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={piastresToInputValue(restock.price)}
                  required
                  autoComplete="off"
                />
              </Field>
              {inWorkspace ? null : (
              <Field
                id="stock-shareValue"
                label={cutType === "PERCENTAGE" ? tForm("cutPercent") : tForm("cutFixed")}
                error={errorText(fieldErrors?.shareValue)}
              >
                <Input
                  // A new cut type starts from the current value only when it is the current type.
                  key={cutType}
                  id="stock-shareValue"
                  name="shareValue"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={
                    cutType !== restock.centerShareType
                      ? ""
                      : cutType === "PERCENTAGE"
                        ? String(restock.centerShareValue)
                        : piastresToInputValue(restock.centerShareValue)
                  }
                  required
                  autoComplete="off"
                />
              </Field>
              )}
            </FieldGrid>
            {inWorkspace ? null : (
              <Choice
                label={tForm("cutType")}
                name="centerShareType"
                value={cutType}
                onChange={setCutType}
                options={[
                  { value: "PERCENTAGE", label: tForm("cutTypePercent") },
                  { value: "FIXED", label: tForm("cutTypeFixed") },
                ]}
              />
            )}
          </fieldset>
        ) : null}
      </div>
    </DialogShell>
  );
}

// ── Sell ───────────────────────────────────────────────────────────────────

export function SellButton({
  workbookId,
  title,
  unitPrice,
  onHand,
  buyerRule,
  className,
  methods,
  disabledReason,
  kind = "WORKBOOK",
}: {
  workbookId: string;
  title: string;
  /** Piastres per copy, as the page read it (posted back: a stale price is refused). */
  unitPrice: number;
  onHand: number;
  /** Z6 — who may buy, and the class the warning names. */
  buyerRule: WorkbookBuyerRuleValue;
  className: string | null;
  methods: Option[];
  /** Why selling is off right now (inactive, nothing on hand), or null. */
  disabledReason: string | null;
  /** Z7 — a workbook (default) or a codes product. */
  kind?: WorkbookKindValue;
}) {
  const t = useTranslations("Workbooks.sell");
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <DialogLauncher
        button={(open) => (
          <Button className="h-11 w-full px-4 sm:w-auto md:h-10" onClick={open} disabled={disabledReason !== null}>
            <ShoppingCart className="size-4" aria-hidden />
            {t("button")}
          </Button>
        )}
        render={(dialog) => (
          <SellDialog
            {...dialog}
            choices={[{ id: workbookId, title, unitPrice, onHand, buyerRule, className, kind }]}
            methods={methods}
          />
        )}
      />
      {disabledReason ? <p className="text-xs text-text-muted">{disabledReason}</p> : null}
    </div>
  );
}

/** A workbook the Sell dialog can sell, with the price, stock and buyer rule the page read. */
export type SellChoice = {
  id: string;
  title: string;
  unitPrice: number;
  onHand: number;
  buyerRule: WorkbookBuyerRuleValue;
  /** The class the warning names (null: the workbook's sessions only). */
  className: string | null;
  /** Z7 — a codes product sells codes (the done screen shows them). */
  kind?: WorkbookKindValue;
};

/**
 * Y14 (D-Y14 item 3) — "Sell workbook" on a session page: buying without
 * attending. The same Sell dialog with a choice of the workbooks the session
 * offers (those with copies on hand), the sale linked to the session.
 */
export function SessionSellButton({
  sessionId,
  choices,
  methods,
}: {
  sessionId: string;
  choices: SellChoice[];
  methods: Option[];
}) {
  const t = useTranslations("Workbooks.sessionCard");
  return (
    <DialogLauncher
      button={(open) => (
        <Button className="h-11 w-full px-4 sm:w-auto md:h-10" onClick={open} disabled={choices.length === 0}>
          <ShoppingCart className="size-4" aria-hidden />
          {t("sell")}
        </Button>
      )}
      render={(dialog) => <SellDialog {...dialog} choices={choices} methods={methods} sessionId={sessionId} />}
    />
  );
}

function SellDialog({
  open,
  onOpenChange,
  choices,
  methods,
  sessionId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** One workbook (its own page) or the session's (Y14) — at least one. */
  choices: SellChoice[];
  methods: Option[];
  /** Y14 — the session the sale is made at, if any. */
  sessionId?: string;
}) {
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState(choices[0]?.id ?? "");
  const chosen = choices.find((choice) => choice.id === selectedId) ?? choices[0];
  const kind: WorkbookKindValue = chosen?.kind ?? "WORKBOOK";
  const t = useProductText(kind, "sell");
  const tToast = useProductText(kind, "toasts");
  const errorText = useErrorText(kind);
  const workbookId = chosen?.id ?? "";
  const title = chosen?.title ?? "";
  const unitPrice = chosen?.unitPrice ?? 0;
  const onHand = chosen?.onHand ?? 0;
  const buyerRule = chosen?.buyerRule ?? "ANYONE";
  const [quantity, setQuantity] = useState("1");
  const [buyerKindChoice, setBuyerKind] = useState<"student" | "walkIn">("student");
  // Z6: "This class's students only" has no walk-in.
  const buyerKind = buyerRule === "CLASS_ONLY" ? "student" : buyerKindChoice;
  const [student, setStudent] = useState<TypeAheadResult | null>(null);
  const [anyway, setAnyway] = useState(false);
  // Z6: whether the picked student is one of the class's (asked once per pick and workbook).
  const [membership, setMembership] = useState<{ key: string; inClass: boolean | null } | null>(null);
  const memberKey = student ? `${workbookId}:${student.id}` : null;
  const scope = useWorkbookScope();
  const inWorkspace = scope.workspace;
  const { checkBuyer } = scope;
  useEffect(() => {
    if (!memberKey || !student || buyerRule === "ANYONE") return;
    let live = true;
    void checkBuyer(workbookId, student.id).then((answer) => {
      if (live) setMembership({ key: memberKey, inClass: answer });
    });
    return () => {
      live = false;
    };
  }, [memberKey, student, workbookId, buyerRule, checkBuyer]);
  const studentInClass = buyerRule === "ANYONE" ? true : membership?.key === memberKey ? membership.inClass : null;
  const [state, dispatch, pending] = useGuardedActionState(scope.sell, IDLE_WORKBOOK_STATE);
  const klass = chosen?.className ?? t("thisWorkbooksClass");
  // Outside the class: a walk-in, or a picked student who isn't the class's.
  const outside =
    buyerRule !== "ANYONE" &&
    (buyerKind === "walkIn" || (student !== null && studentInClass === false) || state.error === "notClassStudent");
  const blocked = outside && buyerRule === "CLASS_ONLY";
  const needsTick = outside && buyerRule === "CLASS_WARN";
  useActionFeedback(state, { success: tToast("sold") });
  const { clientErrors, check } = useClientValidation(inWorkspace ? workspaceWorkbookSaleSchema : workbookSaleSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const copies = Number(quantity);
  const total = Number.isInteger(copies) && copies > 0 ? unitPrice * copies : null;

  // After the sale: the receipt, then Done (D-Y13 item 4). Z7: a codes
  // product's codes, shown here once to the seller.
  if (state.status === "sold" && state.saleId) {
    return (
      <DialogShell open={open} onOpenChange={onOpenChange} size="narrow" title={t("doneTitle")} cancelLabel={t("done")}>
        <div className="flex flex-col items-start gap-4">
          <p className="flex items-center gap-2 text-sm text-text-primary">
            <CheckCircle2 className="size-5 text-success-fg" aria-hidden />
            {t("doneBody", { title })}
          </p>
          {state.codes && state.codes.length > 0 ? (
            <SoldCodesList groups={[{ codes: state.codes }]} className="w-full" />
          ) : null}
          {/* Z8: an assistant has no receipt page (the scope gives none). */}
          {scope.receiptHref ? (
            <LinkButton href={scope.receiptHref(workbookId, state.saleId)} className="w-full sm:w-auto">
              <Printer className="size-4" aria-hidden />
              {t("printReceipt")}
            </LinkButton>
          ) : null}
        </div>
      </DialogShell>
    );
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={choices.length > 1 ? t("titleSession") : t("title", { title })}
      description={t("description", { price: formatMoney(unitPrice, locale), onHand: formatNumber(onHand, locale) })}
      formProps={{ onSubmit: submitWith(check, dispatch), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={total !== null ? t("confirm", { total: formatMoney(total, locale) }) : t("confirmPlain")}
      submitPending={pending}
      submitDisabled={blocked || (needsTick && !anyway)}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <input type="hidden" name="expectedUnitPrice" value={String(unitPrice)} />
      {sessionId ? <input type="hidden" name="sessionId" value={sessionId} /> : null}
      <input type="hidden" name="studentProfileId" value={buyerKind === "student" ? (student?.id ?? "") : ""} />
      {needsTick && anyway ? <input type="hidden" name="outsideBuyerConfirmed" value="on" /> : null}
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <ErrorSummary fieldErrors={fieldErrors} />

        {/* Y14 — on a session page: which of the session's workbooks. */}
        {choices.length > 1 ? (
          <Field id="sell-workbook" label={t("workbook")}>
            <Select
              id="sell-workbook"
              value={workbookId}
              onValueChange={(value) => {
                setSelectedId(value);
                setAnyway(false);
              }}
              options={choices.map((choice) => ({
                value: choice.id,
                label: t("workbookOption", { title: choice.title, price: formatMoney(choice.unitPrice, locale) }),
              }))}
            />
          </Field>
        ) : null}

        <FieldGrid>
          <Field
            id="sell-quantity"
            label={t("quantity")}
            hint={total !== null ? t("total", { total: formatMoney(total, locale) }) : undefined}
            error={errorText(fieldErrors?.quantity, state.errorValues)}
          >
            <Input
              id="sell-quantity"
              name="quantity"
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              required
              autoComplete="off"
            />
          </Field>
          {/* Z8: a workspace sale is paid in its hidden Cash, set on the server. */}
          {inWorkspace ? null : (
            <Field id="sell-paymentMethodId" label={t("method")} error={errorText(fieldErrors?.paymentMethodId)}>
              <Select id="sell-paymentMethodId" name="paymentMethodId" defaultValue={methods[0]?.value ?? ""} options={methods} />
            </Field>
          )}
        </FieldGrid>

        <Choice
          label={t("buyer")}
          name="buyerKind"
          value={buyerKind}
          onChange={(value) => {
            setBuyerKind(value);
            setAnyway(false);
          }}
          options={[
            { value: "student", label: t("buyerStudent"), icon: <UserRound className="size-4" aria-hidden /> },
            // Z6 (D-Z06 item 4): no walk-in for "This class's students only".
            ...(buyerRule === "CLASS_ONLY" ? [] : [{ value: "walkIn" as const, label: t("buyerWalkIn") }]),
          ]}
          hint={buyerRule === "CLASS_ONLY" ? t("classOnlyHint", { class: klass }) : undefined}
        />

        {buyerKind === "student" ? (
          student ? (
            <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 md:min-h-10">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-text-primary">{student.primary}</span>
                {student.secondary ? (
                  <span className="block text-xs text-text-secondary" dir="ltr">
                    {student.secondary}
                  </span>
                ) : null}
              </span>
              <Button
                type="button"
                variant="ghost"
                className="h-11 px-3 md:h-10"
                onClick={() => {
                  setStudent(null);
                  setAnyway(false);
                }}
              >
                <X className="size-4" aria-hidden />
                {t("changeStudent")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <BuyerPicker onPick={setStudent} />
              {fieldErrors?.studentProfileId ? (
                <FormMessage className="text-xs">{errorText(fieldErrors.studentProfileId)}</FormMessage>
              ) : null}
            </div>
          )
        ) : (
          <Field id="sell-buyerName" label={t("walkInName")} optional hint={t("walkInHint")} error={errorText(fieldErrors?.buyerName)}>
            <Input id="sell-buyerName" name="buyerName" maxLength={WORKBOOK_BUYER_NAME_MAX} autoComplete="off" />
          </Field>
        )}

        {/* Z6 (D-Z06 item 4) — a buyer outside the class. */}
        {blocked ? <FormMessage>{t("notForThisBuyer", { class: klass })}</FormMessage> : null}
        {needsTick ? (
          <div className="flex flex-col gap-1 rounded-lg border border-warning/50 bg-warning-bg px-3 py-2">
            <p className="text-sm font-medium text-warning-fg">{t("notClassStudent", { class: klass })}</p>
            <label htmlFor="sell-anyway" className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-primary md:min-h-10">
              <Checkbox id="sell-anyway" checked={anyway} onCheckedChange={(next) => setAnyway(Boolean(next))} />
              {t("sellAnyway")}
            </label>
          </div>
        ) : null}
      </div>
    </DialogShell>
  );
}

/**
 * The Sell dialog's student search: the type-ahead's rules (300 ms debounce,
 * at least 2 characters, 8 results, docs/04 §11.8) without its own `<form>`,
 * which cannot nest inside the dialog's. Enter picks the first match and
 * never submits the sale. The input has no `name`, so nothing typed here is
 * posted; the pick is the hidden `studentProfileId`.
 */
function BuyerPicker({ onPick }: { onPick: (result: TypeAheadResult) => void }) {
  const t = useTranslations("Workbooks.sell");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TypeAheadResult[] | null>(null);
  const latest = useRef(0);
  const { searchBuyers } = useWorkbookScope();

  useEffect(() => {
    const trimmed = query.trim();
    const request = ++latest.current;
    if (trimmed.length < 2) return;
    const timer = setTimeout(() => {
      void searchBuyers(trimmed).then((found) => {
        if (request === latest.current) setResults(found);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, searchBuyers]);
  // Below two characters nothing is searched, and no stale list shows.
  const shown = query.trim().length >= 2 ? results : null;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="sell-student-search" className="text-sm font-medium text-text-primary">
        {t("studentSearch")}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" aria-hidden />
        <Input
          id="sell-student-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (shown && shown.length > 0) onPick(shown[0]);
          }}
          placeholder={t("studentSearchPlaceholder")}
          autoComplete="off"
          className="ps-9"
          aria-describedby="sell-student-search-hint"
        />
      </div>
      <p id="sell-student-search-hint" className="text-xs text-text-muted">
        {t("studentSearchHint")}
      </p>
      {shown !== null ? (
        shown.length === 0 ? (
          <p className="text-sm text-text-secondary">{t("studentNone")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border-subtle rounded-lg border border-border" aria-live="polite">
            {shown.map((result) => (
              <li key={result.id}>
                <button
                  type="button"
                  onClick={() => onPick(result)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-start transition-ui hover:bg-surface-hover focus-ring md:min-h-10"
                >
                  <span className="min-w-0 truncate text-sm font-medium text-text-primary">{result.primary}</span>
                  {result.secondary ? (
                    <span className="shrink-0 text-xs text-text-secondary" dir="ltr">
                      {result.secondary}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

// ── Void a sale ─────────────────────────────────────────────────────────────

export function VoidSaleButton({ saleId, kind = "WORKBOOK" }: { saleId: string; kind?: WorkbookKindValue }) {
  const t = useProductText(kind, "void");
  return (
    <DialogLauncher
      button={(open) => (
        <Button type="button" variant="ghost" className="h-11 w-full px-3 md:h-10 md:w-auto" onClick={open}>
          <Ban className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <VoidSaleDialog {...dialog} saleId={saleId} kind={kind} />}
    />
  );
}

function VoidSaleDialog({
  open,
  onOpenChange,
  saleId,
  kind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleId: string;
  kind: WorkbookKindValue;
}) {
  const t = useProductText(kind, "void");
  const tToast = useProductText(kind, "toasts");
  const errorText = useErrorText(kind);
  const locale = useLocale();
  // Z7 (D-Z07 item 3): a used code is written off, not put back in stock.
  const [used, setUsed] = useState(false);
  const scope = useWorkbookScope();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.voidSale(previous, formData);
      // CP-B: the toast is raised here, not from an effect on `state` — closing
      // the dialog (and the voided row dropping its Void button) unmounts this
      // component in the same render that brings the result.
      if (next.status) {
        notify("success", used ? tToast("voidedUsed") : tToast("voided"));
        onOpenChange(false);
      }
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => dispatch(formData));
        },
        noValidate: true,
      }}
      cancelLabel={t("cancel")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="saleId" value={saleId} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error)}</FormMessage> : null}
        <Field id="void-reason" label={t("reason")} error={errorText(state.fieldErrors?.reason)}>
          <Input id="void-reason" name="reason" maxLength={WORKBOOK_NOTE_MAX} required autoComplete="off" autoFocus />
        </Field>
        {kind === "CODE" ? (
          <label htmlFor="void-codes-used" className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-border px-3 py-2 md:min-h-10">
            <Checkbox id="void-codes-used" checked={used} onCheckedChange={(next) => setUsed(Boolean(next))} className="mt-0.5" />
            <span className="flex flex-col">
              <span className="text-sm font-medium text-text-primary">{t("used")}</span>
              <span className="text-xs text-text-muted">{used ? t("usedOn") : t("usedOff")}</span>
            </span>
            {used ? <input type="hidden" name="codesUsed" value="on" /> : null}
          </label>
        ) : null}
      </div>
    </DialogShell>
  );
}

// ── Pay the teacher ─────────────────────────────────────────────────────────

export function PayTeacherButton({
  workbookId,
  teacherName,
  owed,
  kind = "WORKBOOK",
}: {
  workbookId: string;
  teacherName: string;
  /** The teacher's position in piastres: > 0 owed, ≤ 0 nothing owed. */
  owed: number;
  /** Z7 — the wording ("codes sold"). */
  kind?: WorkbookKindValue;
}) {
  const t = useTranslations("Workbooks.pay");
  // Z6 (D-Z06 item 5): the Settlement section's one button — the payout of
  // what is owed when something is, otherwise an advance.
  return (
    <DialogLauncher
      button={(open) => (
        <Button
          variant={owed > 0 ? "default" : "outline"}
          className="h-11 w-full px-4 sm:w-auto md:h-10"
          onClick={open}
        >
          <HandCoins className="size-4" aria-hidden />
          {owed > 0 ? t("buttonOwed") : t("buttonAdvance")}
        </Button>
      )}
      render={(dialog) => (
        <PayTeacherDialog {...dialog} workbookId={workbookId} teacherName={teacherName} owed={owed} productKind={kind} />
      )}
    />
  );
}

function PayTeacherDialog({
  open,
  onOpenChange,
  workbookId,
  teacherName,
  owed,
  productKind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  teacherName: string;
  owed: number;
  productKind: WorkbookKindValue;
}) {
  const t = useProductText(productKind, "pay");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText(productKind);
  const locale = useLocale();
  const owes = owed > 0;
  const [kind, setKind] = useState<"PAYOUT" | "ADVANCE">(owes ? "PAYOUT" : "ADVANCE");
  const scope = useWorkbookScope();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.payTeacher(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: tToast("paid") });
  const { clientErrors, check } = useClientValidation(workbookTeacherPaySchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { teacher: teacherName })}
      description={owes ? t("descriptionOwed", { owed: formatMoney(owed, locale) }) : t("descriptionNothing")}
      formProps={{ onSubmit: submitWith(check, dispatch), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={t("confirm")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="workbookId" value={workbookId} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <Choice
          label={t("kind")}
          name="kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: "PAYOUT", label: t("kindPayout"), disabled: !owes },
            { value: "ADVANCE", label: t("kindAdvance") },
          ]}
          hint={kind === "PAYOUT" ? t("kindPayoutHint") : t("kindAdvanceHint")}
        />
        <Field
          id="pay-amount"
          label={t("amount")}
          error={errorText(fieldErrors?.amount, state.errorValues)}
        >
          <Input
            // The amount defaults to what is owed (D-Y13 item 3).
            key={kind}
            id="pay-amount"
            name="amount"
            type="text"
            inputMode="decimal"
            dir="ltr"
            defaultValue={kind === "PAYOUT" && owes ? piastresToInputValue(owed) : ""}
            required
            autoComplete="off"
          />
        </Field>
        <Field id="pay-note" label={t("note")} optional error={errorText(fieldErrors?.note)}>
          <Input id="pay-note" name="note" maxLength={WORKBOOK_NOTE_MAX} autoComplete="off" />
        </Field>
      </div>
    </DialogShell>
  );
}

// ── Delete (Z6, D-Z06 item 6) ──────────────────────────────────────────────

/**
 * Delete a workbook — offered only when nothing is on hand and the teacher is
 * exactly settled (the page decides; the server re-checks under the lock).
 * A soft delete: the confirmation says the sales and payments stay on record
 * and in the figures. After it, the list.
 */
export function DeleteWorkbookButton({
  workbookId,
  title,
  kind = "WORKBOOK",
}: {
  workbookId: string;
  title: string;
  /** Z7 — the wording, and the list to go back to. */
  kind?: WorkbookKindValue;
}) {
  const t = useProductText(kind, "delete");
  return (
    <DialogLauncher
      button={(open) => (
        <Button variant="outline" className="h-11 w-full px-4 text-danger-fg sm:w-auto md:h-10" onClick={open}>
          <Trash2 className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <DeleteWorkbookDialog {...dialog} workbookId={workbookId} title={title} kind={kind} />}
    />
  );
}

function DeleteWorkbookDialog({
  open,
  onOpenChange,
  workbookId,
  title,
  kind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  title: string;
  kind: WorkbookKindValue;
}) {
  const t = useProductText(kind, "delete");
  const tToast = useProductText(kind, "toasts");
  const errorText = useErrorText(kind);
  const locale = useLocale();
  const router = useRouter();
  const scope = useWorkbookScope();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.deleteProduct(previous, formData);
      if (next.status === "deleted") {
        onOpenChange(false);
        router.replace(scope.listHref(kind));
      }
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: tToast("deleted") });

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("title", { title })}
      description={t("description")}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => dispatch(formData));
        },
        noValidate: true,
      }}
      cancelLabel={t("cancel")}
      submitLabel={t("confirm")}
      submitVariant="destructive"
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <div className="flex flex-col gap-3">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-text-secondary">
          <li>{t("keeps")}</li>
          <li>{t("leaves")}</li>
        </ul>
      </div>
    </DialogShell>
  );
}

// ── Codes (Z7, D-Z07) ───────────────────────────────────────────────────────

/** The largest file Add codes reads (1,000 lines of 100 characters, with room). */
const CODE_FILE_MAX_BYTES = 256 * 1024;

/**
 * **Add codes** (D-Z07 item 2) — paste codes one per line, or upload a .txt
 * or .csv with one per line (read into the same box, so what is posted is
 * what staff see). The server's own parser runs here as they type: the count
 * to add, or the blank, repeated and over-long lines by number. Up to 1,000
 * a batch. The price per code and the cut work like Receive copies'.
 */
export function AddCodesButton({ workbookId, onHand, restock }: { workbookId: string; onHand: number; restock: RestockDefaults }) {
  const t = useTranslations("Codes.addDialog");
  return (
    <DialogLauncher
      draft={`codes-${workbookId}`}
      button={(open) => (
        <Button className="h-11 w-full px-4 sm:w-auto md:h-10" onClick={open}>
          <KeyRound className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <AddCodesDialog {...dialog} workbookId={workbookId} onHand={onHand} restock={restock} />}
    />
  );
}

function AddCodesDialog({
  open,
  onOpenChange,
  workbookId,
  onHand,
  restock,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  onHand: number;
  restock: RestockDefaults;
}) {
  const t = useTranslations("Codes.addDialog");
  const tStock = useTranslations("Workbooks.stockDialog");
  const tForm = useProductText("CODE", "form");
  const tToast = useTranslations("Codes.toasts");
  const errorText = useErrorText("CODE");
  const locale = useLocale();
  const [text, setText] = useState("");
  // AA3: codes are never stored, so switching language asks before losing them.
  useUnstoredField("codes", text.trim() !== "");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [cutType, setCutType] = useDraftState<"FIXED" | "PERCENTAGE">("cutType", restock.centerShareType);
  const scope = useWorkbookScope();
  const inWorkspace = scope.workspace;
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.addCodes(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, {
    success: tToast("added", { count: state.codeCount ?? 0, countLabel: formatNumber(state.codeCount ?? 0, locale) }),
  });
  const { clientErrors, check } = useClientValidation(inWorkspace ? workspaceWorkbookCodesAddSchema : workbookCodesAddSchema);
  const parsed = text.trim() === "" ? null : parseCodeBatch(text);
  const preview =
    parsed === null
      ? null
      : parsed.ok
        ? null
        : parsed.error === "tooManyCodes"
          ? errorText("tooManyCodes", { count: parsed.count })
          : parsed.error === "badCodeLines"
            ? errorText("badCodeLines", {
                // The first ten of each, and how many more — as the server answers.
                blank: lineList(parsed.blank).list,
                blankMore: lineList(parsed.blank).more,
                duplicate: lineList(parsed.duplicate).list,
                duplicateMore: lineList(parsed.duplicate).more,
                tooLong: lineList(parsed.tooLong).list,
                tooLongMore: lineList(parsed.tooLong).more,
              })
            : errorText(parsed.error);
  const codesError = preview ?? errorText(clientErrors?.codes ?? state.fieldErrors?.codes, state.errorValues);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const count = parsed?.ok ? parsed.codes.length : 0;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description", { onHand: formatNumber(onHand, locale) })}
      formProps={{
        onSubmit: submitWith((form, data) => (parsed?.ok ?? false) && check(form, data), dispatch),
        noValidate: true,
      }}
      cancelLabel={tStock("cancel")}
      submitLabel={count > 0 ? t("confirmCount", { count, countLabel: formatNumber(count, locale) }) : t("confirm")}
      submitPending={pending}
      submitDisabled={!parsed?.ok}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        {restock.inactive ? <FormMessage tone="info">{t("reactivates")}</FormMessage> : null}
        <Field
          id="codes-text"
          label={t("codes")}
          hint={t("hint", { max: formatNumber(MAX_CODES_PER_BATCH, locale) })}
          error={codesError}
        >
          <Textarea
            id="codes-text"
            name="codes"
            dir="ltr"
            rows={8}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setFileNote(null);
            }}
            spellCheck={false}
            autoComplete="off"
            autoFocus
            className="font-mono text-sm"
          />
        </Field>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <label
            htmlFor="codes-file"
            className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border-control bg-surface px-4 text-sm font-medium text-text-primary transition-ui focus-within:ring-2 focus-within:ring-brand/40 hover:bg-surface-hover md:min-h-10"
          >
            <Upload className="size-4" aria-hidden />
            {t("upload")}
            <input
              id="codes-file"
              type="file"
              accept={CODE_FILE_ACCEPT}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                if (file.size > CODE_FILE_MAX_BYTES) {
                  setFileNote(t("fileTooLarge"));
                  return;
                }
                void file.text().then((content) => {
                  setText(content);
                  setFileNote(t("fileRead", { file: file.name }));
                });
              }}
            />
          </label>
          <p className="text-xs text-text-secondary" aria-live="polite">
            {fileNote ?? (count > 0 ? t("count", { count, countLabel: formatNumber(count, locale) }) : null)}
          </p>
        </div>
        <Field id="codes-note" label={tStock("note")} optional error={errorText(fieldErrors?.note)}>
          <Input id="codes-note" name="note" maxLength={WORKBOOK_NOTE_MAX} autoComplete="off" />
        </Field>
        {/* The price per code and the cut, as Receive copies takes them (D-Z06 item 2). */}
        <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-medium text-text-primary">{tStock("priceLegend")}</legend>
          <input type="hidden" name="shownPrice" value={String(restock.price)} />
          {inWorkspace ? null : (
            <>
              <input type="hidden" name="shownShareType" value={restock.centerShareType} />
              <input type="hidden" name="shownShareValue" value={String(restock.centerShareValue)} />
            </>
          )}
          <p className="text-xs text-text-muted">{inWorkspace ? tStock("priceHintWorkspace") : t("priceHint")}</p>
          <FieldGrid>
            <Field id="codes-price" label={tForm("price")} error={errorText(fieldErrors?.price)}>
              <Input
                id="codes-price"
                name="price"
                type="text"
                inputMode="decimal"
                dir="ltr"
                defaultValue={piastresToInputValue(restock.price)}
                required
                autoComplete="off"
              />
            </Field>
            {inWorkspace ? null : (
            <Field
              id="codes-shareValue"
              label={cutType === "PERCENTAGE" ? tForm("cutPercent") : tForm("cutFixed")}
              error={errorText(fieldErrors?.shareValue)}
            >
              <Input
                key={cutType}
                id="codes-shareValue"
                name="shareValue"
                type="text"
                inputMode="decimal"
                dir="ltr"
                defaultValue={
                  cutType !== restock.centerShareType
                    ? ""
                    : cutType === "PERCENTAGE"
                      ? String(restock.centerShareValue)
                      : piastresToInputValue(restock.centerShareValue)
                }
                required
                autoComplete="off"
              />
            </Field>
            )}
          </FieldGrid>
          {inWorkspace ? null : (
            <Choice
              label={tForm("cutType")}
              name="centerShareType"
              value={cutType}
              onChange={setCutType}
              options={[
                { value: "PERCENTAGE", label: tForm("cutTypePercent") },
                { value: "FIXED", label: tForm("cutTypeFixed") },
              ]}
            />
          )}
        </fieldset>
      </div>
    </DialogShell>
  );
}

/**
 * One code in stock as the product page passes it: `masked` always, and
 * `code` in full only to `workbook.manage` (null for everyone else).
 */
export type StockCode = { id: string; masked: string; code: string | null; voidedBack: boolean };

/**
 * **Codes in stock** (D-Z07 item 4) — oldest first, the order sales take
 * them. Masked (last 4) for everyone; `workbook.manage` gets each code in
 * full from the page and a **Show** per row, and ticks codes to **Return to
 * teacher** or **Write off** (with a reason). Everyone else gets masked text
 * only — the page never sends them a code.
 */
export function CodesInStockList({
  workbookId,
  codes,
  total,
  canManage,
}: {
  workbookId: string;
  codes: StockCode[];
  /** Codes in stock in all (the list may show only the oldest ones). */
  total: number;
  canManage: boolean;
}) {
  const t = useTranslations("Codes.inStock");
  const locale = useLocale();
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const pickedIds = codes.filter((row) => picked[row.id]).map((row) => row.id);
  const allPicked = codes.length > 0 && pickedIds.length === codes.length;

  if (codes.length === 0) return <p className="text-sm text-text-secondary">{t("empty")}</p>;

  return (
    <div className="flex flex-col gap-3">
      {canManage ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <label htmlFor="codes-pick-all" className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-primary md:min-h-10">
            <Checkbox
              id="codes-pick-all"
              checked={allPicked}
              onCheckedChange={(next) =>
                setPicked(next ? Object.fromEntries(codes.map((row) => [row.id, true])) : {})
              }
            />
            {t("selectAll")}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <RemoveCodesButton workbookId={workbookId} kind="RETURNED" codeIds={pickedIds} onDone={() => setPicked({})} />
            <RemoveCodesButton workbookId={workbookId} kind="ADJUSTMENT" codeIds={pickedIds} onDone={() => setPicked({})} />
          </div>
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-border-subtle">
        {codes.map((row) => {
          const visible = row.code !== null && shown[row.id];
          const boxId = `code-pick-${row.id}`;
          return (
            <li key={row.id} className="flex min-h-11 items-center gap-3 py-1.5 md:min-h-10">
              {canManage ? (
                // A 44px target below md around the box (docs/04 §6).
                <label htmlFor={boxId} className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center md:min-h-10 md:min-w-10">
                  <Checkbox
                    id={boxId}
                    checked={Boolean(picked[row.id])}
                    onCheckedChange={(next) => setPicked((current) => ({ ...current, [row.id]: Boolean(next) }))}
                    aria-label={t("pick", { code: row.masked })}
                  />
                </label>
              ) : null}
              <code dir="ltr" className="min-w-0 flex-1 break-all font-mono text-sm text-text-primary">
                {visible ? row.code : row.masked}
              </code>
              {row.voidedBack ? <Badge variant="warning">{t("voidedBack")}</Badge> : null}
              {row.code !== null ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11 shrink-0 px-3 md:h-10"
                  aria-pressed={Boolean(visible)}
                  onClick={() => setShown((current) => ({ ...current, [row.id]: !current[row.id] }))}
                >
                  {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                  {visible ? t("hide") : t("show")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {total > codes.length ? (
        <p className="text-xs text-text-secondary">
          {t("shownOf", { shown: formatNumber(codes.length, locale), total: formatNumber(total, locale) })}
        </p>
      ) : null}
    </div>
  );
}

function RemoveCodesButton({
  workbookId,
  kind,
  codeIds,
  onDone,
}: {
  workbookId: string;
  kind: "RETURNED" | "ADJUSTMENT";
  codeIds: string[];
  onDone: () => void;
}) {
  const t = useTranslations("Codes.remove");
  const locale = useLocale();
  return (
    <DialogLauncher
      button={(open) => (
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full px-4 sm:w-auto md:h-10"
          onClick={open}
          disabled={codeIds.length === 0}
        >
          {STOCK_ICON[kind]}
          {t(`button.${kind}`, { count: codeIds.length, countLabel: formatNumber(codeIds.length, locale) })}
        </Button>
      )}
      render={(dialog) => <RemoveCodesDialog {...dialog} workbookId={workbookId} kind={kind} codeIds={codeIds} onDone={onDone} />}
    />
  );
}

function RemoveCodesDialog({
  open,
  onOpenChange,
  workbookId,
  kind,
  codeIds,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  kind: "RETURNED" | "ADJUSTMENT";
  codeIds: string[];
  onDone: () => void;
}) {
  const t = useTranslations("Codes.remove");
  const tToast = useTranslations("Codes.toasts");
  const errorText = useErrorText("CODE");
  const locale = useLocale();
  const isWriteOff = kind === "ADJUSTMENT";
  const scope = useWorkbookScope();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.removeCodes(previous, formData);
      if (next.status) {
        onOpenChange(false);
        onDone();
      }
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  const done = state.codeCount ?? 0;
  useActionFeedback(state, {
    success: tToast(isWriteOff ? "writtenOff" : "returned", { count: done, countLabel: formatNumber(done, locale) }),
  });
  const countValues = { count: codeIds.length, countLabel: formatNumber(codeIds.length, locale) };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(`title.${kind}`, countValues)}
      description={t(`description.${kind}`)}
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => dispatch(formData));
        },
        noValidate: true,
      }}
      cancelLabel={t("cancel")}
      submitLabel={t(`confirm.${kind}`)}
      submitVariant={isWriteOff ? "destructive" : "default"}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <input type="hidden" name="kind" value={kind} />
      {codeIds.map((id) => (
        <input key={id} type="hidden" name={CODE_ID_FIELD} value={id} />
      ))}
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <Field
          id="codes-remove-note"
          label={isWriteOff ? t("reason") : t("note")}
          optional={!isWriteOff}
          hint={isWriteOff ? t("reasonHint") : undefined}
          error={errorText(state.fieldErrors?.note)}
        >
          <Input
            id="codes-remove-note"
            name="note"
            maxLength={WORKBOOK_NOTE_MAX}
            required={isWriteOff}
            autoComplete="off"
            autoFocus
          />
        </Field>
      </div>
    </DialogShell>
  );
}
