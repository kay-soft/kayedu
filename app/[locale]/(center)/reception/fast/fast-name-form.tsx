"use client";

import { startTransition, useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardList, History, UserPlus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { addFastNamesAction } from "@/app/[locale]/(center)/reception/fast/actions";
import { useFastNameError } from "@/components/center/fast-names";
import { PaymentMethodSelector, type PaymentMethodOption } from "@/components/center/payment-method-selector";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Field } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { newMutationId } from "@/components/shared/mutation-id-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FAST_NAME_MAX, FAST_NAMES_PER_FORM, fastNameKey, fastNameProblem, fastNamesFrom, tidyFastName } from "@/lib/fast-name";
import { formatNumber } from "@/lib/format";
import { useRouter } from "@/lib/i18n/navigation";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { IDLE_FAST_NAME_STATE, type FastNameActionState } from "@/lib/validation/fast-attendance";
import { MUTATION_ID_FIELD } from "@/lib/validation/mutation-id";

/** Names on their way to the session, or refused and waiting for a word from the desk. */
type Batch = {
  /** The number of this send: sent again, it adds its names once (D-OF-FIX1). */
  formId: string;
  names: string[];
  /** As chosen when they were typed: the next person may pay another way. "" = Not paid. */
  methodId: string;
  /** Null while it is on its way. */
  refused: { error: string; sameNames: string[] } | null;
};

/** Refusals about the method or the discount: a retry takes what is chosen now. */
const CHOOSE_AGAIN = new Set(["invalidMethod", "supportReadOnlyMoney"]);

/**
 * **Adding fast names (ADD8, D-ADD8-2, -3, -7).** One field: a name, Enter, and
 * the field is empty again while the name is on its way, so a queue never waits
 * for the server. How they pay stays chosen. **Add many** takes a pasted list and
 * shows it before anything is saved; **From last time** offers the names of the
 * session before, each with its own tick and none ticked.
 *
 * All three send the same form to the same action. What was refused is never
 * lost: it stays under the field, with why and what can be done, and a name that
 * is already in the session is asked about there. The price, the discount and the
 * shares are the server's: nothing here counts money.
 */
export function FastNameForm({
  sessionId,
  methods,
  moneyBlocked,
  priceLabel,
  discountNote,
  discountStamp,
  here,
  last,
}: {
  sessionId: string;
  /** The branch's active methods; none in support mode. */
  methods: PaymentMethodOption[];
  /** KayEdu is in support mode: names only, no money. */
  moneyBlocked: boolean;
  /** The session's price, as text; null for a free session. */
  priceLabel: string | null;
  /** The session's discount, drawn by the page. */
  discountNote?: React.ReactNode;
  /** The discount as this page read it: the server refuses if it has changed since (Y11). */
  discountStamp: string;
  /** The names in the session now. */
  here: readonly string[];
  last: { when: string; names: readonly string[] } | null;
}) {
  const t = useTranslations("FastAttendance.form");
  const tReception = useTranslations("Reception");
  const tToast = useTranslations("Toasts");
  const errorText = useFastNameError();
  const locale = useLocale();
  const router = useRouter();
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [many, setMany] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  const settle = (formId: string, answer: FastNameActionState) =>
    setBatches((all) =>
      answer.status
        ? all.filter((batch) => batch.formId !== formId)
        : all.map((batch) =>
            batch.formId === formId
              ? { ...batch, refused: { error: answer.error ?? "notFound", sameNames: answer.sameNames ?? [] } }
              : batch,
          ),
    );
  const [state, formAction] = useGuardedActionState(async (previous: FastNameActionState, formData: FormData) => {
    const formId = String(formData.get(MUTATION_ID_FIELD));
    try {
      const answer = await addFastNamesAction(previous, formData);
      settle(formId, answer);
      return answer;
    } catch (cause) {
      // It may or may not have arrived. Sent again with the same number, it is added once.
      settle(formId, { error: "notSent" });
      throw cause;
    }
  }, IDLE_FAST_NAME_STATE);
  useActionFeedback(state, {
    success: () => tToast("added"),
    // The same name again is a question, asked where the names wait.
    error: (key, answer) => (answer.sameNames && answer.sameNames.length > 0 ? null : errorText(key)),
  });
  // Someone changed the session's discount: show the new one before they press again.
  useEffect(() => {
    if (state.error === "sessionDiscountChanged") router.refresh();
  }, [state, router]);

  function send(batch: Batch, sameNameOk = false) {
    const formData = new FormData();
    formData.set("locale", locale);
    formData.set("sessionId", sessionId);
    formData.set(MUTATION_ID_FIELD, batch.formId);
    for (const entry of batch.names) formData.append("name", entry);
    if (batch.methodId) formData.set("paymentMethodId", batch.methodId);
    formData.set("discountStamp", discountStamp);
    if (sameNameOk) formData.set("sameNameOk", "true");
    setBatches((all) => [...all.filter((row) => row.formId !== batch.formId), { ...batch, refused: null }]);
    startTransition(() => formAction(formData));
  }
  const add = (names: string[], sameNameOk = false) =>
    send({ formId: newMutationId(), names, methodId, refused: null }, sameNameOk);
  const drop = (formId: string) => setBatches((all) => all.filter((batch) => batch.formId !== formId));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tidy = tidyFastName(name);
    const wrong = fastNameProblem(tidy);
    setProblem(wrong);
    if (!wrong) {
      add([tidy]);
      setName("");
    }
    field.current?.focus();
  }

  const sending = batches.filter((batch) => batch.refused === null).reduce((count, batch) => count + batch.names.length, 0);
  const refused = batches.filter((batch) => batch.refused !== null);
  const methodName = methods.find((method) => method.id === methodId)?.name ?? t("notPaid");

  return (
    <div className={cn("grid gap-6", last && "xl:grid-cols-2 xl:items-start")}>
      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("title")}</CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field id="fast-name" label={t("name")} error={problem ? errorText(problem) : undefined} className="flex-1">
                <Input
                  ref={field}
                  id="fast-name"
                  dir="auto"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setProblem(null);
                  }}
                  placeholder={t("placeholder")}
                  maxLength={FAST_NAME_MAX}
                  autoComplete="off"
                  autoFocus
                  enterKeyHint="done"
                  className="h-12 text-base"
                />
              </Field>
              <Button type="submit" className={cn("h-12 px-5", problem && "sm:mb-6")}>
                <UserPlus className="size-4" aria-hidden />
                {t("add")}
              </Button>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-text-secondary">
                {tReception("methodLabel")}
                {priceLabel ? <span className="font-semibold tabular-nums text-text-primary">{t("each", { price: priceLabel })}</span> : null}
                {discountNote}
              </span>
              <PaymentMethodSelector methods={methods} noneLabel={t("notPaid")} onSelect={setMethodId} />
              <p className="text-xs text-text-muted">{moneyBlocked ? t("supportNoMoney") : t("methodStays")}</p>
            </div>
          </form>

          {/* Never an empty box: it speaks only when names are on their way. */}
          <p role="status" className="flex items-center gap-2 text-sm text-text-secondary empty:hidden">
            {sending > 0 ? (
              <>
                <Spinner />
                {t("sending", { count: sending })}
              </>
            ) : null}
          </p>

          {refused.map((batch) => (
            <RefusedNames
              key={batch.formId}
              batch={batch}
              onSendAgain={(sameNameOk) =>
                send(CHOOSE_AGAIN.has(batch.refused!.error) ? { ...batch, methodId } : batch, sameNameOk)
              }
              onWithout={(names) => {
                drop(batch.formId);
                if (names.length > 0) send({ formId: newMutationId(), names, methodId: batch.methodId, refused: null });
              }}
              onDrop={() => drop(batch.formId)}
            />
          ))}

          <Button type="button" variant="outline" className="h-11 self-start px-4 max-sm:w-full" onClick={() => setMany(true)}>
            <ClipboardList className="size-4" aria-hidden />
            {t("many.open")}
          </Button>
        </CardContent>
      </Card>

      {last ? <LastTime key={last.names.join("\n")} last={last} methodName={methodName} onAdd={(names) => add(names)} /> : null}

      {many ? (
        <ManyDialog
          here={here}
          methodName={methodName}
          onClose={() => setMany(false)}
          onAdd={(names, sameNameOk) => {
            setMany(false);
            add(names, sameNameOk);
          }}
        />
      ) : null}
    </div>
  );
}

/** Names the server did not add: why, and what to do about it. Nothing leaves this list by itself. */
function RefusedNames({
  batch,
  onSendAgain,
  onWithout,
  onDrop,
}: {
  batch: Batch;
  onSendAgain: (sameNameOk: boolean) => void;
  /** The rest of the list, without the names it asked about. */
  onWithout: (names: string[]) => void;
  onDrop: () => void;
}) {
  const t = useTranslations("FastAttendance.form");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const errorText = useFastNameError();
  const { error, sameNames } = batch.refused!;
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const asked = error === "sameName";
  // One of each repeated name stays only where the list itself said it twice.
  const without = () => {
    const extra = new Map<string, number>();
    for (const name of sameNames) extra.set(fastNameKey(name), (extra.get(fastNameKey(name)) ?? 0) + 1);
    return [...batch.names]
      .reverse()
      .filter((name) => {
        const left = extra.get(fastNameKey(name)) ?? 0;
        if (left > 0) extra.set(fastNameKey(name), left - 1);
        return left === 0;
      })
      .reverse();
  };
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning-bg px-3 py-3 text-sm">
      <p className="min-w-0 break-words text-text-primary">
        {asked ? (
          t("sameName", { count: sameNames.length, names: list.format(sameNames) })
        ) : (
          <>
            <span className="font-medium">
              {t("notAdded", { count: batch.names.length, names: list.format(batch.names.slice(0, 5)), more: batch.names.length > 5 ? "yes" : "no" })}
            </span>{" "}
            {errorText(error)}
          </>
        )}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button type="button" className="h-11 px-4 md:h-10" onClick={() => onSendAgain(asked)}>
          {asked ? t("sameNameYes") : t("tryAgain")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 px-4 md:h-10"
          onClick={() => (asked ? onWithout(without()) : onDrop())}
        >
          {asked ? t("sameNameNo") : tCommon("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** The names of the session before this one, each with its own tick. Adding one writes a new name, joined to nothing. */
function LastTime({
  last,
  methodName,
  onAdd,
}: {
  last: { when: string; names: readonly string[] };
  methodName: string;
  onAdd: (names: string[]) => void;
}) {
  const t = useTranslations("FastAttendance.last");
  const tForm = useTranslations("FastAttendance.form");
  const locale = useLocale();
  // By place in the list: two people of one name have a tick each.
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const chosen = last.names.filter((_, index) => ticked.has(index));
  const all = chosen.length === last.names.length;
  const overLimit = chosen.length > FAST_NAMES_PER_FORM;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-2">
          <History className="size-4 shrink-0 text-text-muted" aria-hidden />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description", { when: last.when })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm font-medium text-text-primary hover:bg-surface-hover">
          <Checkbox
            checked={all}
            indeterminate={!all && chosen.length > 0}
            onCheckedChange={(next) => setTicked(next === true ? new Set(last.names.keys()) : new Set())}
          />
          {t("all", { count: last.names.length })}
        </label>
        <ul className="grid max-h-80 gap-1 overflow-y-auto border-t border-border-subtle pt-2 sm:grid-cols-2">
          {last.names.map((name, index) => (
            <li key={index} className="min-w-0">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-text-primary hover:bg-surface-hover">
                <Checkbox
                  checked={ticked.has(index)}
                  onCheckedChange={(next) =>
                    setTicked((before) => {
                      const after = new Set(before);
                      if (next === true) after.add(index);
                      else after.delete(index);
                      return after;
                    })
                  }
                />
                <span dir="auto" className="min-w-0 break-words text-start">
                  {name}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {overLimit ? <FormMessage tone="warning">{tForm("many.tooMany", { max: formatNumber(FAST_NAMES_PER_FORM, locale) })}</FormMessage> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            className="h-11 px-4 max-sm:w-full"
            disabled={chosen.length === 0 || overLimit}
            onClick={() => {
              setTicked(new Set());
              onAdd(chosen);
            }}
          >
            <UserPlus className="size-4" aria-hidden />
            {tForm("many.add", { count: chosen.length })}
          </Button>
          <span className="text-xs text-text-secondary">{tForm("many.paidWith", { method: methodName })}</span>
        </div>
      </CardContent>
    </Card>
  );
}

/** Add many: paste a list, one name on each line, look at it, then save it. All of it is added, or none. */
function ManyDialog({
  here,
  methodName,
  onClose,
  onAdd,
}: {
  here: readonly string[];
  methodName: string;
  onClose: () => void;
  onAdd: (names: string[], sameNameOk: boolean) => void;
}) {
  const t = useTranslations("FastAttendance.form.many");
  const tForm = useTranslations("FastAttendance.form");
  const tCommon = useTranslations("Settings.common");
  const errorText = useFastNameError();
  const locale = useLocale();
  const [text, setText] = useState("");
  /** Null while the list is being typed; then the names, one row each. */
  const [names, setNames] = useState<string[] | null>(null);
  const [withRepeated, setWithRepeated] = useState(false);

  const seen = new Set(here.map(fastNameKey));
  const rows = (names ?? []).map((name) => {
    const key = fastNameKey(name);
    const repeated = seen.has(key);
    seen.add(key);
    return { name, repeated, problem: fastNameProblem(name) };
  });
  const repeated = rows.filter((row) => row.repeated).length;
  const adding = rows.filter((row) => !row.repeated || withRepeated);
  const wrong = rows.filter((row) => row.problem !== null).length;
  const tooMany = adding.length > FAST_NAMES_PER_FORM;
  const typed = names === null ? fastNamesFrom(text).length : 0;

  return (
    <DialogShell
      open
      onOpenChange={onClose}
      title={t("title")}
      description={names === null ? t("description", { max: formatNumber(FAST_NAMES_PER_FORM, locale) }) : t("lookDescription")}
      keepOnBackdrop
      formProps={{
        onSubmit: (event) => {
          event.preventDefault();
          if (names === null) setNames(fastNamesFrom(text));
          else onAdd(adding.map((row) => row.name), withRepeated);
        },
        noValidate: true,
      }}
      cancelLabel={tCommon("cancel")}
      submitLabel={names === null ? t("look") : t("add", { count: adding.length })}
      submitDisabled={names === null ? typed === 0 : adding.length === 0 || wrong > 0 || tooMany}
      footerExtra={
        names === null ? undefined : (
          <Button type="button" variant="ghost" className="h-11 px-4 max-sm:w-full" onClick={() => setNames(null)}>
            {t("back")}
          </Button>
        )
      }
    >
      {names === null ? (
        <Field id="fast-names-list" label={t("list")} hint={t("listHint")}>
          <Textarea
            id="fast-names-list"
            dir="auto"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={10}
            className="min-h-56"
            autoFocus
          />
        </Field>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-secondary">
            <span className="font-medium text-text-primary">{t("count", { count: adding.length })}</span>
            <span>{t("paidWith", { method: methodName })}</span>
          </p>
          {tooMany ? <FormMessage>{t("tooMany", { max: formatNumber(FAST_NAMES_PER_FORM, locale) })}</FormMessage> : null}
          {wrong > 0 ? <FormMessage>{t("wrong", { count: wrong })}</FormMessage> : null}
          {repeated > 0 ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-warning/30 bg-warning-bg px-3 py-2 text-sm text-text-primary">
              <Checkbox checked={withRepeated} onCheckedChange={(next) => setWithRepeated(next === true)} />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{t("repeated", { count: repeated })}</span>
                <span className="text-xs text-text-secondary">{t("repeatedHint")}</span>
              </span>
            </label>
          ) : null}
          <ol className="flex flex-col divide-y divide-border-subtle rounded-lg border border-border">
            {rows.map((row, index) => (
              <li
                key={index}
                className={cn("flex items-center gap-3 px-3 py-1 text-sm", row.repeated && !withRepeated && "text-text-muted line-through")}
              >
                <span className="w-7 shrink-0 text-end text-xs tabular-nums text-text-muted">{formatNumber(index + 1, locale)}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className="min-w-0 break-words text-start">
                    {row.name}
                  </span>
                  {row.problem ? <span className="text-xs text-danger-fg">{errorText(row.problem)}</span> : null}
                </span>
                {row.repeated ? <Badge variant="warning">{t("repeatedBadge")}</Badge> : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 md:size-9"
                  aria-label={tForm("many.takeOut", { name: row.name })}
                  onClick={() => setNames(names.filter((_, place) => place !== index))}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </DialogShell>
  );
}
