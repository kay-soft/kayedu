/**
 * GO1's cases (D-GO1-1 … D-GO1-9), shared by the gates that own them:
 * `check:account` runs `signUpAgreementCases` (the box) and `check:public` runs
 * `legalPageCases` (the two pages, their facts and their two languages). UP1
 * (D-UP1-3) deleted guardian consent and the under-15 question, with their cases.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { profileFromMetadata } from "../../lib/auth/identity-link.ts";
import { COMPANY_FACTS, LEGAL, TERMS_VERSIONS, legalProblems, mustAcceptTerms, type LegalFacts } from "../../lib/legal.ts";
import { ROUTES } from "../../lib/routes.ts";
import { acceptTermsSchema, inviteSignUpSchema, signUpSchema } from "../../lib/validation/auth.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// ── Sign-up (check:account) ─────────────────────────────────────────────────

export function signUpAgreementCases(check: Check): void {
  console.log("\nGO1 — the Terms box at sign-up");
  const base = {
    firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن", phone: "01012345678",
    email: "mona@example.com", password: "abcdefg1", confirmPassword: "abcdefg1", locale: "en",
  };
  const problem = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
    result.success ? "ok" : (result.error?.issues ?? []).map((issue) => `${String(issue.path[0])}:${issue.message}`).join();
  const signUp = (extra: Record<string, string>) => problem(signUpSchema.safeParse({ ...base, ...extra }));
  check(
    "GO1: nobody signs up without the box — student, parent, teacher or invited staff",
    signUp({ signupIntent: "STUDENT" }) === "acceptTerms:termsRequired" &&
      signUp({ signupIntent: "PARENT" }) === "acceptTerms:termsRequired" &&
      signUp({ signupIntent: "TEACHER" }) === "acceptTerms:termsRequired" &&
      problem(inviteSignUpSchema.safeParse({ ...base, invite: "x".repeat(32) })) === "acceptTerms:termsRequired",
  );
  check(
    "GO1: any value but a ticked box is refused",
    ["", "off", "true"].every((value) => signUp({ signupIntent: "PARENT", acceptTerms: value }) === "acceptTerms:termsRequired"),
  );
  const form = code("app/[locale]/(auth)/register/register-form.tsx");
  check(
    "UP1: nobody is asked an age — a student signs up with the box alone, and an old form's answer is dropped",
    signUp({ signupIntent: "STUDENT", acceptTerms: "on" }) === "ok" && signUp({ signupIntent: "PARENT", acceptTerms: "on" }) === "ok" && signUp({ signupIntent: "TEACHER", acceptTerms: "on" }) === "ok" &&
      !("under15" in signUpSchema.parse({ ...base, signupIntent: "STUDENT", acceptTerms: "on", under15: "yes" })) && !/under.?15/i.test(form),
  );
  const box = code("components/legal/accept-terms-box.tsx");
  check("GO1: the box is never ticked for the person", /name="acceptTerms"/.test(box) && !/defaultChecked|\bchecked/.test(box));
  const action = code("app/[locale]/(auth)/actions.ts");
  check("GO1: the version is the server's own (LEGAL.version), never the form's", /terms_version:\s*LEGAL\.version/.test(action) && !/formData\.get\("(terms_)?version"\)/.test(action));

  const metadata = (extra: Record<string, unknown>) => profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { first_name: "Mona", last_name: "H", ...extra } });
  check(
    "GO1: a version KayEdu never showed is dropped; one it showed is kept",
    metadata({ signup_intent: "PARENT", terms_version: "2099-final" }).termsVersion === null &&
      metadata({ signup_intent: "PARENT" }).termsVersion === null &&
      metadata({ signup_intent: "PARENT", terms_version: LEGAL.version }).termsVersion === LEGAL.version,
  );
  check("GO1: Account shows the Terms and the Privacy Policy", /<LegalLinks\b|ROUTES\.terms/.test(code("app/[locale]/account/page.tsx")));
}

// ── The question for a new final version (check:security) ───────────────────

/** Steps for `assertSec`: when the question is asked, and that nobody answers it for another person. */
export function termsQuestionSteps(termsQuestionPath: (user: { termsVersion: string | null } | null, path: string, legal?: Pick<LegalFacts, "status" | "version">) => string | null): [string, boolean][] {
  const final = { status: "final", version: "v2" } as const;
  const old = { termsVersion: "v1" };
  const action = code("app/[locale]/(restricted)/accept-terms/actions.ts");
  const writer = code("lib/db/terms-acceptance.ts");
  const proxy = code("lib/supabase/proxy.ts");
  return [
    ["a draft interrupts nobody", termsQuestionPath({ termsVersion: null }, "/student", { status: "draft", version: "v2" }) === null && (LEGAL.status === "final" || !mustAcceptTerms({ termsVersion: null }))],
    ["a new final version asks a person who agreed to an older one, or to none", termsQuestionPath(old, "/student", final) === ROUTES.acceptTerms && termsQuestionPath({ termsVersion: null }, "/", final) === ROUTES.acceptTerms],
    ["once agreed it is not asked again, and a signed-out visitor never is", termsQuestionPath({ termsVersion: "v2" }, "/student", final) === null && termsQuestionPath(null, "/explore", final) === null],
    ["the question, both texts, sign-in and /auth/* stay open", [ROUTES.acceptTerms, ROUTES.terms, ROUTES.privacy, ROUTES.login, "/auth/confirm"].every((path) => termsQuestionPath(old, path, final) === null)],
    ["the proxy asks after the ban and the forced password, never instead of them", proxy.indexOf("accountRestriction(user)") > 0 && proxy.indexOf("accountRestriction(user)") < proxy.indexOf("termsQuestionPath(user") && /if \(!restriction\) \{/.test(proxy)],
    ["the accept action writes the session's own account and takes no user id", /acceptCurrentTerms\(prisma, user\.id\)/.test(action) && /getCurrentUser\(\)/.test(action) && !/formData\.get\(/.test(action) && !("userId" in acceptTermsSchema.shape)],
    ["the writer touches one signed-in account and only the version and the time", (writer.match(/\buser\.update/g) ?? []).length === 1 && /where: \{ id: selfUserId, authId: \{ not: null \}/.test(writer) && /data: \{ termsVersion: version, termsAcceptedAt: now \}/.test(writer)],
  ];
}

// ── The two pages (check:public) ────────────────────────────────────────────

type LegalText = { title: string; blocks: (string | string[])[] };

export function legalPageCases(check: Check): void {
  console.log("\nGO1 — the Terms of Use and the Privacy Policy");
  const messages = (locale: "en" | "ar") => JSON.parse(read(`messages/${locale}.json`)) as { LegalPages: Record<string, { sections?: Record<string, LegalText> }> };
  const files = { terms: "app/[locale]/(landing)/terms/page.tsx", privacy: "app/[locale]/(landing)/privacy/page.tsx" };
  const view = "components/landing/legal-document.tsx";
  check("GO1: /terms and /privacy exist and are prerendered (dynamic = \"error\")", Object.values(files).every((file) => existsSync(join(ROOT, file)) && /export const dynamic = "error"/.test(code(file))));
  check(
    "GO1: they read no data, session, cookie or header, and render the guest shell",
    [...Object.values(files), view].every((file) => !/@\/lib\/(db|auth|supabase)\/|next\/headers|@prisma\/client/.test(code(file))) && /<PublicShell signedIn=\{null\}/.test(code(view)),
  );
  check(
    "GO1: linked from the public footer (so from /kayedu), sign-in, sign-up and Account",
    /ROUTES\.terms/.test(code("components/explore/public-footer.tsx")) && /ROUTES\.privacy/.test(code("components/explore/public-footer.tsx")) &&
      ["app/[locale]/(auth)/login/page.tsx", "app/[locale]/(auth)/register/page.tsx"].every((file) => /<LegalLinks\b/.test(code(file))),
  );
  for (const kind of ["terms", "privacy"] as const) {
    const shape = (locale: "en" | "ar") =>
      Object.entries(messages(locale).LegalPages[kind].sections ?? {}).map(([id, section]) => [id, section.blocks.map((block) => (Array.isArray(block) ? block.length : 0))]);
    check(`GO1: ${kind} says the same sections, paragraphs and list items in English and Arabic`, shape("en").length > 5 && sameJson(shape("en"), shape("ar")));
  }
  const empty = (locale: "en" | "ar") =>
    (["terms", "privacy"] as const).some((kind) => Object.values(messages(locale).LegalPages[kind].sections ?? {}).some((section) => !section.title.trim() || section.blocks.flat().some((text) => !text.trim())));
  check("GO1: no section is empty in either language", !empty("en") && !empty("ar"));
  check("GO1: a draft says so on the page, and a missing fact shows To be completed", /LEGAL\.status === "draft"[\s\S]{0,160}draftTitle/.test(code(view)) && /toBeCompleted/.test(code(view)));

  const complete: LegalFacts = {
    status: "final", version: "2027-01-final", effectiveDate: "2027-01-31",
    company: { legalName: "x", commercialRegistration: "x", address: "x", contactEmail: "x", dataProtectionContact: "x" },
  };
  check("GO1: the facts in use have no problem", legalProblems().length === 0, legalProblems().join(", "));
  check(
    "GO1: a final text can't go out with a fact missing, no date, or a draft version",
    legalProblems(complete).length === 0 &&
      COMPANY_FACTS.every((fact) => legalProblems({ ...complete, company: { ...complete.company, [fact]: null } }).length === 1) &&
      legalProblems({ ...complete, effectiveDate: null }).length === 1 &&
      legalProblems({ ...complete, version: "2027-01-draft-2" }).length === 1,
  );
  check("GO1: the version in force is the last one listed, and none repeats", LEGAL.version === TERMS_VERSIONS.at(-1) && new Set(TERMS_VERSIONS).size === TERMS_VERSIONS.length);
  check("GO1: the long texts are not sent to the browser with every page", /pickMessages\(/.test(code("app/[locale]/layout.tsx")) && !/LegalPages/.test(code("lib/i18n/client-messages.ts")));
}
