/**
 * **The company's facts and the version of the legal pages (GO1, D-GO1-3).**
 * The one place they are typed: `/terms`, `/privacy`, the sign-up box, the
 * "please agree again" page and the printed guardian consent form all read
 * them from here.
 *
 * - **A fact nobody has given us is `null`**, and the pages show "To be
 *   completed". Never type a guess here: these are statements about a company.
 * - **`status`** — `draft` shows "Draft, under legal review" on both pages and
 *   asks nobody who already has an account. `final` means a lawyer approved the
 *   text: from then on each person who has not agreed to this `version` is
 *   asked once, at their next visit (`mustAcceptTerms`, `lib/supabase/proxy.ts`).
 * - **To publish a final text:** fill every fact and `effectiveDate`, add the
 *   new version at the end of `TERMS_VERSIONS`, set `status: "final"`.
 *   `legalProblems` (asserted by `check:public`) refuses a final page with a
 *   fact missing.
 *
 * Pure on purpose (no `@/` imports): the proxy, the client forms and the gates
 * all load it.
 */

export type LegalStatus = "draft" | "final";

/** Every version ever shown, oldest first. The last one is in force. */
export const TERMS_VERSIONS = ["2026-12-draft-1"] as const;

export type CompanyFacts = {
  /** The company's registered name. */
  legalName: string | null;
  /** Its commercial registration number. */
  commercialRegistration: string | null;
  /** Its registered address. */
  address: string | null;
  /** Where anyone writes to KayEdu. */
  contactEmail: string | null;
  /** Who answers questions about personal data, and how to reach them. */
  dataProtectionContact: string | null;
};

export type LegalFacts = {
  status: LegalStatus;
  version: string;
  /** The day the text starts to apply (YYYY-MM-DD). */
  effectiveDate: string | null;
  company: CompanyFacts;
};

/** Where anyone writes to KayEdu (BUG6, the founder's address): the contact page and the legal pages. */
export const CONTACT_EMAIL = "kayyalisoft@gmail.com";

export const LEGAL: LegalFacts = {
  status: "draft",
  version: TERMS_VERSIONS[TERMS_VERSIONS.length - 1],
  effectiveDate: null,
  company: {
    legalName: null,
    commercialRegistration: null,
    address: null,
    contactEmail: CONTACT_EMAIL,
    dataProtectionContact: null,
  },
};

/** The order the facts are shown in. */
export const COMPANY_FACTS = [
  "legalName",
  "commercialRegistration",
  "address",
  "contactEmail",
  "dataProtectionContact",
] as const satisfies readonly (keyof CompanyFacts)[];

/**
 * A version as a sign-up's metadata carries it — client-controlled, so only a
 * version this app really showed is kept.
 */
export function knownTermsVersion(raw: unknown): string | null {
  return typeof raw === "string" && (TERMS_VERSIONS as readonly string[]).includes(raw) ? raw : null;
}

/** Whether this person must be asked to agree: only to a final text, and only once per version. */
export function mustAcceptTerms(
  user: { termsVersion: string | null } | null | undefined,
  legal: Pick<LegalFacts, "status" | "version"> = LEGAL,
): boolean {
  return Boolean(user) && legal.status === "final" && user!.termsVersion !== legal.version;
}

/** What stops these facts from being published as final. Empty for any draft. */
export function legalProblems(legal: LegalFacts = LEGAL): string[] {
  if (legal.status !== "final") return [];
  const problems = COMPANY_FACTS.filter((fact) => !legal.company[fact]?.trim()).map((fact) => `${fact} is missing`);
  if (!legal.effectiveDate || !/^\d{4}-\d{2}-\d{2}$/.test(legal.effectiveDate)) problems.push("effectiveDate is missing");
  if (/draft/i.test(legal.version)) problems.push("the version still says draft");
  return problems;
}
