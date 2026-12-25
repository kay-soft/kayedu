"use client";

import { useMemo, type ReactNode } from "react";
import { NextIntlClientProvider, useLocale, useMessages, type AbstractIntlMessages } from "next-intl";

import { FORMATS } from "@/lib/i18n/formats";
import { messageFallback, reportMessageError } from "@/lib/i18n/missing-message";
import { mergeMessages } from "@/lib/i18n/pick-messages";

/** The root's provider: what every page's browser components say, and what happens when a text is missing. */
export function RootMessages({ locale, timeZone, messages, children }: { locale: string; timeZone: string; messages: AbstractIntlMessages; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} timeZone={timeZone} messages={messages} formats={FORMATS} onError={reportMessageError} getMessageFallback={messageFallback}>
      {children}
    </NextIntlClientProvider>
  );
}

/** Adds an area's groups to the ones already there; the formats and the rules above are inherited. */
export function MessageScope({ messages, children }: { messages: AbstractIntlMessages; children: ReactNode }) {
  const above = useMessages();
  const locale = useLocale();
  const all = useMemo(() => mergeMessages(above, messages), [above, messages]);
  return (
    <NextIntlClientProvider locale={locale} messages={all}>
      {children}
    </NextIntlClientProvider>
  );
}
