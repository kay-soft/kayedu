import type { PhoneCodeSender } from "./index.ts";

/**
 * **Test mode (GO2, approved by the founder until the real sender exists).**
 * `PHONE_CODE_ON_SCREEN=yes`: nothing is sent; the code goes back to the page
 * that asked, where `components/auth/test-code-box.tsx` shows it. The only
 * sender that returns a code. Delete this file and that component to remove
 * test mode (docs/14-whatsapp-setup.md lists every step).
 */
export function screenSender(): PhoneCodeSender {
  return {
    name: "screen",
    paid: false,
    async send(message) {
      return { ok: true, onScreen: message.code };
    },
  };
}
