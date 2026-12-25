"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Building2, GraduationCap, Percent, Scale, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { previewDiscountAction } from "@/app/[locale]/(center)/sessions/actions";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatPercent } from "@/lib/format";
import { piastresToInputValue } from "@/lib/money";
import { cn } from "@/lib/utils";
import { DISCOUNT_REASON_MAX, type DiscountPreviewState } from "@/lib/validation/discounts";

export type DiscountKindValue = "PERCENT" | "FIXED";
export type DiscountBearerValue = "BRANCH" | "TEACHER" | "SPLIT";
/** Z5 (D-Z05 item 1) — how a split's branch part is typed. */
export type DiscountSplitKindValue = "PERCENT" | "AMOUNT";

/** The dialog's fields, as typed (strings: the server parses them). */
export type DiscountDraft = {
  kind: DiscountKindValue;
  value: string;
  bearer: DiscountBearerValue;
  /** SPLIT only: the branch's part as a percent of the discount, or in EGP. */
  splitKind: DiscountSplitKindValue;
  /** SPLIT only: a whole percent 0–100 (`splitKind` PERCENT) or EGP (AMOUNT). */
  branchPart: string;
  reason: string;
};

/** A percent discount is split by percent, an amount by amount — until staff toggle it (D-Z05 item 1). */
export function defaultSplitKind(kind: DiscountKindValue): DiscountSplitKindValue {
  return kind === "PERCENT" ? "PERCENT" : "AMOUNT";
}

export const EMPTY_DISCOUNT_DRAFT: DiscountDraft = {
  kind: "PERCENT",
  value: "",
  bearer: "BRANCH",
  splitKind: "PERCENT",
  branchPart: "",
  reason: "",
};

/**
 * A stored discount (the session's, as the page passes it) → the dialog's
 * draft. A split entered as a percent comes back as a percent; one entered
 * as an amount — or set before Z5 — as EGP.
 */
export function draftFromDiscount(
  discount: {
    kind: DiscountKindValue;
    value: number;
    bearer: DiscountBearerValue;
    branchPart: number | null;
    branchPercent: number | null;
  },
  reason: string,
): DiscountDraft {
  const percentSplit = discount.bearer === "SPLIT" && discount.branchPercent !== null;
  return {
    kind: discount.kind,
    value: discount.kind === "PERCENT" ? String(discount.value) : piastresToInputValue(discount.value),
    bearer: discount.bearer,
    splitKind: discount.bearer === "SPLIT" ? (percentSplit ? "PERCENT" : "AMOUNT") : defaultSplitKind(discount.kind),
    branchPart: percentSplit
      ? String(discount.branchPercent)
      : discount.branchPart !== null
        ? piastresToInputValue(discount.branchPart)
        : "",
    reason,
  };
}

/**
 * The discount dialog (Y11, D-Y11 item 5; docs/04 §11.42): Percent or Amount,
 * the value, who bears it (Branch / Teacher / Split with the branch's part —
 * Z5, D-Z05 item 1: typed as a percent of the discount or as an amount, a
 * Percent / Amount toggle defaulting to the discount's own kind), a required
 * reason, and a **live preview** — price, discount, collected, what each side
 * bears in money and in percent of the discount, and (for
 * `center.profit.view`) the two shares. The preview
 * comes from the server (`previewDiscountAction`, lib/money.ts
 * `discountedSplit`): no cut math runs in the browser (CLAUDE.md rule 3).
 *
 * Two uses, one body:
 * - `onApply` (a payment): **Apply** hands the draft back; nothing is written
 *   until the surrounding payment form is confirmed.
 * - `children` render the footer themselves (the session-wide discount posts
 *   its own form; `formAction` and the hidden fields come from the caller).
 *
 * A full-screen sheet below `sm`, like every dialog (docs/04 §6).
 */
export function DiscountDialog({
  open,
  onOpenChange,
  sessionId,
  title,
  description,
  initial,
  onApply,
  formAction,
  hiddenFields,
  footer,
  serverErrors,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  title: string;
  description: string;
  initial: DiscountDraft;
  /** A payment's discount: Apply returns the draft and the piastres it takes off (no write). */
  onApply?: (draft: DiscountDraft, discount: number) => void;
  /** The session-wide discount: the form posts here. */
  formAction?: (formData: FormData) => void;
  hiddenFields?: React.ReactNode;
  /** Replaces the default Cancel + Apply footer (the session form's buttons). */
  footer?: React.ReactNode;
  /** Field errors from a form post (`fieldErrors`). */
  serverErrors?: Record<string, string>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden sm:max-h-[90vh] sm:max-w-md">
        {open ? (
          <DiscountForm
            sessionId={sessionId}
            title={title}
            description={description}
            initial={initial}
            onApply={onApply}
            onCancel={() => onOpenChange(false)}
            formAction={formAction}
            hiddenFields={hiddenFields}
            footer={footer}
            serverErrors={serverErrors}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DiscountForm({
  sessionId,
  title,
  description,
  initial,
  onApply,
  onCancel,
  formAction,
  hiddenFields,
  footer,
  serverErrors,
}: {
  sessionId: string;
  title: string;
  description: string;
  initial: DiscountDraft;
  onApply?: (draft: DiscountDraft, discount: number) => void;
  onCancel: () => void;
  formAction?: (formData: FormData) => void;
  hiddenFields?: React.ReactNode;
  footer?: React.ReactNode;
  serverErrors?: Record<string, string>;
}) {
  const t = useTranslations("Discounts");
  const tErrors = useTranslations("Sessions.errors");
  const locale = useLocale();
  const id = useId();
  const [draft, setDraft] = useState<DiscountDraft>(initial);
  const [answer, setPreview] = useState<{ key: string; state: DiscountPreviewState } | null>(null);
  // Nothing to price yet: no preview. An answer is shown only for the exact
  // values it was computed for, so Apply never pairs a stale amount with new input.
  const incomplete = draft.value.trim() === "" || (draft.bearer === "SPLIT" && draft.branchPart.trim() === "");
  const key = [
    draft.kind,
    draft.value,
    draft.bearer,
    draft.bearer === "SPLIT" ? draft.splitKind : "",
    draft.bearer === "SPLIT" ? draft.branchPart : "",
  ].join("|");
  const preview = !incomplete && answer?.key === key ? answer.state : null;
  const [reasonMissing, setReasonMissing] = useState(false);
  const [, startTransition] = useTransition();
  const latest = useRef(0);

  // The live preview, asked of the server a moment after the last keystroke.
  useEffect(() => {
    const token = ++latest.current;
    if (incomplete) return;
    const timer = setTimeout(() => {
      startTransition(async () => {
        try {
          const result = await previewDiscountAction({
            sessionId,
            discountKind: draft.kind,
            discountValue: draft.value,
            discountBearer: draft.bearer,
            discountSplitKind: draft.bearer === "SPLIT" ? draft.splitKind : undefined,
            discountBranchPart: draft.bearer === "SPLIT" ? draft.branchPart : undefined,
          });
          if (token === latest.current) setPreview({ key, state: result });
        } catch {
          if (token === latest.current) setPreview({ key, state: { ok: false, error: "failed" } });
        }
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [draft.kind, draft.value, draft.bearer, draft.splitKind, draft.branchPart, incomplete, key, sessionId]);

  const set = <K extends keyof DiscountDraft>(key: K, value: DiscountDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const valid = preview?.ok === true && draft.reason.trim().length > 0;
  const money = (piastres: number) => formatMoney(piastres, locale);
  const percent = (value: number) => formatPercent(value, locale);
  const fieldError = (field: string) => {
    const key = serverErrors?.[field] ?? (preview && !preview.ok && preview.field === field ? preview.error : undefined);
    return key ? tErrors(key) : null;
  };
  const previewError = preview && !preview.ok && !preview.field ? preview.error : null;
  const reasonError = serverErrors?.discountReason
    ? tErrors(serverErrors.discountReason)
    : reasonMissing
      ? tErrors("required")
      : null;

  function submit(event: React.FormEvent<HTMLFormElement>) {
    // The dialog is portalled, but React events follow the component tree: a
    // submit here must never reach a surrounding check-in form's handler.
    event.stopPropagation();
    // "Remove discount" posts as it is: nothing typed here matters to a clear.
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    if (submitter?.dataset.clear === "true") return;
    if (draft.reason.trim().length === 0) {
      event.preventDefault();
      setReasonMissing(true);
      return;
    }
    if (onApply) {
      event.preventDefault();
      if (!valid || !preview?.ok) return;
      onApply({ ...draft, reason: draft.reason.trim() }, preview.discount);
    }
  }

  const kinds: { value: DiscountKindValue; label: string; icon: React.ReactNode }[] = [
    { value: "PERCENT", label: t("dialog.percent"), icon: <Percent className="size-4 shrink-0" aria-hidden /> },
    { value: "FIXED", label: t("dialog.amount"), icon: <Wallet className="size-4 shrink-0" aria-hidden /> },
  ];
  const splitKinds: { value: DiscountSplitKindValue; label: string; icon: React.ReactNode }[] = [
    { value: "PERCENT", label: t("dialog.splitPercent"), icon: <Percent className="size-4 shrink-0" aria-hidden /> },
    { value: "AMOUNT", label: t("dialog.splitAmount"), icon: <Wallet className="size-4 shrink-0" aria-hidden /> },
  ];
  const bearers: { value: DiscountBearerValue; label: string; icon: React.ReactNode }[] = [
    { value: "BRANCH", label: t("dialog.bearerBranch"), icon: <Building2 className="size-4 shrink-0" aria-hidden /> },
    { value: "TEACHER", label: t("dialog.bearerTeacher"), icon: <GraduationCap className="size-4 shrink-0" aria-hidden /> },
    { value: "SPLIT", label: t("dialog.bearerSplit"), icon: <Scale className="size-4 shrink-0" aria-hidden /> },
  ];

  return (
    <form
      onSubmit={submit}
      action={onApply ? undefined : formAction}
      className="flex min-h-0 flex-1 flex-col"
      // Stops an Enter here from reaching a surrounding desk's confirm handler.
      onKeyDown={(event) => event.stopPropagation()}
    >
      {hiddenFields}
      <input type="hidden" name="discountKind" value={draft.kind} />
      <input type="hidden" name="discountBearer" value={draft.bearer} />
      {draft.bearer === "SPLIT" ? <input type="hidden" name="discountSplitKind" value={draft.splitKind} /> : null}
      <DialogHeader className="shrink-0">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 overflow-y-auto">
        <Segmented
          label={t("dialog.kind")}
          options={kinds}
          value={draft.kind}
          onChange={(value) =>
            // The split follows the discount's kind (a percent is split by
            // percent); the part typed for the other unit no longer applies.
            setDraft((current) =>
              current.kind === value
                ? current
                : { ...current, kind: value, splitKind: defaultSplitKind(value), branchPart: "" },
            )
          }
        />

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-value`}>
            {draft.kind === "PERCENT" ? t("dialog.valuePercent") : t("dialog.valueAmount")}
          </Label>
          <Input
            id={`${id}-value`}
            name="discountValue"
            inputMode={draft.kind === "PERCENT" ? "numeric" : "decimal"}
            autoComplete="off"
            autoFocus
            value={draft.value}
            onChange={(event) => set("value", event.target.value)}
            aria-invalid={fieldError("discountValue") ? true : undefined}
            aria-describedby={fieldError("discountValue") ? `${id}-value-error` : undefined}
          />
          {fieldError("discountValue") ? (
            <div id={`${id}-value-error`}>
              <FormMessage>{fieldError("discountValue")}</FormMessage>
            </div>
          ) : null}
        </div>

        <Segmented
          label={t("dialog.bearer")}
          options={bearers}
          value={draft.bearer}
          onChange={(value) => set("bearer", value)}
          hint={t(`dialog.bearerHint.${draft.bearer}`)}
        />

        {draft.bearer === "SPLIT" ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border-subtle p-3">
            <Segmented
              label={t("dialog.splitAs")}
              options={splitKinds}
              value={draft.splitKind}
              onChange={(value) =>
                setDraft((current) =>
                  current.splitKind === value ? current : { ...current, splitKind: value, branchPart: "" },
                )
              }
            />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-branch-part`}>
                {draft.splitKind === "PERCENT" ? t("dialog.branchPercent") : t("dialog.branchPart")}
              </Label>
              <Input
                id={`${id}-branch-part`}
                name="discountBranchPart"
                inputMode={draft.splitKind === "PERCENT" ? "numeric" : "decimal"}
                autoComplete="off"
                value={draft.branchPart}
                onChange={(event) => set("branchPart", event.target.value)}
                aria-invalid={fieldError("discountBranchPart") ? true : undefined}
                aria-describedby={`${id}-branch-part-hint`}
              />
              <p id={`${id}-branch-part-hint`} className="text-xs text-text-muted">
                {draft.splitKind === "PERCENT" ? t("dialog.branchPercentHint") : t("dialog.branchPartHint")}
              </p>
              {fieldError("discountBranchPart") ? (
                <FormMessage>{fieldError("discountBranchPart")}</FormMessage>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-reason`}>{t("dialog.reason")}</Label>
          <Input
            id={`${id}-reason`}
            name="discountReason"
            required
            maxLength={DISCOUNT_REASON_MAX}
            autoComplete="off"
            placeholder={t("dialog.reasonPlaceholder")}
            value={draft.reason}
            onChange={(event) => {
              set("reason", event.target.value);
              if (event.target.value.trim()) setReasonMissing(false);
            }}
            aria-invalid={reasonError ? true : undefined}
          />
          {reasonError ? <FormMessage>{reasonError}</FormMessage> : null}
        </div>

        {/* The preview — the server's figures for this session's price and cut. */}
        <section aria-live="polite" className="rounded-lg border border-border bg-surface-subtle p-3">
          <h3 className="text-xs font-medium text-text-secondary">{t("dialog.preview")}</h3>
          {preview?.ok ? (
            <dl className="mt-2 flex flex-col gap-1.5 text-sm">
              <PreviewRow label={t("dialog.price")} value={money(preview.price)} />
              <PreviewRow label={t("dialog.discount")} value={money(-preview.discount)} tone="success" />
              <PreviewRow label={t("dialog.collected")} value={money(preview.collected)} strong />
              <div className="my-1 border-t border-border-subtle" />
              <PreviewRow
                label={t("dialog.branchBears")}
                value={t("dialog.partWithPercent", {
                  amount: money(preview.centerPart),
                  percent: percent(preview.centerPartPercent),
                })}
              />
              <PreviewRow
                label={t("dialog.teacherBears")}
                value={t("dialog.partWithPercent", {
                  amount: money(preview.teacherPart),
                  percent: percent(preview.teacherPartPercent),
                })}
              />
              {preview.centerShare !== null && preview.teacherShare !== null ? (
                <>
                  <PreviewRow label={t("dialog.branchShare")} value={money(preview.centerShare)} />
                  <PreviewRow label={t("dialog.teacherShare")} value={money(preview.teacherShare)} />
                </>
              ) : null}
            </dl>
          ) : (
            <p className="mt-2 text-sm text-text-muted">{t("dialog.previewIdle")}</p>
          )}
          {previewError ? (
            <FormMessage className="mt-2">
              {previewError === "failed" ? t("dialog.previewFailed") : tErrors(previewError)}
            </FormMessage>
          ) : null}
        </section>
      </DialogBody>
      {footer ?? (
        <DialogFooter className="shrink-0 flex-col-reverse">
          <Button type="button" variant="outline" className="h-11 px-4" onClick={onCancel}>
            {t("dialog.cancel")}
          </Button>
          <Button type="submit" className="h-11 px-4" disabled={!valid}>
            {t("dialog.apply")}
          </Button>
        </DialogFooter>
      )}
    </form>
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
}: {
  label: string;
  options: { value: T; label: string; icon: React.ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text-primary">{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                // 44px below md, 40px in a dense dialog from md (docs/04 §15).
                "flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-ui focus-ring md:min-h-10",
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

function PreviewRow({
  label,
  value,
  tone,
  strong = false,
}: {
  label: string;
  value: string;
  tone?: "success";
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 text-text-secondary">{label}</dt>
      <dd
        className={cn(
          "min-w-0 text-end tabular-nums",
          strong ? "font-semibold text-text-primary" : "font-medium text-text-primary",
          tone === "success" && "text-success-fg",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
