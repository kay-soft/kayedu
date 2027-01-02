"use client";

import { useCallback, useRef, useState } from "react";
import { ArrowLeftRight, Ban, MoreVertical, Pencil, Search, Undo2, UserMinus, Users, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { removeFastNameAction, renameFastNameAction } from "@/app/[locale]/(center)/reception/fast/actions";
import {
  recordPaymentAction,
  refundPaymentAction,
  voidPaymentAction,
} from "@/app/[locale]/(center)/sessions/actions";
import { ChangeMethodDialog, hasOtherMethod } from "@/components/center/change-method";
import { PaymentDiscountControl, type PaymentDiscountSetup } from "@/components/center/payment-discount-control";
import { PaymentMethodSelector, type PaymentMethodOption } from "@/components/center/payment-method-selector";
import { DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { MethodCorrections } from "@/components/shared/method-corrections";
import { MutationIdField } from "@/components/shared/mutation-id-field";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger, popoverItemClass } from "@/components/ui/popover";
import { FAST_NAME_MAX, tidyFastName } from "@/lib/fast-name";
import type { FastNameRow } from "@/lib/fast-name-rows";
import { formatMoney, formatNumber } from "@/lib/format";
import { matchesPerson } from "@/lib/search";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { useMoneyRowLink } from "@/lib/ui/use-money-row-link";
import { cn } from "@/lib/utils";
import { IDLE_FAST_NAME_STATE, type FastNameActionState } from "@/lib/validation/fast-attendance";
import { IDLE_SESSION_STATE, type SessionActionState } from "@/lib/validation/sessions";

/** What a person may do to a session's fast names. The actions check every one again. */
export type FastNameRights = {
  /** Whoever adds a name corrects it. */
  rename: boolean;
  /** `attendance.correct`. */
  remove: boolean;
  recordPayment: boolean;
  void: boolean;
  refund: boolean;
};

type RowDialog = "rename" | "pay" | "void" | "refund" | "method" | "remove";

/** The list gets a "Find a name" box once it is longer than this. */
const FIND_FROM = 8;

/** A refusal in words: a key of `FastAttendance.errors`, else one the desk already has. */
export function useFastNameError(): (key: string) => string {
  const t = useTranslations("FastAttendance.errors");
  const tSessions = useTranslations("Sessions.errors");
  return (key) => (t.has(key) ? t(key) : tSessions(key));
}

/**
 * **The fast names of one session (ADD8, D-ADD8-5)** — the group "Fast
 * attendance" on the session's page, and the list on the Fast attendance page:
 * the name, paid or not, by which method, and the same void, refund and corrected
 * method as a student's card (the same Server Actions). There is no attendance
 * control: they came, so they are Present, and no link, code or phone: there is
 * no record behind the name.
 */
export function FastNames({
  rows,
  rights,
  paymentMethods,
  discount,
  readOnly,
  timeZone,
}: {
  rows: readonly FastNameRow[];
  rights: FastNameRights;
  paymentMethods: PaymentMethodOption[];
  /** Y11 — the discount line of Record payment (absent: a free session). */
  discount?: PaymentDiscountSetup;
  /** Closed, cancelled or moved: only a payment's method can still be corrected. */
  readOnly: boolean;
  timeZone: string;
}) {
  const t = useTranslations("FastAttendance.list");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  // One dialog for the whole list, not six for each name. `opened` numbers the forms: each one opened is a new form.
  const [dialog, setDialog] = useState<{ kind: RowDialog; rowId: string; opened: number } | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback((kind: RowDialog, rowId: string) => {
    setDialog((last) => ({ kind, rowId, opened: (last?.opened ?? 0) + 1 }));
    setOpen(true);
  }, []);

  if (rows.length === 0) {
    return <EmptyState compact icon={<Users />} title={t("empty")} description={t("emptyHint")} />;
  }
  const shown = rows.filter((row) => matchesPerson(query, { names: [row.name], codes: [] }));
  const current = dialog ? rows.find((row) => row.id === dialog.rowId) : undefined;

  return (
    <div className="flex flex-col gap-3">
      {rows.length > FIND_FROM ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-text-muted" aria-hidden />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("find")}
              placeholder={t("find")}
              autoComplete="off"
              className="ps-9"
            />
          </div>
          {query.trim() ? (
            <p role="status" className="text-xs text-text-muted">
              {t("findCount", { shown: formatNumber(shown.length, locale), total: formatNumber(rows.length, locale) })}
            </p>
          ) : null}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <p role="status" className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-text-muted">
          {t("noMatches")}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 3xl:grid-cols-5 4xl:grid-cols-6">
          {shown.map((row) => (
            <FastNameCard
              key={row.id}
              row={row}
              rights={rights}
              paymentMethods={paymentMethods}
              readOnly={readOnly}
              timeZone={timeZone}
              onOpen={show}
            />
          ))}
        </ul>
      )}

      {dialog && current ? (
        <FastNameDialog
          key={dialog.opened}
          kind={dialog.kind}
          row={current}
          open={open}
          onOpenChange={setOpen}
          paymentMethods={paymentMethods}
          discount={discount}
        />
      ) : null}
    </div>
  );
}

function FastNameCard({
  row,
  rights,
  paymentMethods,
  readOnly,
  timeZone,
  onOpen,
}: {
  row: FastNameRow;
  rights: FastNameRights;
  paymentMethods: PaymentMethodOption[];
  readOnly: boolean;
  timeZone: string;
  onOpen: (kind: RowDialog, rowId: string) => void;
}) {
  const t = useTranslations("FastAttendance.list");
  const tRoster = useTranslations("Sessions.roster");
  const tDiscounts = useTranslations("Discounts");
  const tMethod = useTranslations("MethodCorrection");
  const locale = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const { payment } = row;
  const paid = payment !== null && !payment.refunded;

  const actions: { kind: RowDialog; label: string; icon: React.ReactNode; danger?: boolean }[] = [];
  const icon = "size-4 shrink-0";
  if (!readOnly) {
    if (!paid && rights.recordPayment) {
      actions.push({ kind: "pay", label: tRoster("recordPayment"), icon: <Wallet className={cn(icon, "text-text-muted")} aria-hidden /> });
    }
    if (paid && rights.void) actions.push({ kind: "void", label: tRoster("void"), icon: <Ban className={icon} aria-hidden />, danger: true });
    if (paid && rights.refund) {
      actions.push({ kind: "refund", label: tRoster("refund"), icon: <Undo2 className={cn(icon, "text-text-muted")} aria-hidden /> });
    }
  }
  // BUG1B — changes no amount, so it works on a closed session too.
  if (payment?.method.change && hasOtherMethod(payment.method.change, paymentMethods)) {
    actions.push({ kind: "method", label: tMethod("action"), icon: <ArrowLeftRight className={cn(icon, "text-text-muted")} aria-hidden /> });
  }
  if (!readOnly) {
    if (rights.rename) actions.push({ kind: "rename", label: t("rename"), icon: <Pencil className={cn(icon, "text-text-muted")} aria-hidden /> });
    if (rights.remove) actions.push({ kind: "remove", label: t("remove"), icon: <UserMinus className={icon} aria-hidden />, danger: true });
  }

  // "Void their payments" on a session that is being moved links here, as for a student (AA6).
  const cardRef = useRef<HTMLLIElement>(null);
  const { id } = row;
  const canVoid = !readOnly && paid && rights.void;
  const canRefund = !readOnly && paid && rights.refund;
  const openMoneyDialog = useCallback(
    (action: "void" | "refund") => {
      if (action === "void" ? canVoid : canRefund) onOpen(action, id);
    },
    [canVoid, canRefund, onOpen, id],
  );
  useMoneyRowLink(id, cardRef, openMoneyDialog);

  return (
    <li ref={cardRef} data-fast-name className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3">
      <div className="flex items-start gap-2">
        {/* One name, in the script it was typed in. */}
        <p dir="auto" title={row.name} className="min-w-0 flex-1 truncate text-start text-[13px] leading-5 font-medium text-text-primary">
          {row.name}
        </p>
        {actions.length > 0 ? (
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger
              aria-label={tRoster("actionsFor", { name: row.name })}
              className="relative -my-1 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-ui focus-ring hover:bg-surface-hover hover:text-text-primary aria-expanded:bg-surface-hover md:size-9 md:after:absolute md:after:-inset-0.5"
            >
              <MoreVertical className="size-4" aria-hidden />
            </PopoverTrigger>
            <PopoverContent align="end" className="min-w-56">
              {actions.map((action) => (
                <button
                  key={action.kind}
                  type="button"
                  className={cn(popoverItemClass, action.danger && "text-danger-fg")}
                  onClick={() => {
                    setMenuOpen(false);
                    onOpen(action.kind, id);
                  }}
                >
                  {action.icon}
                  <span className="min-w-0 break-words">{action.label}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {payment ? (
          <>
            <span className="min-w-0 text-xs font-medium break-words text-success-fg">
              {tRoster("paid", { amount: formatMoney(payment.amount, locale), method: payment.methodLabel })}
            </span>
            {payment.discount > 0 ? (
              <Badge variant="success" aria-label={tDiscounts("badgeLabel", { amount: formatMoney(payment.discount, locale) })}>
                {tDiscounts("badge")}
              </Badge>
            ) : null}
            {payment.refunded ? <Badge variant="neutral">{tRoster("refunded")}</Badge> : null}
          </>
        ) : (
          <Badge variant="warning">{t("notPaid")}</Badge>
        )}
      </div>
      {payment ? <MethodCorrections corrections={payment.method.corrections} timeZone={timeZone} /> : null}
    </li>
  );
}

type DialogProps = { row: FastNameRow; open: boolean; onOpenChange: (open: boolean) => void };

function FastNameDialog({
  kind,
  row,
  paymentMethods,
  discount,
  ...shell
}: DialogProps & { kind: RowDialog; paymentMethods: PaymentMethodOption[]; discount?: PaymentDiscountSetup }) {
  switch (kind) {
    case "rename":
      return <RenameDialog row={row} {...shell} />;
    case "remove":
      return <RemoveDialog row={row} {...shell} />;
    case "pay":
      return <PayDialog row={row} methods={paymentMethods} discount={discount} {...shell} />;
    case "void":
      return row.payment ? <ReversalDialog kind="void" row={row} payment={row.payment} methods={paymentMethods} {...shell} /> : null;
    case "refund":
      return row.payment ? <ReversalDialog kind="refund" row={row} payment={row.payment} methods={paymentMethods} {...shell} /> : null;
    case "method":
      return row.payment?.method.change ? (
        <ChangeMethodDialog row={row.payment.method.change} methods={paymentMethods} about={row.name} {...shell} />
      ) : null;
  }
}

/** Record payment for a name that has not paid: the roster's own action, with the session's discount. */
function PayDialog({
  row,
  methods,
  discount,
  open,
  onOpenChange,
}: DialogProps & { methods: PaymentMethodOption[]; discount?: PaymentDiscountSetup }) {
  const t = useTranslations("Sessions.roster");
  const tCommon = useTranslations("Settings.common");
  const errorText = useFastNameError();
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(async (previous: SessionActionState, formData: FormData) => {
    const next = await recordPaymentAction(previous, formData);
    if (!next.error) onOpenChange(false);
    return next;
  }, IDLE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast("paymentRecorded") });
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t("recordPayment")}
      description={row.name}
      formProps={{ action: formAction }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("recordPayment")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="sessionAttendeeId" value={row.attendeeId} />
      <MutationIdField />
      <div className="flex flex-col gap-3">
        <PaymentMethodSelector methods={methods} />
        {discount ? <PaymentDiscountControl setup={discount} /> : null}
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
      </div>
    </DialogShell>
  );
}

/** Void (recorded by mistake) or Refund (the money went back): the roster's own two actions, each with its reason. */
function ReversalDialog({
  kind,
  row,
  payment,
  methods,
  open,
  onOpenChange,
}: DialogProps & { kind: "void" | "refund"; payment: NonNullable<FastNameRow["payment"]>; methods: PaymentMethodOption[] }) {
  const t = useTranslations("Sessions.roster");
  const tList = useTranslations("FastAttendance.list");
  const tPaidWith = useTranslations("PaidWith");
  const tCommon = useTranslations("Settings.common");
  const errorText = useFastNameError();
  const locale = useLocale();
  const refund = kind === "refund";
  const [state, formAction, pending] = useGuardedActionState(async (previous: SessionActionState, formData: FormData) => {
    const next = await (refund ? refundPaymentAction : voidPaymentAction)(previous, formData);
    if (!next.error && !next.fieldErrors) onOpenChange(false);
    return next;
  }, IDLE_SESSION_STATE);
  const tToast = useTranslations("Toasts");
  useActionFeedback(state, { success: () => tToast(refund ? "paymentRefunded" : "paymentVoided") });
  const placeholder = t(refund ? "refundReasonPlaceholder" : "voidReasonPlaceholder");
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t(kind)}
      description={t(refund ? "refundHelp" : "voidHelp")}
      formProps={{ action: formAction }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t(refund ? "confirmRefund" : "confirmVoid")}
      submitVariant="destructive"
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="paymentId" value={payment.id} />
      <div className="flex flex-col gap-2">
        <p className="text-xs text-text-secondary">{tList("reversalKeeps", { name: row.name })}</p>
        <Input type="text" name="reason" required maxLength={200} autoComplete="off" aria-label={placeholder} placeholder={placeholder} />
        {refund ? (
          <>
            <p className="mt-1 text-xs font-medium text-text-secondary">{tPaidWith("refundLabel")}</p>
            <PaymentMethodSelector methods={methods} />
          </>
        ) : null}
        {state.fieldErrors?.paymentMethodId ? <FormMessage>{errorText(state.fieldErrors.paymentMethodId)}</FormMessage> : null}
        {state.error ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
      </div>
    </DialogShell>
  );
}

function RenameDialog({ row, open, onOpenChange }: DialogProps) {
  const t = useTranslations("FastAttendance.list");
  const tForm = useTranslations("FastAttendance.form");
  const tCommon = useTranslations("Settings.common");
  const errorText = useFastNameError();
  const locale = useLocale();
  const [name, setName] = useState(row.name);
  const [state, formAction, pending] = useGuardedActionState(async (previous: FastNameActionState, formData: FormData) => {
    const next = await renameFastNameAction(previous, formData);
    if (next.status) onOpenChange(false);
    return next;
  }, IDLE_FAST_NAME_STATE);
  useActionFeedback(state, {
    success: t("renamed"),
    // The same name again is a question, asked in the window.
    error: (key) => (key === "sameName" ? null : errorText(key)),
  });
  // Asked about this very name: pressing again says "yes, another person". Another name is asked about again.
  const asked = state.error === "sameName" && state.sameNames?.[0] === tidyFastName(name);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("rename")}
      description={t("renameHelp")}
      formProps={{ action: formAction }}
      cancelLabel={tCommon("cancel")}
      submitLabel={asked ? tForm("sameNameYes") : t("renameSubmit")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="fastNameId" value={row.id} />
      {asked ? <input type="hidden" name="sameNameOk" value="true" /> : null}
      <div className="flex flex-col gap-3">
        <Field
          id={`fast-name-${row.id}`}
          label={tForm("name")}
          error={state.error && state.error !== "sameName" ? errorText(state.error) : undefined}
        >
          <Input
            id={`fast-name-${row.id}`}
            name="name"
            dir="auto"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={FAST_NAME_MAX}
            required
            autoComplete="off"
          />
        </Field>
        {asked ? <FormMessage tone="warning">{tForm("sameName", { count: 1, names: name })}</FormMessage> : null}
      </div>
    </DialogShell>
  );
}

function RemoveDialog({ row, open, onOpenChange }: DialogProps) {
  const t = useTranslations("FastAttendance.list");
  const tCommon = useTranslations("Settings.common");
  const errorText = useFastNameError();
  const locale = useLocale();
  const paid = row.payment !== null && !row.payment.refunded;
  const [state, formAction, pending] = useGuardedActionState(async (previous: FastNameActionState, formData: FormData) => {
    const next = await removeFastNameAction(previous, formData);
    if (next.status) onOpenChange(false);
    return next;
  }, IDLE_FAST_NAME_STATE);
  useActionFeedback(state, { success: t("removed") });
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      title={t("removeTitle", { name: row.name })}
      description={t("removeHelp")}
      formProps={{ action: formAction }}
      cancelLabel={tCommon("cancel")}
      submitLabel={t("remove")}
      submitVariant="destructive"
      submitPending={pending}
      submitDisabled={paid}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="fastNameId" value={row.id} />
      <div className="flex flex-col gap-3">
        {paid ? (
          <FormMessage tone="warning">{errorText("fastNamePaid")}</FormMessage>
        ) : (
          <Field id={`fast-remove-${row.id}`} label={t("removeReason")} optional>
            <Input id={`fast-remove-${row.id}`} name="reason" maxLength={200} autoComplete="off" />
          </Field>
        )}
        {state.error && !(paid && state.error === "fastNamePaid") ? <AnswerMessage answer={state}>{errorText(state.error)}</AnswerMessage> : null}
      </div>
    </DialogShell>
  );
}
