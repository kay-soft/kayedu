"use client";

import { startTransition, useEffect } from "react";
import { MessageSquarePlus, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { sendCatalogRequestAction } from "@/app/[locale]/(center)/settings/actions";
import type { CatalogEntryKind } from "@/components/settings/catalog-section";
import { CatalogRequestStatusBadge, CatalogRequestThread } from "@/components/shared/catalog-request-thread";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field, FieldGrid } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CATALOG_NAME_MAX, catalogLabel } from "@/lib/catalog";
import { CATALOG_REQUEST_TEXT_MAX } from "@/lib/catalog-requests";
import type { CatalogRequestView } from "@/lib/db/catalog-requests";
import { formatNumber } from "@/lib/format";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { IDLE_ACTION_STATE } from "@/lib/validation/form";

const KINDS: CatalogEntryKind[] = ["EDUCATION_SYSTEM", "GRADE", "SUBJECT"];

/**
 * BUG4 (note 18, D-BUG4-3) — this branch's requests to KayEdu for an entry the
 * catalog lacks: ask, see where each one stands, and answer when KayEdu asked
 * for changes. The whole exchange stays on the request.
 */
export function CatalogRequestsCard({
  open,
  closed,
  limit,
  timeZone,
}: {
  open: CatalogRequestView[];
  closed: CatalogRequestView[];
  /** How many may be open at once at this branch (`openCatalogRequests`). */
  limit: number;
  timeZone: string;
}) {
  const t = useTranslations("CatalogRequests");
  const locale = useLocale();
  const full = open.length >= limit;
  return (
    <Card id="requests" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
        <CardAction>{full ? null : <AskButton />}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {full ? <FormMessage tone="info">{t("full", { limit })}</FormMessage> : null}
        {open.length === 0 && closed.length === 0 ? (
          <EmptyState compact icon={<MessageSquarePlus />} title={t("empty")} description={t("emptyHint")} />
        ) : null}
        {open.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {open.map((request) => (
              <RequestRow key={request.id} request={request} timeZone={timeZone} />
            ))}
          </ul>
        ) : null}
        {closed.length > 0 ? (
          <details className="rounded-xl border border-border" open={open.length === 0}>
            <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded-xl px-3 text-sm font-medium text-text-secondary">
              {t("answered", { number: formatNumber(closed.length, locale) })}
            </summary>
            <ul className="flex flex-col gap-3 border-t border-border p-3">
              {closed.map((request) => (
                <RequestRow key={request.id} request={request} timeZone={timeZone} />
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}

function RequestRow({ request, timeZone }: { request: CatalogRequestView; timeZone: string }) {
  const t = useTranslations("CatalogRequests");
  const locale = useLocale();
  // KayEdu's last word, when the ball is with the branch or the request is closed.
  const last = request.status === "WAITING" ? null : request.entries.findLast((entry) => entry.step === request.status);
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-sm font-semibold text-text-primary">{catalogLabel(locale, request)}</span>
        <span className="text-xs text-text-muted">{t(`kinds.${request.kind}`)}</span>
        <CatalogRequestStatusBadge status={request.status} />
      </div>
      <p className="text-sm text-text-secondary">{t(`next.${request.status}`)}</p>
      {last?.message ? (
        <p className="break-words whitespace-pre-line rounded-lg bg-surface-subtle px-3 py-2 text-sm text-text-primary">{last.message}</p>
      ) : null}
      {request.status === "CHANGES_ASKED" ? <AskButton request={request} /> : null}
      <details className="text-sm">
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded-lg font-medium text-text-secondary md:min-h-9">
          {t("exchange", { number: formatNumber(request.entries.length, locale) })}
        </summary>
        <div className="pt-2">
          <CatalogRequestThread request={request} timeZone={timeZone} />
        </div>
      </details>
    </li>
  );
}

/** Opens the form: empty, or on a request KayEdu asked to change. `label` is another way to say it, under a list. */
export function AskButton({ request, kind, label }: { request?: CatalogRequestView; kind?: CatalogEntryKind; label?: string }) {
  const t = useTranslations("CatalogRequests");
  return (
    <DialogLauncher
      draft={`catalog-request-${request?.id ?? kind ?? "new"}`}
      button={(openDialog) => (
        <Button
          type="button"
          variant={label ? "link" : request ? "default" : "outline"}
          className={label ? "h-11 self-start px-0 md:h-9" : "h-11 w-full sm:w-auto sm:self-start md:h-10"}
          onClick={openDialog}
        >
          {label ? null : request ? <Pencil className="size-4" aria-hidden /> : <MessageSquarePlus className="size-4" aria-hidden />}
          {label ?? t(request ? "editAndSend" : "ask")}
        </Button>
      )}
      render={(dialog) => <RequestDialog {...dialog} request={request} kind={kind} />}
    />
  );
}

function RequestDialog({
  open,
  onOpenChange,
  request,
  kind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request?: CatalogRequestView;
  kind?: CatalogEntryKind;
}) {
  const t = useTranslations("CatalogRequests");
  const locale = useLocale();
  const [state, formAction, pending] = useGuardedActionState(sendCatalogRequestAction, IDLE_ACTION_STATE);
  useActionFeedback(state, { success: t("sent") });
  useEffect(() => {
    if (state.status) onOpenChange(false);
  }, [state, onOpenChange]);
  const err = (name: string) => (state.fieldErrors?.[name] ? t(`errors.${state.fieldErrors[name]}`) : undefined);
  const asked = request?.entries.findLast((entry) => entry.step === "CHANGES_ASKED")?.message;

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      title={t(request ? "form.editTitle" : "form.title")}
      description={t("form.description")}
      formProps={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(() => formAction(formData));
        },
      }}
      cancelLabel={t("cancel")}
      submitLabel={t(request ? "form.sendAgain" : "form.send")}
      submitPending={pending}
    >
      <input type="hidden" name="locale" value={locale} />
      {request ? <input type="hidden" name="requestId" value={request.id} /> : null}
      <div className="flex flex-col gap-4">
        {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`, state.errorValues)}</AnswerMessage> : null}
        {asked ? <FormMessage tone="info">{t("form.asked", { message: asked })}</FormMessage> : null}
        <Field id="catalog-request-kind" label={t("form.kind")}>
          <Select
            id="catalog-request-kind"
            name="kind"
            defaultValue={request?.kind ?? kind ?? "SUBJECT"}
            options={KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
          />
        </Field>
        <FieldGrid>
          <Field id="catalog-request-name-en" label={t("form.nameEn")} error={err("nameEn")}>
            <Input
              id="catalog-request-name-en"
              name="nameEn"
              dir="ltr"
              lang="en"
              required
              maxLength={CATALOG_NAME_MAX}
              defaultValue={request?.nameEn ?? ""}
              autoComplete="off"
            />
          </Field>
          <Field id="catalog-request-name-ar" label={t("form.nameAr")} error={err("nameAr")}>
            <Input
              id="catalog-request-name-ar"
              name="nameAr"
              dir="rtl"
              lang="ar"
              required
              maxLength={CATALOG_NAME_MAX}
              defaultValue={request?.nameAr ?? ""}
              autoComplete="off"
            />
          </Field>
        </FieldGrid>
        <Field id="catalog-request-reason" label={t("form.reason")} hint={t("form.reasonHint")} error={err("reason")}>
          <Textarea
            id="catalog-request-reason"
            name="reason"
            required
            rows={3}
            maxLength={CATALOG_REQUEST_TEXT_MAX}
            defaultValue={request?.reason ?? ""}
          />
        </Field>
      </div>
    </DialogShell>
  );
}
