"use client";

import { useCallback } from "react";
import { useTranslations, type TranslationValues } from "next-intl";

import type { WorkbookKindValue } from "@/lib/validation/workbooks";

/**
 * Z7 (D-Z07 item 5) — one product screen, two vocabularies. A codes product
 * uses the workbook screens and dialogs; where the words differ ("copies" →
 * "codes", "Receive copies" → "Add codes") the `Codes.<namespace>` message
 * wins, and every other key falls back to `Workbooks.<namespace>`. The
 * server side is `getProductText` (product-text-server.ts).
 */
export function useProductText(kind: WorkbookKindValue, namespace?: string) {
  const suffix = namespace ? `.${namespace}` : "";
  const base = useTranslations(`Workbooks${suffix}`);
  const codes = useTranslations(`Codes${suffix}`);
  return useCallback(
    (key: string, values?: TranslationValues) =>
      kind === "CODE" && codes.has(key) ? codes(key, values) : base(key, values),
    [kind, base, codes],
  );
}
