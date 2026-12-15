/**
 * A branch's and a center's name, shown (F5; AA1, D-AA1) — the one resolver
 * (CLAUDE.md rule 10). Both carry a required Arabic-side `name` and an
 * optional English `nameEn`: a page shows `nameEn` in `en` and `name` in `ar`,
 * each falling back to the other. "Branch" is the DB's `Center`, "center" its
 * `Organization` (docs/02 §8).
 *
 * `nameEn` is **required in the type**, though it may be null, so a query that
 * forgot to select it does not compile instead of quietly showing one language.
 * `check:design` fails on a raw `center.name` / `organization.name` in a
 * `.tsx`. Free of imports, so client components and the gates read it directly.
 */
export type BilingualName = { name: string; nameEn: string | null };

/** The two columns, for a Prisma `select` (spread it). */
export const BILINGUAL_NAME_SELECT = { name: true, nameEn: true } as const;

function resolve(entry: BilingualName, locale: string): string {
  const english = entry.nameEn?.trim() ?? "";
  const arabic = entry.name.trim();
  return locale === "ar" ? arabic || english : english || arabic;
}

/** A branch's (`Center`) name in `locale`. A teacher's workspace has one name, so it shows in both. */
export function branchName(branch: BilingualName, locale: string): string {
  return resolve(branch, locale);
}

/** A center's (`Organization`) name in `locale`. */
export function orgName(organization: BilingualName, locale: string): string {
  return resolve(organization, locale);
}

/** The organization behind an Owner's "Whole Management" group, in `locale`. */
export function orgGroupName(
  group: { organizationName: string; organizationNameEn: string | null },
  locale: string,
): string {
  return orgName({ name: group.organizationName, nameEn: group.organizationNameEn }, locale);
}

/** The other language's name, for search only (a picker's `altLabel`): "" when there is none or it is the same. */
export function otherBranchName(entry: BilingualName, locale: string): string {
  const other = (locale === "ar" ? entry.nameEn : entry.name)?.trim() ?? "";
  return other === resolve(entry, locale) ? "" : other;
}
