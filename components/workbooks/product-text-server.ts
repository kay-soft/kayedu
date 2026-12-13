import { getTranslations } from "next-intl/server";
import type { TranslationValues } from "next-intl";

import type { WorkbookKindValue } from "@/lib/validation/workbooks";

/**
 * Z7 (D-Z07 item 5) — the server side of `useProductText`: a `Codes.<namespace>`
 * message for a codes product where one exists, else the workbook's.
 */
export async function getProductText(kind: WorkbookKindValue, namespace?: string) {
  const suffix = namespace ? `.${namespace}` : "";
  const [base, codes] = await Promise.all([getTranslations(`Workbooks${suffix}`), getTranslations(`Codes${suffix}`)]);
  return (key: string, values?: TranslationValues) =>
    kind === "CODE" && codes.has(key) ? codes(key, values) : base(key, values);
}
