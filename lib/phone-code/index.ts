import { phoneCodeSender, type PhoneCodeSenderName } from "../auth/phone-verification.ts";
import { consoleSender } from "./console.ts";
import { metaSender } from "./meta.ts";
import { screenSender } from "./screen.ts";

/**
 * **The one way a phone code leaves the server (GO2, D-GO2).** Three senders
 * behind one interface; `lib/auth/phone-verification.ts` decides which, if any.
 * A sender gets the number and the code and answers sent or not — it stores
 * nothing, and never logs the number, the code or a key.
 */

export type PhoneCodeMessage = { phone: string; code: string; locale: "ar" | "en"; minutes: number };

export type PhoneCodeSent =
  /** `onScreen` is test mode's alone (`screen.ts`): no other sender may return it. */
  | { ok: true; onScreen?: string }
  | { ok: false };

export type PhoneCodeSender = {
  name: PhoneCodeSenderName;
  /** Whether KayEdu pays for each send — what the console counts. */
  paid: boolean;
  send(message: PhoneCodeMessage): Promise<PhoneCodeSent>;
};

type Env = Record<string, string | undefined>;

/** The sender in force, or null while verification is off. */
export function currentPhoneCodeSender(env: Env = process.env): PhoneCodeSender | null {
  switch (phoneCodeSender(env)) {
    case "meta":
      return metaSender(env);
    case "console":
      return consoleSender(env);
    case "screen":
      return screenSender();
    case null:
      return null;
  }
}
