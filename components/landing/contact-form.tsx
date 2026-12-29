"use client";

import { useRef, useState, type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Copy, ExternalLink, Mail } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Field, FieldGrid } from "@/components/shared/field";
import { FormMessage } from "@/components/shared/form-message";
import { AnchorButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FormDraft, useDraftState } from "@/lib/client/form-draft";
import {
  CONTACT_LIMITS,
  CONTACT_PAYMENTS,
  CONTACT_REACH,
  contactErrors,
  contactMessage,
  copiedMessage,
  emailAppLink,
  gmailLink,
  isCenterPlan,
  type ContactDetails,
  type ContactPayment,
  type ContactReach,
} from "@/lib/contact";
import { formatMoney } from "@/lib/format";
import { CONTACT_EMAIL } from "@/lib/legal";
import { PHONE_INPUT_MAX } from "@/lib/phone";
import { isPlanKey, planByKey, planOffer, type PlanKey, type Plans } from "@/lib/plans";

/** The package a link chose: `/contact?plan=premium-1`. Anything else is a question with no package. */
export function ContactFormFromLink({ plans }: { plans: Plans }) {
  const plan = useSearchParams().get("plan");
  return <ContactForm key={plan ?? ""} plan={isPlanKey(plan) ? plan : null} plans={plans} />;
}

/**
 * The contact form (BUG6, D-BUG6-5). **It sends nothing to KayEdu's server:**
 * there is no `<form>` (Enter in a field would load the page again with
 * everything typed in its address), no action and no request. It writes an
 * email, shows it, and gives three ways to send it: the email app, Gmail in the
 * browser, or a copy, because many computers have no email app.
 */
export function ContactForm({ plan, plans }: { plan: PlanKey | null; plans: Plans }) {
  return (
    <FormDraft form="contact">
      <ContactFields plan={plan} plans={plans} />
    </FormDraft>
  );
}

function ContactFields({ plan: linked, plans }: { plan: PlanKey | null; plans: Plans }) {
  const t = useTranslations("Contact");
  const tMessage = useTranslations("Contact.message");
  const locale = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLTextAreaElement>(null);

  const [plan, setPlan] = useDraftState<string>("plan", linked ?? "");
  const [name, setName] = useDraftState("name", "");
  const [phone, setPhone] = useDraftState("phone", "");
  const [centerName, setCenterName] = useDraftState("centerName", "");
  const [payment, setPayment] = useDraftState<string>("payment", "cash");
  const [startDay, setStartDay] = useDraftState("startDay", "");
  const [reach, setReach] = useDraftState<string>("reach", "whatsapp");
  const [email, setEmail] = useDraftState("email", "");
  const [note, setNote] = useDraftState("note", "");

  const [asked, setAsked] = useState(false);
  const [answer, setAnswer] = useState<"copied" | "copyFailed" | "paste" | "gmail" | "app" | null>(null);

  const chosen = isPlanKey(plan) ? plan : null;
  const details: ContactDetails = {
    plan: chosen,
    name,
    phone,
    centerName,
    payment: payment as ContactPayment,
    startDay,
    reach: reach as ContactReach,
    email,
    note,
  };
  const errors = contactErrors(details);
  const words = (key: string, values?: Record<string, string | number>) => tMessage(key as never, values as never);
  const message = contactMessage(details, plans, words, locale);
  const app = emailAppLink(CONTACT_EMAIL, message, words("pasteHere"));
  const error = (field: keyof typeof errors) => (asked && errors[field] ? t(`errors.${errors[field]}`) : undefined);

  /** Nothing opens until the message says who is writing: the first field to fix takes the focus. */
  const ready = (event?: MouseEvent) => {
    const first = (["name", "phone", "centerName", "email"] as const).find((field) => errors[field]);
    if (!first) return true;
    event?.preventDefault();
    setAsked(true);
    setAnswer(null);
    box.current?.querySelector<HTMLInputElement>(`#contact-${first}`)?.focus();
    return false;
  };

  const copy = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(copiedMessage(CONTACT_EMAIL, message, words));
      return true;
    } catch {
      // No permission, or an old browser: the message is selected, ready for the person to copy.
      preview.current?.focus();
      preview.current?.select();
      return false;
    }
  };

  const picked = chosen ? planByKey(plans, chosen) : null;
  const saving = picked ? planOffer(plans, picked.audience, picked.months, picked.price).saving : 0;
  const options = plans.map((entry) => ({
    value: entry.key,
    label: t(`packages.${entry.audience}`, { months: entry.months, price: formatMoney(entry.price, locale) }),
  }));

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-6" data-contact-form>
      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("title")}</CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field
            id="contact-plan"
            label={t("plan")}
            hint={saving > 0 ? t("planSaving", { amount: formatMoney(saving, locale) }) : undefined}
          >
            <Select
              id="contact-plan"
              value={plan}
              onValueChange={setPlan}
              options={[...options, { value: "", label: t("planNone") }]}
            />
          </Field>
          <FieldGrid>
            <Field id="contact-name" label={t("name")} error={error("name")}>
              <Input
                id="contact-name"
                autoComplete="name"
                maxLength={CONTACT_LIMITS.name}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </Field>
            <Field id="contact-phone" label={t("phone")} error={error("phone")}>
              <Input
                id="contact-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                dir="ltr"
                maxLength={PHONE_INPUT_MAX}
                value={phone}
                onChange={(event) => setPhone(event.currentTarget.value)}
              />
            </Field>
          </FieldGrid>
          {isCenterPlan(chosen) ? (
            <Field id="contact-centerName" label={t("centerName")} error={error("centerName")}>
              <Input
                id="contact-centerName"
                autoComplete="organization"
                maxLength={CONTACT_LIMITS.centerName}
                value={centerName}
                onChange={(event) => setCenterName(event.currentTarget.value)}
              />
            </Field>
          ) : null}
          {chosen ? (
            <FieldGrid>
              <Field id="contact-payment" label={t("payment")} hint={t("paymentHint")}>
                <Select
                  id="contact-payment"
                  value={payment}
                  onValueChange={setPayment}
                  options={CONTACT_PAYMENTS.map((value) => ({ value, label: tMessage(`payments.${value}`) }))}
                />
              </Field>
              <Field id="contact-start" label={t("start")} optional>
                <DatePicker id="contact-start" name="contact-start" defaultValue={startDay} clearable onValueChange={setStartDay} />
              </Field>
            </FieldGrid>
          ) : null}
          <FieldGrid>
            <Field id="contact-reach" label={t("reach")}>
              <Select
                id="contact-reach"
                value={reach}
                onValueChange={setReach}
                options={CONTACT_REACH.map((value) => ({ value, label: tMessage(`reaches.${value}`) }))}
              />
            </Field>
            <Field id="contact-email" label={t("email")} optional={reach !== "email"} error={error("email")}>
              <Input
                id="contact-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                dir="ltr"
                maxLength={CONTACT_LIMITS.emailAddress}
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
              />
            </Field>
          </FieldGrid>
          <Field id="contact-note" label={t("note")} optional>
            <Textarea
              id="contact-note"
              rows={3}
              dir="auto"
              maxLength={CONTACT_LIMITS.note}
              value={note}
              onChange={(event) => setNote(event.currentTarget.value)}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">{t("send.title")}</CardTitle>
          <CardDescription>{t("send.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field id="contact-preview" label={t("send.preview")}>
            <Textarea
              ref={preview}
              id="contact-preview"
              readOnly
              rows={9}
              value={copiedMessage(CONTACT_EMAIL, message, words)}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          {asked && Object.keys(errors).length > 0 ? <FormMessage>{t("errors.fix")}</FormMessage> : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <AnchorButton
              href={app.href}
              variant="default"
              className="w-full sm:w-auto"
              data-contact-send="app"
              onClick={(event) => {
                if (!ready(event)) return;
                if (!app.paste) return setAnswer("app");
                void copy().then((ok) => setAnswer(ok ? "paste" : "copyFailed"));
              }}
            >
              <Mail className="size-4" aria-hidden />
              {t("send.app")}
            </AnchorButton>
            <AnchorButton
              href={gmailLink(CONTACT_EMAIL, message)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto"
              data-contact-send="gmail"
              onClick={(event) => {
                if (ready(event)) setAnswer("gmail");
              }}
            >
              <ExternalLink className="size-4" aria-hidden />
              {t("send.gmail")}
            </AnchorButton>
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full px-4 sm:w-auto"
              data-contact-send="copy"
              onClick={() => {
                if (ready()) void copy().then((ok) => setAnswer(ok ? "copied" : "copyFailed"));
              }}
            >
              <Copy className="size-4" aria-hidden />
              {t("send.copy")}
            </Button>
          </div>
          <div aria-live="polite">
            {answer ? (
              <FormMessage tone={answer === "copied" ? "success" : answer === "copyFailed" ? "warning" : "info"}>
                {t(`send.answers.${answer}`, { email: CONTACT_EMAIL })}
              </FormMessage>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
