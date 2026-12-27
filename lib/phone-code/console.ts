import { isDeveloperMachine } from "../auth/phone-verification.ts";
import type { PhoneCodeSender } from "./index.ts";

/**
 * A developer's terminal (GO2) — `PHONE_CODE_CONSOLE=yes`. Prints the code, never
 * the number. `phoneCodeSender` already refuses it on a deployment; it asks
 * again here, because this is the one line in the app that prints a code.
 */
export function consoleSender(env: Record<string, string | undefined> = process.env, print: (line: string) => void = console.info): PhoneCodeSender {
  return {
    name: "console",
    paid: false,
    async send(message) {
      if (!isDeveloperMachine(env)) return { ok: false };
      print(`[kayedu] phone code (this machine only, nothing was sent): ${message.code}`);
      return { ok: true };
    },
  };
}
