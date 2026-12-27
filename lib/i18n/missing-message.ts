import type { IntlError } from "next-intl";

import { reportBrowserError } from "@/lib/monitoring/browser";

/**
 * A text that is missing or broken (GO4, D-GO4-7). `check:messages` and
 * `check:rtl` exist so that this never happens; if it does, a person sees
 * nothing there, never a raw key like `Sessions.errors.x`, and we are told.
 * Development shows the key, so it is noticed.
 */
export function messageFallback({ namespace, key }: { namespace?: string; key: string }): string {
  return process.env.NODE_ENV === "development" ? [namespace, key].filter(Boolean).join(".") : "";
}

export function reportMessageError(error: IntlError): void {
  // The key is a word of our own code, never a person's data.
  console.error(`[kayedu] text: ${error.code} ${error.originalMessage ?? ""}`);
  if (typeof window !== "undefined") reportBrowserError(error, "text");
}
