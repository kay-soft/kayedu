"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";
import type { TurnstileAction } from "@/lib/auth/turnstile";

/**
 * Cloudflare Turnstile's box on sign-in, sign-up and password reset (GO2,
 * D-GO2). Nothing is rendered while it is off (no site key). The widget adds
 * its own hidden field to the form (`cf-turnstile-response`); the server is the
 * one that checks it (`lib/auth/turnstile.ts`).
 *
 * A token works once, so every answer from the server (`resetOn` changes) asks
 * for a new one. Cloudflare's script may not be copied or cached, so it is
 * loaded from their address, once a page.
 */
type Turnstile = {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  reset(id: string): void;
  remove(id: string): void;
};

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const turnstile = () => (window as unknown as { turnstile?: Turnstile }).turnstile;
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (turnstile()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("turnstile script"));
    };
    document.head.append(script);
  });
  return loading;
}

export function TurnstileField({ siteKey, action, resetOn }: { siteKey: string | null; action: TurnstileAction; resetOn: unknown }) {
  const t = useTranslations("Auth.botCheck");
  const locale = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = box.current;
    if (!siteKey || !container) return;
    let gone = false;
    loadScript().then(
      () => {
        if (gone) return;
        widget.current = turnstile()?.render(container, {
          sitekey: siteKey,
          action,
          language: locale,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          size: "flexible",
          "error-callback": () => setFailed(true),
          callback: () => setFailed(false),
        });
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (widget.current) turnstile()?.remove(widget.current);
      widget.current = undefined;
    };
  }, [siteKey, action, locale]);

  const first = useRef(resetOn);
  useEffect(() => {
    if (resetOn === first.current) return;
    first.current = resetOn;
    if (widget.current) turnstile()?.reset(widget.current);
  }, [resetOn]);

  if (!siteKey) return null;
  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="min-h-16 w-full" />
      {failed ? <FormMessage tone="warning">{t("notLoaded")}</FormMessage> : null}
    </div>
  );
}
