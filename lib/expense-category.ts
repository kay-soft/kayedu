/**
 * An expense category's name, shown (AA1, D-AA1) — the one resolver. A
 * category has a name in English and in Arabic, both typed by the branch as
 * free text in either script (no script rule, unlike a person's name). Each
 * falls back to the other, then to the deprecated single `name` of a row
 * written before the two columns existed.
 */
export type ExpenseCategoryNames = { name: string; nameEn?: string | null; nameAr?: string | null };

export function expenseCategoryLabel(category: ExpenseCategoryNames, locale: string): string {
  const en = category.nameEn?.trim() || "";
  const ar = category.nameAr?.trim() || "";
  return (locale === "ar" ? ar || en : en || ar) || category.name;
}
