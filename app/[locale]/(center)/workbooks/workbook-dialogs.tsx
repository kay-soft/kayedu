"use client";

import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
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

import {
  checkWorkbookBuyerAction,
  createWorkbookAction,
  deleteWorkbookAction,
  payWorkbookTeacherAction,
  recordWorkbookStockAction,
  searchWorkbookBuyersAction,
  sellWorkbookAction,
  updateWorkbookAction,
  voidWorkbookSaleAction,
} from "@/app/[locale]/(center)/workbooks/actions";
import type { TypeAheadResult } from "@/components/center/type-ahead-search";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { ErrorSummary } from "@/components/shared/error-summary";
import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { LinkButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatMoney, formatNumber } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { ROUTES } from "@/lib/routes";
import { useRouter } from "@/lib/i18n/navigation";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useClientValidation } from "@/lib/ui/client-validation";
import { cn } from "@/lib/utils";
import {
  IDLE_WORKBOOK_STATE,
  WORKBOOK_BUYER_RULES,
  WORKBOOK_BUYER_NAME_MAX,
  WORKBOOK_NOTE_MAX,
  WORKBOOK_TITLE_MAX,
  workbookCreateSchema,
  workbookSaleSchema,
  workbookStockSchema,
  workbookTeacherPaySchema,
  workbookUpdateSchema,
  type WorkbookActionState,
  type WorkbookBuyerRuleValue,
} from "@/lib/validation/workbooks";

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
 */

export type Option = { value: string; label: string };
export type ClassOption = Option & { teacherId: string };

/** Translates a workbook refusal, filling its number (`onHand`, `owed`). */
function useErrorText() {
  const t = useTranslations("Workbooks.errors");
  const locale = useLocale();
  return useCallback(
    (key: string | undefined, values?: Record<string, number | string>) => {
      if (!key) return undefined;
      const safe = t.has(key) ? key : "failed";
      return t(safe, {
        onHand: formatNumber(Number(values?.onHand ?? 0), locale),
        owed: formatMoney(Number(values?.owed ?? 0), locale),
      });
    },
    [t, locale],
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
}: {
  teachers: Option[];
  classes: ClassOption[];
  /** Omit to create. */
  initial?: WorkbookFormInitial;
}) {
  const t = useTranslations("Workbooks");
  return (
    <DialogLauncher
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
      render={(dialog) => <WorkbookFormDialog {...dialog} teachers={teachers} classes={classes} initial={initial} />}
    />
  );
}

function WorkbookFormDialog({
  open,
  onOpenChange,
  teachers,
  classes,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teachers: Option[];
  classes: ClassOption[];
  initial?: WorkbookFormInitial;
}) {
  const t = useTranslations("Workbooks.form");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const editing = Boolean(initial);
  const [teacherId, setTeacherId] = useState(initial?.teacherId ?? teachers[0]?.value ?? "");
  const [cutType, setCutType] = useState<"FIXED" | "PERCENTAGE">(initial?.centerShareType ?? "PERCENTAGE");
  const [active, setActive] = useState(initial?.active ?? true);
  const [classId, setClassId] = useState(initial?.classGroupId ?? "");
  const [buyerRule, setBuyerRule] = useState<WorkbookBuyerRuleValue>(initial?.buyerRule ?? "ANYONE");
  const hasClass = classId !== "" || (initial?.attachedSessions ?? 0) > 0;
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await (editing ? updateWorkbookAction : createWorkbookAction)(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: editing ? tToast("saved") : tToast("created") });
  const { clientErrors, check } = useClientValidation(editing ? workbookUpdateSchema : workbookCreateSchema);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const err = (name: string) => errorText(fieldErrors?.[name], state.errorValues);
  const classOptions = classes.filter((option) => option.teacherId === teacherId);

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
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <div className="flex flex-col gap-4">
        {state.error ? <FormMessage>{errorText(state.error, state.errorValues)}</FormMessage> : null}
        <ErrorSummary fieldErrors={fieldErrors} />

        <Field id="workbook-title" label={t("title")} error={err("title")}>
          <Input id="workbook-title" name="title" defaultValue={initial?.title} maxLength={WORKBOOK_TITLE_MAX} required autoComplete="off" />
        </Field>

        <FieldGrid>
          {initial ? (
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
          <Field id="workbook-price" label={t("price")} hint={t("priceHint")} error={err("price")}>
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
        </FieldGrid>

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
  const [cutType, setCutType] = useState<"FIXED" | "PERCENTAGE">(restock?.centerShareType ?? "PERCENTAGE");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await recordWorkbookStockAction(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: tToast(`stock.${kind}`) });
  const { clientErrors, check } = useClientValidation(workbookStockSchema);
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
            <input type="hidden" name="shownShareType" value={restock.centerShareType} />
            <input type="hidden" name="shownShareValue" value={String(restock.centerShareValue)} />
            <p className="text-xs text-text-muted">{t("priceHint")}</p>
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
            </FieldGrid>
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
            choices={[{ id: workbookId, title, unitPrice, onHand, buyerRule, className }]}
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
  const t = useTranslations("Workbooks.sell");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState(choices[0]?.id ?? "");
  const chosen = choices.find((choice) => choice.id === selectedId) ?? choices[0];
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
  useEffect(() => {
    if (!memberKey || !student || buyerRule === "ANYONE") return;
    let live = true;
    void checkWorkbookBuyerAction(workbookId, student.id).then((answer) => {
      if (live) setMembership({ key: memberKey, inClass: answer });
    });
    return () => {
      live = false;
    };
  }, [memberKey, student, workbookId, buyerRule]);
  const studentInClass = buyerRule === "ANYONE" ? true : membership?.key === memberKey ? membership.inClass : null;
  const [state, dispatch, pending] = useGuardedActionState(sellWorkbookAction, IDLE_WORKBOOK_STATE);
  const klass = chosen?.className ?? t("thisWorkbooksClass");
  // Outside the class: a walk-in, or a picked student who isn't the class's.
  const outside =
    buyerRule !== "ANYONE" &&
    (buyerKind === "walkIn" || (student !== null && studentInClass === false) || state.error === "notClassStudent");
  const blocked = outside && buyerRule === "CLASS_ONLY";
  const needsTick = outside && buyerRule === "CLASS_WARN";
  useActionFeedback(state, { success: tToast("sold") });
  const { clientErrors, check } = useClientValidation(workbookSaleSchema);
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
          <LinkButton href={ROUTES.centerWorkbookReceipt(workbookId, state.saleId)} className="w-full sm:w-auto">
            <Printer className="size-4" aria-hidden />
            {t("printReceipt")}
          </LinkButton>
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
          <Field id="sell-paymentMethodId" label={t("method")} error={errorText(fieldErrors?.paymentMethodId)}>
            <Select id="sell-paymentMethodId" name="paymentMethodId" defaultValue={methods[0]?.value ?? ""} options={methods} />
          </Field>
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

  useEffect(() => {
    const trimmed = query.trim();
    const request = ++latest.current;
    if (trimmed.length < 2) return;
    const timer = setTimeout(() => {
      void searchWorkbookBuyersAction(trimmed).then((found) => {
        if (request === latest.current) setResults(found);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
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

export function VoidSaleButton({ saleId }: { saleId: string }) {
  const t = useTranslations("Workbooks.void");
  return (
    <DialogLauncher
      button={(open) => (
        <Button type="button" variant="ghost" className="h-11 w-full px-3 md:h-10 md:w-auto" onClick={open}>
          <Ban className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <VoidSaleDialog {...dialog} saleId={saleId} />}
    />
  );
}

function VoidSaleDialog({
  open,
  onOpenChange,
  saleId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleId: string;
}) {
  const t = useTranslations("Workbooks.void");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await voidWorkbookSaleAction(previous, formData);
      if (next.status) onOpenChange(false);
      return next;
    },
    IDLE_WORKBOOK_STATE,
  );
  useActionFeedback(state, { success: tToast("voided") });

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
}: {
  workbookId: string;
  teacherName: string;
  /** The teacher's position in piastres: > 0 owed, ≤ 0 nothing owed. */
  owed: number;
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
      render={(dialog) => <PayTeacherDialog {...dialog} workbookId={workbookId} teacherName={teacherName} owed={owed} />}
    />
  );
}

function PayTeacherDialog({
  open,
  onOpenChange,
  workbookId,
  teacherName,
  owed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  teacherName: string;
  owed: number;
}) {
  const t = useTranslations("Workbooks.pay");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const owes = owed > 0;
  const [kind, setKind] = useState<"PAYOUT" | "ADVANCE">(owes ? "PAYOUT" : "ADVANCE");
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await payWorkbookTeacherAction(previous, formData);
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
export function DeleteWorkbookButton({ workbookId, title }: { workbookId: string; title: string }) {
  const t = useTranslations("Workbooks.delete");
  return (
    <DialogLauncher
      button={(open) => (
        <Button variant="outline" className="h-11 w-full px-4 text-danger-fg sm:w-auto md:h-10" onClick={open}>
          <Trash2 className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => <DeleteWorkbookDialog {...dialog} workbookId={workbookId} title={title} />}
    />
  );
}

function DeleteWorkbookDialog({
  open,
  onOpenChange,
  workbookId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workbookId: string;
  title: string;
}) {
  const t = useTranslations("Workbooks.delete");
  const tToast = useTranslations("Workbooks.toasts");
  const errorText = useErrorText();
  const locale = useLocale();
  const router = useRouter();
  const [state, dispatch, pending] = useGuardedActionState(
    async (previous: WorkbookActionState, formData: FormData) => {
      const next = await deleteWorkbookAction(previous, formData);
      if (next.status === "deleted") {
        onOpenChange(false);
        router.replace(ROUTES.centerWorkbooks);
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
