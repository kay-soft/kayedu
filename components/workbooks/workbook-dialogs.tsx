"use client";

import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  CalendarCheck,
  CheckCircle2,
  Trash2,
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
import type { PaymentMethodOption } from "@/components/center/payment-method-selector";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatMoney, formatNumber } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { buyerGroups, typedBuyer, type Buyer, type SessionBuyer } from "@/lib/session-buyers";
import { useRouter } from "@/lib/i18n/navigation";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { cn } from "@/lib/utils";
import { defaultPayoutMethodId } from "@/lib/validation/paid-with";
import {
  IDLE_WORKBOOK_STATE,
  SELL_AT_SESSION_FIELD,
  WORKBOOK_BUYER_RULES,
  WORKBOOK_BUYER_NAME_MAX,
  WORKBOOK_NOTE_MAX,
  WORKBOOK_TITLE_MAX,
  workbookCreateSchema,
  workbookSaleSchema,
  workbookStockSchema,
  workbookTeacherPaySchema,
  workbookUpdateSchema,
  workspaceWorkbookCreateSchema,
  workspaceWorkbookSaleSchema,
  workspaceWorkbookStockSchema,
  workspaceWorkbookUpdateSchema,
  type WorkbookActionState,
  type WorkbookBuyerRuleValue,
  type WorkbookKindValue,
} from "@/lib/validation/workbooks";
import { useDraftState } from "@/lib/client/form-draft";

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
 * current ones); Delete is offered once the workbook is empty and settled.
 *
 * Z7 (D-Z07) / AA8 (D-AA8-4, D-AA8-5): the same dialogs serve a codes
 * product (`kind`), worded for code cards (`useProductText`). Since AA8 a
 * codes product is counted like copies — New takes "Quantity received",
 * Receive / Return / Adjust move a quantity — and no code text is typed or
 * shown anywhere. A codes product has no class.
 *
 * AA8 (D-AA8-1): "Who can buy" is Anyone or Students of this teacher; Sell
 * hides the walk-in for the second and refuses a student who isn't the
 * teacher's (asked of the server once picked). AA8 (D-AA8-3): **Sell at**
 * picks every session of the class or chosen ones (`SellAtButton`). The
 * desk's **Sell** menu is the Sell dialog with every product (`DeskSellButton`).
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
 * `count`). A codes product's own wording wins where it has one.
 */
function useErrorText(kind: WorkbookKindValue = "WORKBOOK") {
  const t = useTranslations("Workbooks.errors");
  const tCodes = useTranslations("Codes.errors");
  const locale = useLocale();
  return useCallback(
    (key: string | undefined, values?: Record<string, number | string>) => {
      if (!key) return undefined;
      const own = kind === "CODE" && tCodes.has(key);
      const translate = own ? tCodes : t;
      const safe = own || t.has(key) ? key : "failed";
      return translate(safe, {
        onHand: formatNumber(Number(values?.onHand ?? 0), locale),
        owed: formatMoney(Number(values?.owed ?? 0), locale),
        count: formatNumber(Number(values?.count ?? 0), locale),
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
  /** Who may buy (AA8: Anyone or Students of this teacher). */
  buyerRule: WorkbookBuyerRuleValue;
};

/** AA8 (D-AA8-1) — the "Who can buy" choice, Anyone first. Needs no class. */
function BuyerRuleChoice({
  value,
  onChange,
  error,
}: {
  value: WorkbookBuyerRuleValue;
  onChange: (value: WorkbookBuyerRuleValue) => void;
  error?: string;
}) {
  const t = useTranslations("Workbooks.form");
  return (
    <div className="flex flex-col gap-1">
      <Choice
        label={t("buyerRule")}
        name="buyerRule"
        value={value}
        onChange={onChange}
        options={WORKBOOK_BUYER_RULES.map((rule) => ({ value: rule, label: t(`buyerRules.${rule}`) }))}
        hint={t(`buyerRuleHints.${value}`)}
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
  // AA8 (D-AA8-4): a codes product has no class — it is never sold at a session.
  const isCodes = kind === "CODE";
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
          {isCodes ? null : (
            <Field id="workbook-classGroupId" label={t("class")} optional hint={t("classHint")} error={err("classGroupId")}>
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
          )}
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

        {/* AA8 (T28): New workbook and New code product both take the quantity received now. */}
        {editing ? null : (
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

        <BuyerRuleChoice value={buyerRule} onChange={setBuyerRule} error={err("buyerRule")} />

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
  product = "WORKBOOK",
}: {
  workbookId: string;
  kind: StockKind;
  onHand: number;
  disabled?: boolean;
  /** RECEIVED only (Z6): the current price and cut. */
  restock?: RestockDefaults;
  /** AA8 — a workbook (default) or a codes product (its cards, the same quantity). */
  product?: WorkbookKindValue;
}) {
  const t = useProductText(product, "stockDialog");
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
      render={(dialog) => (
        <StockDialog {...dialog} workbookId={workbookId} kind={kind} onHand={onHand} restock={restock} product={product} />
      )}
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
  product,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  kind: StockKind;
  onHand: number;
  restock?: RestockDefaults;
  product: WorkbookKindValue;
}) {
  const t = useProductText(product, "stockDialog");
  const tForm = useProductText(product, "form");
  const [cutType, setCutType] = useDraftState<"FIXED" | "PERCENTAGE">("cutType", restock?.centerShareType ?? "PERCENTAGE");
  const tToast = useProductText(product, "toasts");
  const errorText = useErrorText(product);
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
      <MutationIdField />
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
  methods,
  disabledReason,
  kind = "WORKBOOK",
  sessions = [],
}: {
  workbookId: string;
  title: string;
  /** Piastres per copy, as the page read it (posted back: a stale price is refused). */
  unitPrice: number;
  onHand: number;
  /** Who may buy (AA8: Anyone or Students of this teacher). */
  buyerRule: WorkbookBuyerRuleValue;
  methods: Option[];
  /** Why selling is off right now (inactive, nothing on hand), or null. */
  disabledReason: string | null;
  /** Z7 — a workbook (default) or a codes product. */
  kind?: WorkbookKindValue;
  /** BUG3 — today's open sessions that offer it: the sale may be made at one. */
  sessions?: Option[];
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
            choices={[{ id: workbookId, title, unitPrice, onHand, buyerRule, kind }]}
            methods={methods}
            sessions={sessions}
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
  /** A workbook or a codes product (the wording; AA8: both are a quantity). */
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

/**
 * AA8 (D-AA8-4, T25) — the desk's **Sell**: the Sell dialog with every
 * product of the branch that can be sold now (workbooks and code cards,
 * active with something on hand), sold to a student or a walk-in with no
 * session. The page lists them; `sellWorkbook` decides under the lock.
 */
export function DeskSellButton({ choices, methods }: { choices: SellChoice[]; methods: Option[] }) {
  const t = useTranslations("Workbooks.deskSell");
  return (
    <DialogLauncher
      button={(open) => (
        <Button variant="outline" className="h-11 px-4 md:h-10" onClick={open} disabled={choices.length === 0}>
          <ShoppingCart className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <SellDialog {...dialog} choices={choices} methods={methods} desk />}
    />
  );
}

function SellDialog({
  open,
  onOpenChange,
  choices,
  methods,
  sessionId: atSession,
  sessions = [],
  desk = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** One workbook (its own page), the session's (Y14) or the desk's (AA8) — at least one. */
  choices: SellChoice[];
  methods: Option[];
  /** Y14 — the session page's own session: the sale is made at it. */
  sessionId?: string;
  /** BUG3 — a workbook's own page: the sessions the sale may be made at (none chosen at first). */
  sessions?: Option[];
  /** AA8 — the desk's Sell menu (its own title; the choice names each kind). */
  desk?: boolean;
}) {
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState(choices[0]?.id ?? "");
  const [chosenSession, setChosenSession] = useState("");
  const sessionId = atSession ?? (chosenSession || undefined);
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
  // AA8 (D-AA8-1): "Students of this teacher" has no walk-in.
  const teacherOnly = buyerRule === "TEACHER_STUDENTS";
  const buyerKind = teacherOnly ? "student" : buyerKindChoice;
  const [student, setStudent] = useState<Buyer | null>(null);
  // Whether the picked student may buy it (asked once per pick, product and session).
  const [membership, setMembership] = useState<{ key: string; allowed: boolean | null } | null>(null);
  const memberKey = student ? `${workbookId}:${sessionId ?? ""}:${student.id}` : null;
  const scope = useWorkbookScope();
  const inWorkspace = scope.workspace;
  const { checkBuyer } = scope;
  useEffect(() => {
    if (!memberKey || !student || !teacherOnly) return;
    let live = true;
    void checkBuyer(workbookId, student.id, sessionId ?? null).then((answer) => {
      if (live) setMembership({ key: memberKey, allowed: answer });
    });
    return () => {
      live = false;
    };
  }, [memberKey, student, workbookId, teacherOnly, checkBuyer, sessionId]);
  const studentAllowed = !teacherOnly ? true : membership?.key === memberKey ? membership.allowed : null;
  const [state, dispatch, pending] = useGuardedActionState(scope.sell, IDLE_WORKBOOK_STATE);
  // A picked student who isn't the teacher's (or the server said so): no sale.
  const blocked = teacherOnly && ((student !== null && studentAllowed === false) || state.error === "notForThisBuyer");
  useActionFeedback(state, { success: tToast("sold") });
  const { clientErrors, check } = useClientValidation(inWorkspace ? workspaceWorkbookSaleSchema : workbookSaleSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const copies = Number(quantity);
  const total = Number.isInteger(copies) && copies > 0 ? unitPrice * copies : null;

  // After the sale: the receipt, then Done (D-Y13 item 4).
  if (state.status === "sold" && state.saleId) {
    return (
      <DialogShell open={open} onOpenChange={onOpenChange} size="narrow" title={t("doneTitle")} cancelLabel={t("done")}>
        <div className="flex flex-col items-start gap-4">
          <p className="flex items-center gap-2 text-sm text-text-primary">
            <CheckCircle2 className="size-5 text-success-fg" aria-hidden />
            {t("doneBody", { title })}
          </p>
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
      title={desk ? t("titleDesk") : choices.length > 1 ? t("titleSession") : t("title", { title })}
      description={t("description", { price: formatMoney(unitPrice, locale), onHand: formatNumber(onHand, locale) })}
      formProps={{ onSubmit: submitWith(check, dispatch), noValidate: true }}
      cancelLabel={t("cancel")}
      submitLabel={total !== null ? t("confirm", { total: formatMoney(total, locale) }) : t("confirmPlain")}
      submitPending={pending}
      submitDisabled={blocked}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <MutationIdField />
      <input type="hidden" name="workbookId" value={workbookId} />
      <input type="hidden" name="expectedUnitPrice" value={String(unitPrice)} />
      {sessionId ? <input type="hidden" name="sessionId" value={sessionId} /> : null}
      <input type="hidden" name="studentProfileId" value={buyerKind === "student" ? (student?.id ?? "") : ""} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <ErrorSummary fieldErrors={fieldErrors} />

        {/* Y14 — on a session page: which of the session's workbooks. */}
        {choices.length > 1 ? (
          <Field id="sell-workbook" label={desk ? t("product") : t("workbook")}>
            <Select
              id="sell-workbook"
              value={workbookId}
              onValueChange={setSelectedId}
              options={choices.map((choice) => ({
                value: choice.id,
                label:
                  desk && choice.kind === "CODE"
                    ? t("codeOption", { title: choice.title, price: formatMoney(choice.unitPrice, locale) })
                    : t("workbookOption", { title: choice.title, price: formatMoney(choice.unitPrice, locale) }),
              }))}
            />
          </Field>
        ) : null}

        {/* BUG3 — on a workbook's own page: at one of today's sessions, or none. */}
        {!atSession && sessions.length > 0 ? (
          <Field id="sell-session" label={t("session")} hint={t("sessionHint")}>
            <Select
              id="sell-session"
              value={chosenSession}
              onValueChange={setChosenSession}
              options={[{ value: "", label: t("sessionNone") }, ...sessions]}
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
          onChange={setBuyerKind}
          options={[
            { value: "student", label: t("buyerStudent"), icon: <UserRound className="size-4" aria-hidden /> },
            // AA8 (D-AA8-1): no walk-in for "Students of this teacher".
            ...(teacherOnly ? [] : [{ value: "walkIn" as const, label: t("buyerWalkIn") }]),
          ]}
          hint={teacherOnly ? t("teacherOnlyHint") : undefined}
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
                onClick={() => setStudent(null)}
              >
                <X className="size-4" aria-hidden />
                {t("changeStudent")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <BuyerPicker key={sessionId ?? ""} sessionId={sessionId ?? null} onPick={setStudent} />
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

        {/* AA8 (D-AA8-1) — a student who isn't the teacher's. */}
        {blocked ? <FormMessage>{t("notTeacherStudent")}</FormMessage> : null}
      </div>
    </DialogShell>
  );
}

/**
 * The Sell dialog's student picker. With a session (BUG3, D-BUG3-13) it opens
 * on that session's students — who attended first, then the others, by name —
 * and typing filters them. The branch-wide search runs beside it (300 ms
 * debounce, at least 2 characters, 8 results, docs/04 §11.8), so any student
 * code of the branch works. It has no `<form>` of its own, which cannot nest
 * inside the dialog's: Enter picks the code typed in full, else the first
 * match, and never submits the sale. The input has no `name`, so nothing
 * typed here is posted; the pick is the hidden `studentProfileId`.
 */
function BuyerPicker({ sessionId, onPick }: { sessionId: string | null; onPick: (buyer: Buyer) => void }) {
  const t = useTranslations("Workbooks.sell");
  const [query, setQuery] = useState("");
  // The branch search's last answer, and what was typed when it was asked.
  const [answer, setAnswer] = useState<{ query: string; rows: Buyer[] } | null>(null);
  // The session's students; null until they are read.
  const [ofSession, setOfSession] = useState<SessionBuyer[] | null>(null);
  const latest = useRef("");
  const { searchBuyers, sessionBuyers } = useWorkbookScope();
  const typed = query.trim();

  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    // A list that could not be read leaves the search, which finds everyone.
    void sessionBuyers(sessionId)
      .catch(() => [])
      .then((rows) => {
        if (live) setOfSession(rows);
      });
    return () => {
      live = false;
    };
  }, [sessionId, sessionBuyers]);

  useEffect(() => {
    latest.current = typed;
    if (typed.length < 2) return;
    const timer = setTimeout(() => {
      void searchBuyers(typed).then((rows) => {
        if (latest.current === typed) setAnswer({ query: typed, rows });
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [typed, searchBuyers]);

  // Below two characters the branch is not searched, and no stale answer shows.
  const found = typed.length >= 2 && answer ? answer.rows : [];
  const groups = buyerGroups(typed, ofSession ?? [], found);
  const count = groups.attended.length + groups.others.length + groups.branch.length;
  const answered = typed.length >= 2 && answer?.query === typed;
  const listed = [
    { key: "attended", label: t("groupAttended"), rows: groups.attended },
    { key: "others", label: t("groupOthers"), rows: groups.others },
    { key: "branch", label: t("groupBranch"), rows: groups.branch },
  ].filter((group) => group.rows.length > 0);

  /** Enter: a code scanned or typed fast is looked up now, not after the pause. */
  async function pickTyped() {
    if (typed === "") return;
    const rows = answered || typed.length < 2 ? found : await searchBuyers(typed);
    if (latest.current !== typed) return;
    const best = typedBuyer(typed, buyerGroups(typed, ofSession ?? [], rows));
    if (best) onPick(best);
    else setAnswer({ query: typed, rows });
  }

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
            void pickTyped();
          }}
          placeholder={t("studentSearchPlaceholder")}
          autoComplete="off"
          className="ps-9"
          aria-describedby="sell-student-search-hint"
        />
      </div>
      <p id="sell-student-search-hint" className="text-xs text-text-muted">
        {sessionId ? t("sessionStudentHint") : t("studentSearchHint")}
      </p>
      {sessionId && ofSession === null ? (
        <p className="text-sm text-text-secondary" role="status">
          {t("sessionLoading")}
        </p>
      ) : null}
      {count > 0 ? (
        <div className="max-h-72 overflow-y-auto overscroll-contain rounded-lg border border-border">
          {listed.map((group) => (
            <section key={group.key} aria-label={sessionId ? group.label : undefined}>
              {sessionId ? (
                <p className="border-b border-border-subtle bg-surface-subtle px-3 py-1.5 text-xs font-medium text-text-secondary">
                  {group.label}
                </p>
              ) : null}
              <ul className="flex flex-col divide-y divide-border-subtle" aria-live={sessionId ? undefined : "polite"}>
                {group.rows.map((buyer) => (
                  <li key={buyer.id}>
                    <button
                      type="button"
                      onClick={() => onPick(buyer)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-start transition-ui hover:bg-surface-hover focus-ring md:min-h-10"
                    >
                      <span className="min-w-0 truncate text-sm font-medium text-text-primary">{buyer.primary}</span>
                      {buyer.secondary ? (
                        <span className="shrink-0 text-xs text-text-secondary" dir="ltr">
                          {buyer.secondary}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : answered ? (
        <p className="text-sm text-text-secondary" role="status">
          {t("studentNone")}
        </p>
      ) : sessionId && ofSession?.length === 0 && typed === "" ? (
        <p className="text-sm text-text-secondary">{t("sessionEmpty")}</p>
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
        <Button type="button" variant="ghost" className="h-11 w-full px-3 sm:w-auto md:h-10" onClick={open}>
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
  const scope = useWorkbookScope();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.voidSale(previous, formData);
      // CP-B: the toast is raised here, not from an effect on `state` — closing
      // the dialog (and the voided row dropping its Void button) unmounts this
      // component in the same render that brings the result.
      if (next.status) {
        notify("success", tToast("voided"));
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
      </div>
    </DialogShell>
  );
}

// ── Pay the teacher ─────────────────────────────────────────────────────────

export function PayTeacherButton({
  workbookId,
  teacherName,
  owed,
  methods,
  kind = "WORKBOOK",
}: {
  workbookId: string;
  teacherName: string;
  /** The teacher's position in piastres: > 0 owed, ≤ 0 nothing owed. */
  owed: number;
  /** The branch's active payment methods: the dialog asks how it was paid (BUG1). */
  methods: PaymentMethodOption[];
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
        <PayTeacherDialog {...dialog} workbookId={workbookId} teacherName={teacherName} owed={owed} methods={methods} productKind={kind} />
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
  methods,
  productKind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  teacherName: string;
  owed: number;
  methods: PaymentMethodOption[];
  productKind: WorkbookKindValue;
}) {
  const t = useProductText(productKind, "pay");
  const tToast = useTranslations("Workbooks.toasts");
  const tPaidWith = useTranslations("PaidWith");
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
      <MutationIdField />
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
        <Field id="pay-paymentMethodId" label={tPaidWith("label")} error={errorText(fieldErrors?.paymentMethodId)}>
          <Select
            id="pay-paymentMethodId"
            name="paymentMethodId"
            defaultValue={defaultPayoutMethodId(methods)}
            options={methods.map((method) => ({ value: method.id, label: method.name }))}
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

// ── Sell at (AA8, D-AA8-3) ─────────────────────────────────────────────────

/** One open session of the workbook's class, labelled on the server (date and time in the branch's words). */
export type SellAtOption = { id: string; label: string; chosen: boolean };

/**
 * **Sell at** — "Every session of the class" (the default) or "Chosen
 * sessions", a list of the class's open sessions (upcoming, and past ones
 * not yet closed) to tick. The server re-checks each id and brings the
 * session links in line under the workbook's lock (`setWorkbookSellAt`).
 */
export function SellAtButton({
  workbookId,
  sessionsOnly,
  options,
}: {
  workbookId: string;
  sessionsOnly: boolean;
  options: SellAtOption[];
}) {
  const t = useTranslations("Workbooks.sellAt");
  return (
    <DialogLauncher
      draft={`sell-at-${workbookId}`}
      button={(open) => (
        <Button variant="outline" className="h-11 w-full px-4 sm:w-auto md:h-10" onClick={open}>
          <CalendarCheck className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <SellAtDialog {...dialog} workbookId={workbookId} sessionsOnly={sessionsOnly} options={options} />}
    />
  );
}

function SellAtDialog({
  open,
  onOpenChange,
  workbookId,
  sessionsOnly,
  options,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  sessionsOnly: boolean;
  options: SellAtOption[];
}) {
  const t = useTranslations("Workbooks.sellAt");
  const errorText = useErrorText();
  const locale = useLocale();
  const scope = useWorkbookScope();
  const [mode, setMode] = useDraftState<"class" | "sessions">("sellAt", sessionsOnly ? "sessions" : "class");
  const [picked, setPicked] = useDraftState<Record<string, boolean>>(
    "picked",
    Object.fromEntries(options.filter((row) => row.chosen).map((row) => [row.id, true])),
  );
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await scope.sellAt(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: t("saved") });
  const pickedCount = options.filter((row) => picked[row.id]).length;
  const sessionsError = state.fieldErrors?.sessionIds;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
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
      submitLabel={t("save")}
      submitPending={pending}
      submitDisabled={mode === "sessions" && pickedCount === 0}
    >
      <input type="hidden" name="locale" value={locale} />
      <WorkbookScopeFields />
      <input type="hidden" name="workbookId" value={workbookId} />
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error)}</FormMessage> : null}
        <Choice
          label={t("label")}
          name="sellAt"
          value={mode}
          onChange={setMode}
          options={[
            { value: "class", label: t("everySession") },
            { value: "sessions", label: t("chosenSessions") },
          ]}
          hint={mode === "class" ? t("everySessionHint") : t("chosenSessionsHint")}
        />
        {mode === "sessions" ? (
          options.length === 0 ? (
            <p className="text-sm text-text-secondary">{t("noSessions")}</p>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-text-primary">
                {t("picked", { count: pickedCount, countLabel: formatNumber(pickedCount, locale) })}
              </legend>
              <ul className="flex max-h-80 flex-col divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border">
                {options.map((row) => {
                  const id = `sell-at-${row.id}`;
                  return (
                    <li key={row.id}>
                      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 md:min-h-10">
                        <Checkbox
                          id={id}
                          checked={Boolean(picked[row.id])}
                          onCheckedChange={(next) => setPicked({ ...picked, [row.id]: Boolean(next) })}
                        />
                        <span className="text-sm text-text-primary">{row.label}</span>
                        {picked[row.id] ? <input type="hidden" name={SELL_AT_SESSION_FIELD} value={row.id} /> : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {sessionsError ? <FormMessage className="text-xs">{errorText(sessionsError)}</FormMessage> : null}
            </fieldset>
          )
        ) : null}
      </div>
    </DialogShell>
  );
}
