import { logBestEffort } from "../log.ts";
import { phoneWhatsAppNumber } from "../phone.ts";
import type { PhoneCodeMessage, PhoneCodeSender, PhoneCodeSent } from "./index.ts";

/**
 * WhatsApp Cloud API (GO2). One approved **authentication** template with a
 * "copy code" button, in English and Arabic; Meta writes its text. The code
 * goes in twice: once in the message, once in the button. Checked against
 * Meta's documentation on 25 Dec 2026 (Graph API v27.0) — sources and set-up in
 * docs/14-whatsapp-setup.md.
 */

type Env = Record<string, string | undefined>;

export const DEFAULT_GRAPH_VERSION = "v27.0";
export const DEFAULT_TEMPLATE_NAME = "kayedu_code";
/** The template's language codes at Meta, by the page's language. */
export const TEMPLATE_LANGUAGES = { en: "en", ar: "ar" } as const;
const TIMEOUT_MS = 8_000;

/** The request body of one message — pure, so the gate reads it. */
export function metaMessageBody(message: PhoneCodeMessage, templateName: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: phoneWhatsAppNumber(message.phone),
    type: "template",
    template: {
      name: templateName,
      language: { code: TEMPLATE_LANGUAGES[message.locale] },
      components: [
        { type: "body", parameters: [{ type: "text", text: message.code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: message.code }] },
      ],
    },
  };
}

/** Meta's error number, for the log: the only part of an answer that names nobody. */
function errorCode(body: unknown): string {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "number" ? String(code) : "unknown";
}

export function metaSender(env: Env = process.env, request: typeof fetch = fetch): PhoneCodeSender {
  return {
    name: "meta",
    paid: true,
    async send(message): Promise<PhoneCodeSent> {
      const version = env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
      const template = env.WHATSAPP_TEMPLATE_NAME?.trim() || DEFAULT_TEMPLATE_NAME;
      try {
        const response = await request(`https://graph.facebook.com/${version}/${env.WHATSAPP_PHONE_NUMBER_ID?.trim()}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN?.trim()}`, "Content-Type": "application/json" },
          body: JSON.stringify(metaMessageBody(message, template)),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return { ok: true };
        console.error(`[kayedu] whatsapp code not sent: http=${response.status} code=${errorCode(await response.json().catch(() => null))}`);
        return { ok: false };
      } catch (error) {
        // The error's class only: a fetch error's message can carry the address.
        logBestEffort("whatsapp code send")(new Error(error instanceof Error ? error.name : "unknown"));
        return { ok: false };
      }
    },
  };
}
