import { getTranslations } from "next-intl/server";

import { importColumns, type ImportKind, type ImportTexts } from "@/lib/db/people-import";

/**
 * The words of an import template: the headers in both languages (either one
 * reads back), the notes and the lists' titles in the template's own. `own`: a
 * teacher's private students (ADD6), whose notes say who gets each column.
 */
export async function importTexts(kind: ImportKind, locale: "ar" | "en", options: { own?: boolean } = {}): Promise<ImportTexts> {
  const [t, tEn, tAr] = await Promise.all([
    getTranslations({ locale, namespace: "PeopleImport" }),
    getTranslations({ locale: "en", namespace: "PeopleImport" }),
    getTranslations({ locale: "ar", namespace: "PeopleImport" }),
  ]);
  const columns = importColumns(kind);
  const note = (key: string) => (options.own && t.has(`private.notes.${key}`) ? t(`private.notes.${key}`) : t(`notes.${key}`));
  return {
    locale,
    sheet: t(`sheet.${kind}`),
    listsSheet: t("sheet.lists"),
    headers: Object.fromEntries(columns.map((column) => [column.key, { en: tEn(`columns.${column.key}`), ar: tAr(`columns.${column.key}`) }])),
    notes: Object.fromEntries(columns.map((column) => [column.key, note(column.key)])),
    listHeaders: { grades: t("lists.grades"), systems: t("lists.systems"), subjects: t("lists.subjects"), yesNo: t("lists.yesNo") },
    yes: { en: tEn("lists.yes"), ar: tAr("lists.yes") },
    no: { en: tEn("lists.no"), ar: tAr("lists.no") },
  };
}
