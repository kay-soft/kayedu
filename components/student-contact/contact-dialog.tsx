"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, MessageCircle, Phone, PhoneOff, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { ContactActions, ContactAnswer, ContactRequest } from "@/components/student-contact/contact-window";
import { PrivateContactNote } from "@/components/center/private-student";
import { DialogShell } from "@/components/shared/dialog-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/field";
import { AnswerMessage } from "@/components/shared/answer-message";
import { FormMessage } from "@/components/shared/form-message";
import { AnchorButton, LinkButton } from "@/components/shared/link-button";
import { Ltr } from "@/components/shared/ltr";
import { Skeleton } from "@/components/shared/skeleton";
import { SubmitButton } from "@/components/shared/submit-button";
import { Button } from "@/components/ui/button";
import { Radio } from "@/components/ui/radio";
import { SEGMENTED_GROUP, segmentClass } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { CONTACT_LOCALES, type ContactLocale } from "@/lib/contact-messages";
import type { ContactCard } from "@/lib/db/student-contact";
import { phoneTelHref } from "@/lib/phone";
import { ROUTES, whatsAppMessageUrl } from "@/lib/routes";
import { useActionFeedback, useGuardedActionState } from "@/lib/ui/action-feedback";
import { cn } from "@/lib/utils";
import { CONTACT_NOTE_MAX, IDLE_MARK_CONTACTED, type MarkContactedState } from "@/lib/validation/student-contact";

/** What came of it. "Stopped" is the quiet one: it removes nobody. */
const RESULTS = ["WILL_COME", "NO_ANSWER", "STOPPED", "OTHER"] as const;

/** The language chosen last, until the page is left: a family's language rarely changes between two students. */
let lastLanguage: ContactLocale | null = null;

export function ContactDialog({
  request,
  actions,
  open,
  onOpenChange,
}: {
  request: ContactRequest;
  actions: ContactActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("ContactWindow");
  const [stopped, setStopped] = useState<NonNullable<MarkContactedState["stopped"]> | null>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const marking = request.only === "contacted";

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size="narrow"
      // A press beside it would lose a message somebody is writing.
      keepOnBackdrop
      title={stopped ? t("stopped.title") : t(marking ? "mark.title" : "title", { name: request.name })}
      description={stopped ? undefined : t(marking ? "mark.description" : "description")}
      cancelLabel={t("close")}
    >
      {stopped ? (
        <Stopped name={request.name} classes={stopped.classes} onFollow={close} />
      ) : (
        <div className="flex flex-col gap-5">
          {marking ? null : <Message request={request} actions={actions} onFollow={close} />}
          {actions.mark ? (
            <MarkForm
              studentProfileId={request.studentProfileId}
              mark={actions.mark}
              folded={!marking}
              onSaved={(answer) => (answer.stopped ? setStopped(answer.stopped) : close())}
            />
          ) : null}
        </div>
      )}
    </DialogShell>
  );
}

// ── To whom, and what to say ────────────────────────────────────────────────

function Message({ request, actions, onFollow }: { request: ContactRequest; actions: ContactActions; onFollow: () => void }) {
  const t = useTranslations("ContactWindow");
  const { studentProfileId, place } = request;
  const { load } = actions;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<(ContactAnswer & { lost?: boolean }) | null>(null);

  useEffect(() => {
    let current = true;
    load({ studentProfileId, place }).then(
      (next) => current && setAnswer(next),
      () => current && setAnswer({ lost: true }),
    );
    return () => {
      current = false;
    };
  }, [attempt, load, place, studentProfileId]);

  if (!answer) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <span role="status" className="sr-only">
          {t("loading")}
        </span>
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }
  if (!answer.card) {
    return (
      <div className="flex flex-col gap-3">
        <FormMessage>{answer.error ? t(`errors.${answer.error}`) : t("errors.lost")}</FormMessage>
        {answer.lost ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full gap-2 sm:w-fit"
            onClick={() => {
              setAnswer(null);
              setAttempt((count) => count + 1);
            }}
          >
            <RotateCcw className="size-4" aria-hidden />
            {t("retry")}
          </Button>
        ) : null}
      </div>
    );
  }
  if (answer.card.privateOf) {
    return (
      <p className="text-sm text-text-secondary">
        <PrivateContactNote teachers={answer.card.privateOf} />
      </p>
    );
  }
  return <Card card={answer.card} addPhoneHref={actions.contactsPath ?? (actions.studentsPath ? `${actions.studentsPath}/${studentProfileId}` : null)} onFollow={onFollow} />;
}

const CHOICE =
  "flex min-h-11 min-w-0 cursor-pointer items-center gap-x-2 gap-y-0.5 rounded-lg border px-3 py-2 text-sm font-medium transition-ui has-focus-visible:border-brand has-focus-visible:ring-3 has-focus-visible:ring-brand/25";
const choiceClass = (chosen: boolean) =>
  cn(CHOICE, chosen ? "border-brand bg-brand/10 text-text-primary" : "border-border bg-surface text-text-secondary hover:bg-surface-hover active:bg-surface-active");

function Card({ card, addPhoneHref, onFollow }: { card: ContactCard; addPhoneHref: string | null; onFollow: () => void }) {
  const t = useTranslations("ContactWindow");
  const locale = useLocale();
  const [person, setPerson] = useState(card.numbers[0]?.person ?? null);
  const [messageId, setMessageId] = useState(card.messages[0]!.id);
  const [language, setLanguage] = useState<ContactLocale>(lastLanguage ?? (locale === "ar" ? "ar" : "en"));
  // What was typed over a ready message stays with that message, whoever or whatever is chosen meanwhile.
  const [typed, setTyped] = useState<Record<string, string>>({});

  const usesApp = card.parentUsesApp ? <FormMessage tone="info">{t("parentUsesApp")}</FormMessage> : null;
  const to = card.numbers.find((row) => row.person === person) ?? card.numbers[0];
  if (!to) {
    return (
      <div className="flex flex-col gap-3">
        <EmptyState
          compact
          icon={<PhoneOff />}
          title={t("noPhone")}
          description={addPhoneHref ? t("noPhoneHint") : undefined}
          action={
            addPhoneHref ? (
              <LinkButton href={addPhoneHref} onClick={onFollow}>
                {t("addPhone")}
              </LinkButton>
            ) : undefined
          }
        />
        {usesApp}
      </div>
    );
  }

  const audience = to.person === "student" ? "student" : "parent";
  const message = card.messages.find((row) => row.id === messageId) ?? card.messages[0]!;
  const key = `${message.id}:${audience}:${language}`;
  const text = typed[key] ?? message.text[audience][language];

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-text-primary">{t("to")}</legend>
        <div className="grid gap-2">
          {card.numbers.map((row) => (
            <label key={row.person} className={cn(choiceClass(row.person === to.person), "flex-wrap justify-between")}>
              <Radio className="sr-only" name="contact-person" value={row.person} checked={row.person === to.person} onChange={() => setPerson(row.person)} />
              <span>{t(`people.${row.person}`)}</span>
              <Ltr className="font-normal tabular-nums">{row.shown}</Ltr>
            </label>
          ))}
        </div>
        {usesApp}
      </fieldset>

      {card.messages.length > 1 ? (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-text-primary">{t("about")}</legend>
          <div className="grid gap-2">
            {card.messages.map((row) => (
              <label key={row.id} className={choiceClass(row.id === message.id)}>
                <Radio className="sr-only" name="contact-message" value={row.id} checked={row.id === message.id} onChange={() => setMessageId(row.id)} />
                <span className="min-w-0 break-words">
                  {t(`topics.${row.topic}`)}
                  {row.about ? <span className="font-normal"> · {row.about}</span> : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-2">
        <div role="group" aria-label={t("language")} className={SEGMENTED_GROUP}>
          {CONTACT_LOCALES.map((value) => (
            <button
              key={value}
              type="button"
              lang={value}
              aria-pressed={language === value}
              onClick={() => {
                lastLanguage = value;
                setLanguage(value);
              }}
              className={segmentClass(language === value)}
            >
              {t(`languages.${value}`)}
            </button>
          ))}
        </div>
        <Field id="contact-text" label={t("message")} hint={t("messageHint")}>
          <Textarea
            id="contact-text"
            rows={5}
            lang={language}
            dir={language === "ar" ? "rtl" : "ltr"}
            value={text}
            onChange={(event) => {
              const { value } = event.currentTarget;
              setTyped((all) => ({ ...all, [key]: value }));
            }}
          />
        </Field>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <AnchorButton href={whatsAppMessageUrl(to.phone, text)} target="_blank" rel="noopener noreferrer" variant="default" className="w-full">
          <MessageCircle className="size-4" aria-hidden />
          {t("whatsApp")}
        </AnchorButton>
        <AnchorButton href={phoneTelHref(to.phone) ?? undefined} className="w-full">
          <Phone className="size-4" aria-hidden />
          {t("call")}
        </AnchorButton>
      </div>
    </div>
  );
}

// ── Contacted ───────────────────────────────────────────────────────────────

function MarkForm({
  studentProfileId,
  mark,
  folded,
  onSaved,
}: {
  studentProfileId: string;
  mark: NonNullable<ContactActions["mark"]>;
  /** Under the message it waits behind one button. */
  folded: boolean;
  onSaved: (answer: MarkContactedState) => void;
}) {
  const t = useTranslations("ContactWindow");
  const locale = useLocale();
  const [shown, setShown] = useState(!folded);
  const [state, formAction] = useGuardedActionState(async (previous: MarkContactedState, formData: FormData) => {
    const answer = await mark(previous, formData);
    if (answer.status) onSaved(answer);
    return answer;
  }, IDLE_MARK_CONTACTED);
  useActionFeedback(state, { success: t("mark.saved") });

  if (!shown) {
    return (
      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <p className="text-xs text-text-secondary">{t("mark.notByItself")}</p>
        <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setShown(true)}>
          {t("mark.open")}
        </Button>
      </div>
    );
  }
  return (
    <form action={formAction} className={cn("flex flex-col gap-4", folded && "border-t border-border pt-4")}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="studentProfileId" value={studentProfileId} />
      <Field id="contact-note" label={t("mark.note")} optional hint={t("mark.noteHint", { max: CONTACT_NOTE_MAX })}>
        <Textarea id="contact-note" name="note" rows={2} maxLength={CONTACT_NOTE_MAX} className="min-h-16" />
      </Field>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-text-primary">{t("mark.result")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {RESULTS.map((result) => (
            <SubmitButton key={result} name="result" value={result} variant="outline" className="w-full px-2">
              {t(`results.${result}`)}
            </SubmitButton>
          ))}
        </div>
      </fieldset>
      {state.error ? <AnswerMessage answer={state}>{t(`errors.${state.error}`)}</AnswerMessage> : null}
    </form>
  );
}

/** "Stopped" removes nobody: it offers the class to open. */
function Stopped({ name, classes, onFollow }: { name: string; classes: { id: string; name: string }[]; onFollow: () => void }) {
  const t = useTranslations("ContactWindow.stopped");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-secondary">{t(classes.length > 0 ? "body" : "askManager", { name })}</p>
      {classes.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {classes.map((row) => (
            <li key={row.id}>
              <LinkButton href={ROUTES.centerClass(row.id)} onClick={onFollow} className="h-auto min-h-11 w-full justify-between py-2 text-start whitespace-normal md:dense:h-auto">
                <span className="min-w-0 break-words">{row.name}</span>
                <ExternalLink className="size-4 shrink-0" aria-hidden />
              </LinkButton>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
