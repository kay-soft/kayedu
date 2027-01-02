"use client";

import { useState, useTransition, type FormEvent } from "react";
import { CircleStop } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { endTermClassesAction, type EndTermClassesState } from "@/app/[locale]/(center)/settings/terms/actions";
import { SETTINGS_ACTION_BUTTON } from "@/components/settings/settings-list";
import { AnswerMessage } from "@/components/shared/answer-message";
import { DialogShell } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/i18n/navigation";
import { ROUTES } from "@/lib/routes";

/**
 * "End this term's classes now" (AA5, T13) — a confirmation that says how many
 * classes stop, then, in the same dialog, what happened: sessions removed and
 * cancelled, and a link to each session left standing because it holds a
 * payment. Off while no active class belongs to the term.
 */
export function EndTermClassesButton({
  termId,
  termName,
  classes,
}: {
  termId: string;
  termName: string;
  /** Active classes linked to the term. */
  classes: number;
}) {
  const t = useTranslations("Settings.terms.endClasses");
  const tCommon = useTranslations("Settings.common");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<EndTermClassesState | { ok: false; error: "failed" } | null>(null);
  const [pending, startTransition] = useTransition();
  const ended = result?.ok ? result : null;

  function change(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (next) setResult(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      try {
        setResult(await endTermClassesAction({ locale, termId }));
      } catch {
        setResult({ ok: false, error: "failed" });
      }
    });
  }

  return (
    <DialogShell
      open={open}
      onOpenChange={change}
      size="narrow"
      trigger={
        <Button type="button" variant="outline" className={SETTINGS_ACTION_BUTTON} disabled={classes === 0 && !open}>
          <CircleStop className="size-4" aria-hidden />
          {t("trigger")}
        </Button>
      }
      title={ended ? t("doneTitle") : t("title", { term: termName })}
      description={ended ? t("doneBody", { count: ended.classes }) : t("body", { count: classes })}
      cancelLabel={ended ? t("close") : tCommon("cancel")}
      submitLabel={ended ? undefined : t("confirm", { count: classes })}
      submitVariant="destructive"
      submitPending={pending}
      formProps={{ onSubmit: submit }}
    >
      {result && !result.ok ? <AnswerMessage answer={result}>{t(`errors.${result.error}`)}</AnswerMessage> : null}
      {ended ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-text-secondary">
            {t("sessions", { deleted: ended.sessionsDeleted, cancelled: ended.sessionsCancelled })}
          </p>
          {ended.withPayments.length > 0 ? (
            <div
              className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-bg p-3 text-warning-fg"
              role="status"
            >
              <p className="font-medium">{t("withPayments", { count: ended.withPayments.length })}</p>
              <ul className="flex flex-col gap-1">
                {ended.withPayments.map((session) => (
                  <li key={session.sessionId}>
                    <Link
                      href={ROUTES.centerSession(session.sessionId)}
                      className="inline-flex min-h-11 items-center rounded-sm font-medium text-text-primary underline underline-offset-2 focus-ring hover:text-brand md:min-h-0"
                    >
                      {session.label} · {session.when}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </DialogShell>
  );
}
