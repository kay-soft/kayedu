/**
 * GO1's cases (D-GO1-1 … D-GO1-9), shared by the gates that own them:
 * `check:account` runs `signUpAgreementCases` (the box, the under-15 question),
 * `check:people` runs `staffConsentCases` (a branch's own record, the filter,
 * the audit row), `check:parent` runs `parentConsentCases` (the portal's one
 * write) and `check:public` runs `legalPageCases` (the two pages, their facts
 * and their two languages). The database ones use AA7's throwaway branches and
 * remove them, pass or fail.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { profileFromMetadata } from "../../lib/auth/identity-link.ts";
import { changeConsentAsStaff, confirmConsentAsParent, consentForChild } from "../../lib/db/guardian-consent.ts";
import { studentListFilterWhere } from "../../lib/db/people-filters.ts";
import { scopedData, scopedWhere } from "../../lib/db/tenant-scope.ts";
import { guardianConsentState } from "../../lib/guardian-consent.ts";
import { COMPANY_FACTS, LEGAL, TERMS_VERSIONS, legalProblems, mustAcceptTerms, type LegalFacts } from "../../lib/legal.ts";
import { ROUTES } from "../../lib/routes.ts";
import { acceptTermsSchema, inviteSignUpSchema, signUpSchema } from "../../lib/validation/auth.ts";
import { confirmChildConsentSchema } from "../../lib/validation/guardian-consent.ts";
import { makeCenter, withCleanup } from "./aa7-cases.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// ── Sign-up (check:account) ─────────────────────────────────────────────────

export function signUpAgreementCases(check: Check): void {
  console.log("\nGO1 — the Terms box and the under-15 question at sign-up");
  const base = {
    firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن", phone: "01012345678",
    email: "mona@example.com", password: "abcdefg1", confirmPassword: "abcdefg1", locale: "en",
  };
  const problem = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
    result.success ? "ok" : (result.error?.issues ?? []).map((issue) => `${String(issue.path[0])}:${issue.message}`).join();
  const signUp = (extra: Record<string, string>) => problem(signUpSchema.safeParse({ ...base, ...extra }));
  check(
    "GO1: nobody signs up without the box — student, parent, teacher or invited staff",
    signUp({ signupIntent: "STUDENT", under15: "no" }) === "acceptTerms:termsRequired" &&
      signUp({ signupIntent: "PARENT" }) === "acceptTerms:termsRequired" &&
      signUp({ signupIntent: "TEACHER" }) === "acceptTerms:termsRequired" &&
      problem(inviteSignUpSchema.safeParse({ ...base, invite: "x".repeat(32) })) === "acceptTerms:termsRequired",
  );
  check(
    "GO1: any value but a ticked box is refused",
    ["", "off", "true"].every((value) => signUp({ signupIntent: "PARENT", acceptTerms: value }) === "acceptTerms:termsRequired"),
  );
  check(
    "GO1: a student must answer under 15, yes or no; nobody else is asked",
    signUp({ signupIntent: "STUDENT", acceptTerms: "on" }) === "under15:under15Required" &&
      signUp({ signupIntent: "STUDENT", acceptTerms: "on", under15: "yes" }) === "ok" &&
      signUp({ signupIntent: "STUDENT", acceptTerms: "on", under15: "no" }) === "ok" &&
      signUp({ signupIntent: "PARENT", acceptTerms: "on" }) === "ok" &&
      signUp({ signupIntent: "TEACHER", acceptTerms: "on" }) === "ok",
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
  check(
    "GO1: the under-15 answer is kept for a student only, and never guessed",
    metadata({ signup_intent: "STUDENT", under_15: true }).declaredUnder15 === true &&
      metadata({ signup_intent: "STUDENT", under_15: false }).declaredUnder15 === false &&
      metadata({ signup_intent: "STUDENT" }).declaredUnder15 === null &&
      metadata({ signup_intent: "STUDENT", under_15: "yes" }).declaredUnder15 === null &&
      metadata({ signup_intent: "PARENT", under_15: true }).declaredUnder15 === null,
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

// ── A branch's own record (check:people) ────────────────────────────────────

type ConsentWorld = Awaited<ReturnType<typeof consentWorld>>;

async function consentWorld(prisma: PrismaClient, tag: string) {
  const branch = await makeCenter(prisma, `${tag}-a`);
  const other = await makeCenter(prisma, `${tag}-b`);
  let seq = 0;
  const person = (declaredUnder15: boolean | null = null) => {
    seq += 1;
    return prisma.user.create({
      data: { firstName: "P", lastName: `${seq}`, email: `aa7-cases-${tag}-${seq}-${randomUUID().slice(0, 6)}@kayedu.test`, locale: "en", declaredUnder15 },
    });
  };
  const studentAt = async (centerId: string, userId: string, extra: { guardianConsentNeeded?: boolean; active?: boolean } = {}) =>
    prisma.studentProfile.create({
      data: scopedData(centerId, { userId, studentCode: `GO1-${tag}-${++seq}`, firstName: "S", lastName: `${seq}`, ...extra }),
    });
  const record = (id: string) =>
    prisma.studentProfile.findUniqueOrThrow({ where: { id }, include: { user: { select: { declaredUnder15: true } } } });
  const audits = (entityId: string) => prisma.auditLog.findMany({ where: { action: "student.consent", entityId }, orderBy: { createdAt: "asc" } });
  return { branch, other, person, studentAt, record, audits };
}

export function staffConsentCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "GO1 — guardian consent on a branch's own record", async () => {
    const w: ConsentWorld = await consentWorld(prisma, "go1-staff");
    const desk = await w.person();
    const set = (centerId: string, studentProfileId: string, change: Parameters<typeof changeConsentAsStaff>[1]["change"]) =>
      changeConsentAsStaff(prisma, { centerId, actorUserId: desk.id, studentProfileId, change });

    // Every combination of the two answers and a method: the rule and the filter say the same thing.
    const rows: string[] = [];
    for (const declared of [null, true, false]) {
      for (const needed of [null, true, false]) {
        const user = await w.person(declared);
        const profile = await w.studentAt(w.branch.id, user.id, needed === null ? {} : { guardianConsentNeeded: needed });
        rows.push(profile.id);
        await w.studentAt(w.other.id, user.id, { guardianConsentNeeded: true });
      }
    }
    const signed = await w.studentAt(w.branch.id, (await w.person(true)).id);
    rows.push(signed.id);
    const received = await set(w.branch.id, signed.id, "received");
    const listed = await prisma.studentProfile.findMany({
      where: scopedWhere(w.branch.id, studentListFilterWhere({ status: "all", consentMissing: true })),
      select: { id: true },
    });
    const byRule: string[] = [];
    for (const id of rows) if (guardianConsentState(await w.record(id)) === "missing") byRule.push(id);
    check(
      "GO1: Consent missing lists exactly the students the rule calls missing, of this branch only (4 of 10)",
      byRule.length === 4 && sameJson(listed.map((row) => row.id).sort(), byRule.sort()),
      `${listed.length} listed, ${byRule.length} by the rule`,
    );

    const after = await w.record(signed.id);
    check(
      "GO1: a signed paper keeps how, when and who recorded it",
      received.ok && after.guardianConsentMethod === "SIGNED_PAPER" && after.guardianConsentAt !== null && after.guardianConsentByUserId === desk.id,
    );
    const twice = await set(w.branch.id, signed.id, "received");
    check("GO1: a second signed paper is refused, and writes nothing", !twice.ok && twice.error === "alreadyReceived" && (await w.audits(signed.id)).length === 1);
    const elsewhere = await set(w.other.id, signed.id, "removed");
    check("GO1: another branch can't touch the record (notFound)", !elsewhere.ok && elsewhere.error === "notFound" && (await w.record(signed.id)).guardianConsentMethod === "SIGNED_PAPER");
    const removed = await set(w.branch.id, signed.id, "removed");
    const cleared = await w.record(signed.id);
    check(
      "GO1: a removed consent is missing again, with nothing left of the old one",
      removed.ok && guardianConsentState(cleared) === "missing" && cleared.guardianConsentAt === null && cleared.guardianConsentByUserId === null,
    );
    const notNeeded = await set(w.branch.id, signed.id, "notNeeded");
    check("GO1: staff's own answer wins over the student's", notNeeded.ok && guardianConsentState(await w.record(signed.id)) === "notNeeded");
    const same = await set(w.branch.id, signed.id, "notNeeded");
    const trail = await w.audits(signed.id);
    check("GO1: the same answer twice writes one audit row", same.ok && !same.changed && trail.length === 3);
    check(
      "GO1: each row is at this branch, by the person who did it, with yes/no and the method only",
      trail.every(
        (row) =>
          row.centerId === w.branch.id && row.actorUserId === desk.id &&
          [row.before, row.after].every((side) => sameJson(Object.keys(side as object).sort(), ["method", "needed"])),
      ),
    );

    const raced = await w.studentAt(w.branch.id, (await w.person(true)).id);
    const both = await Promise.all([set(w.branch.id, raced.id, "received"), set(w.branch.id, raced.id, "received")]);
    check("GO1: two people recording it at once: one is kept, the other is told", both.filter((result) => result.ok).length === 1 && (await w.audits(raced.id)).length === 1);

    const action = code("app/[locale]/(center)/students/actions.ts").split("export async function changeGuardianConsentAction")[1]?.split("\nexport ")[0] ?? "";
    check(
      "GO1: the action goes through the student permission, then refuses support mode, before it writes",
      action.indexOf("studentScope()") >= 0 && action.indexOf("studentScope()") < action.indexOf("ctx.support") && action.indexOf("ctx.support") < action.indexOf("changeConsentAsStaff("),
    );
  });
}

// ── The parent portal's one write (check:parent) ────────────────────────────

export function parentConsentCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "15. GO1 — a linked parent confirms for their own child", async () => {
    const w: ConsentWorld = await consentWorld(prisma, "go1-parent");
    const parent = await w.person();
    const link = (studentUserId: string, revoked = false) =>
      prisma.familyLink.create({
        data: { parentUserId: parent.id, studentUserId, source: "STUDENT_INVITE", ...(revoked ? { status: "REVOKED" as const, revokedAt: new Date() } : {}) },
      });
    const confirm = (studentProfileId: string) => confirmConsentAsParent(prisma, { parentUserId: parent.id, studentProfileId });
    const untouched = async (id: string) => (await w.record(id)).guardianConsentMethod === null && (await w.audits(id)).length === 0;

    const child = await w.person(true);
    const here = await w.studentAt(w.branch.id, child.id);
    const there = await w.studentAt(w.other.id, child.id);
    await link(child.id);
    const done = await confirm(here.id);
    const row = await w.record(here.id);
    check(
      "GO1: a linked parent confirms: the method is the portal, with the time and the parent's id",
      done.ok && row.guardianConsentMethod === "PARENT_PORTAL" && row.guardianConsentAt !== null && row.guardianConsentByUserId === parent.id,
    );
    check("GO1: the child's record at another branch is untouched — each branch asks for itself", await untouched(there.id));
    const [audit] = await w.audits(here.id);
    check(
      "GO1: audited at that branch with the parent as actor, yes/no and the method only",
      audit?.centerId === w.branch.id && audit.actorUserId === parent.id && sameJson(audit.after, { needed: null, method: "PARENT_PORTAL" }),
    );
    const again = await confirm(here.id);
    check("GO1: a second confirmation is refused (alreadyReceived)", !again.ok && again.error === "alreadyReceived" && (await w.audits(here.id)).length === 1);
    const seen = await consentForChild(prisma, w.branch.id, here.id);
    check("GO1: the portal then shows it as received", seen?.state === "received" && seen.at !== null);

    const refusals: [string, string, string][] = [];
    const stranger = await w.studentAt(w.branch.id, (await w.person(true)).id);
    refusals.push(["another parent's child", stranger.id, "notFound"]);
    const former = await w.person(true);
    const formerProfile = await w.studentAt(w.branch.id, former.id);
    await link(former.id, true);
    refusals.push(["a child whose link was ended", formerProfile.id, "notFound"]);
    const older = await w.person(false);
    const olderProfile = await w.studentAt(w.branch.id, older.id);
    await link(older.id);
    refusals.push(["a child whose consent is not needed", olderProfile.id, "notNeeded"]);
    const unasked = await w.person(null);
    const unaskedProfile = await w.studentAt(w.branch.id, unasked.id);
    await link(unasked.id);
    refusals.push(["a child nobody has asked about", unaskedProfile.id, "notNeeded"]);
    const inactive = await w.studentAt(w.other.id, former.id, { active: false });
    refusals.push(["an inactive record", inactive.id, "notFound"]);
    for (const [label, id, expected] of refusals) {
      const result = await confirm(id);
      check(`GO1: ${label} is refused (${expected}) and nothing is written`, !result.ok && result.error === expected && (await untouched(id)));
    }

    const owner = await w.person();
    const personal = await prisma.organization.create({ data: { name: "aa7-cases-go1-ws", ownerUserId: owner.id } });
    const workspace = await prisma.center.create({
      data: { slug: "aa7-cases-go1-ws", name: "GO1 workspace", kind: "PERSONAL", organizationId: personal.id, settings: { create: { timezone: "Africa/Cairo" } } },
    });
    const privateRow = await w.studentAt(workspace.id, child.id);
    const inWorkspace = await confirm(privateRow.id);
    check("GO1: a teacher's private workspace is not a branch record (notFound)", !inWorkspace.ok && inWorkspace.error === "notFound" && (await untouched(privateRow.id)));

    const action = code("app/[locale]/(parent)/parent/consent-actions.ts");
    check(
      "GO1: the parent is the session's own, never a form field",
      /requireParentUser\(\)/.test(action) && /parentUserId: user\.id/.test(action) && sameJson(Object.keys(confirmChildConsentSchema.shape).sort(), ["locale", "studentProfileId"]),
    );
  });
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
