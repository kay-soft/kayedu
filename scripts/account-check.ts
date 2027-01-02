/**
 * Account settings gate (F2) — static, no database:
 *
 *   npm run check:account
 *
 * Proves the shape the account page must keep: `User.contactPhone` is never
 * an identity key (D-02 (a)) — no matching, linking, origination or refusal
 * function reads it; the account writes only the `User` row (rule 4) — since
 * Z13 (D-Z13) including `User.phone`, the account's phone, unique and audited;
 * sign-up requires that phone and refuses one an account holds; email changes
 * never open a claim (D-01) and are audited ids-only (D-20); the ALLOW_UNVERIFIED_EMAIL_CHANGE override is off by
 * default and refused in production beside REQUIRE_EMAIL_CONFIRMATION; and
 * every experience reaches the page from its user menu.
 *
 * The behaviour against a database (wrong password, collisions, a
 * staff-created email, the flag off) is `check:security`'s F2 block.
 * W5 (D-W34): the experience list's shape and the remembered experience's rules
 * are here too; the list against real rows is `check:people`'s W5 block.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { Center } from "@prisma/client";
import {
  LAST_EXPERIENCE_COOKIE,
  buildExperiences,
  lastExperienceOf,
  parseLastExperience,
  resolveLastExperience,
} from "../lib/auth/experiences.ts";
import type { CenterRelation } from "../lib/auth/relations.ts";
import { profileFromMetadata } from "../lib/auth/identity-link.ts";
import { accountProfileSchema, studyDetailsSchema } from "../lib/validation/account.ts";
import { inviteSignUpSchema, signUpSchema } from "../lib/validation/auth.ts";
import { onboardingPath } from "../lib/auth/onboarding.ts";
import { PROMOTION_UNDO_DAYS, isWithinUndoWindow, undoDeadline } from "../lib/promotion.ts";
import { studyPickerData } from "../lib/student-grade-options.ts";
import { currentYearKey, isValidYearEnd, schoolYearLabel, yearEndDateKey, yearEndOf } from "../lib/school-year.ts";
import {
  allowUnverifiedEmailChange,
  emailChangeMode,
  productionAuthProblems,
} from "../lib/auth/auth-config.ts";
import { contactLinkCases } from "./lib/bug6-cases.ts";
import { accountTabRuleCases, homeScreenCases } from "./lib/bug9-cases.ts";
import { smallChangeCases } from "./lib/up1-cases.ts";
import { savedIsSeenCases } from "./lib/up1-feedback-cases.ts";
import { signUpAgreementCases } from "./lib/go1-cases.ts";
// ADD2 — the four switches of Family.
import { topicSwitchCases } from "./lib/add2-cases.ts";
import { readSource } from "./lib/source.ts";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

let failures = 0;

function check(name: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function read(path: string): string {
  return readSource(join(ROOT, path));
}

/** Comments blanked — a doc comment may *name* the field; code may not read it. */
function code(path: string): string {
  return read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

/** The body of `export (async )?function <name>(` up to the next top-level export. */
function exportedBody(path: string, name: string): string {
  const source = code(path);
  const start = source.search(new RegExp(`export (async )?function ${name}\\(`));
  if (start < 0) throw new Error(`${name} not found in ${path}`);
  const next = source.indexOf("\nexport ", start + 10);
  return source.slice(start, next < 0 ? undefined : next);
}

/** The body of a module-level `(async )?function <name>(`. */
function functionBody(path: string, name: string): string {
  const source = code(path);
  const start = source.search(new RegExp(`(^|\\n)(export )?(async )?function ${name}\\(`));
  if (start < 0) throw new Error(`${name} not found in ${path}`);
  const next = source.slice(start + 10).search(/\n(export |async function |function )/);
  return source.slice(start, next < 0 ? undefined : start + 10 + next);
}

console.log("check:account — Account settings (F2)\n");

// ── 1. contactPhone is never an identity key (D-02 (a)) ─────────────────────
console.log("contactPhone is not an identity key");
const IDENTITY_MODULES = [
  "lib/db/identity.ts",
  "lib/auth/identity-link.ts",
  "lib/db/parents.ts",
  "lib/identity.ts",
  // Z13: the sign-up link (the claim module is gone).
  "lib/db/account-link.ts",
];
for (const path of IDENTITY_MODULES) {
  check(`${path} never reads contactPhone`, !/contactPhone/.test(code(path)));
}
// Z13 (D-Z13): Account settings writes the account's phone (User.phone) now —
// contactPhone is no longer the account page's (KayEdu's account edit keeps it).
const formerReaders = ["lib/db/account.ts", "app/[locale]/account/page.tsx", "app/[locale]/account/account-forms.tsx", "lib/validation/account.ts"];
check(
  "Z13: Account settings no longer reads or writes contactPhone",
  formerReaders.every((path) => !/contactPhone/.test(code(path))),
);

// ── 2. The account writes the User row only (rule 4); Z13: its phone, unique ─
console.log("\nThe account writes only its own User");
const profileWrite = exportedBody("lib/db/account.ts", "updateAccountProfile");
check("updateAccountProfile writes the user row only", /tx\.user\.update\(/.test(profileWrite) && !/membership|studentProfile/i.test(profileWrite));
// AA3 (D-AA3-8): the light/dark pick, like the language: own row, one column, no audit.
const themeWrite = exportedBody("lib/db/account.ts", "saveUserTheme");
check(
  "AA3: saveUserTheme writes the person's own User.theme alone, and no audit row",
  /user\.updateMany\(\{ where: \{ id: userId \}, data: \{ theme \} \}\)/.test(themeWrite) && !/audit/i.test(themeWrite),
);
const themeAction = exportedBody("app/[locale]/account/theme-actions.ts", "saveOwnThemeAction");
check(
  "AA3: the toggle's action takes the person from the session, never the client, and a guest saves nothing",
  /themeSchema\.safeParse\(theme\)/.test(themeAction) && /getCurrentUser\(\)/.test(themeAction) && /if \(!user\) return \{ saved: false \}/.test(themeAction) && /saveUserTheme\(prisma, user\.id,/.test(themeAction),
);
check("updateAccountProfile never writes email or altPhone", !/\b(altPhone|email)\s*:/.test(profileWrite));
check(
  "Z13: updateAccountProfile writes User.phone, refusing one another person holds (phoneInUse)",
  /phone:\s*input\.phone/.test(profileWrite) && /holder\.id !== userId/.test(profileWrite) && /"phoneInUse"/.test(profileWrite),
);
check(
  "Z13: a phone change is audited account.phone.change on the same transaction, without the number (D-20)",
  /"account\.phone\.change"/.test(profileWrite) && /writeAuditRow\(tx,/.test(profileWrite) && !/after:\s*\{[^}]*\bphone\s*:/.test(profileWrite),
);
check("updateAccountProfile is keyed on the caller's own id", /where:\s*\{\s*id:\s*userId\s*\}/.test(profileWrite));
const actions = code("app/[locale]/account/actions.ts");
check("Account actions never touch a branch record", !/\.(membership|studentProfile)\./.test(actions));
check("Account actions take the user from the session, never from the form", !/formData\.get\(["'](userId|id)["']\)/.test(actions) && /getCurrentUser\(\)/.test(actions));

// ── 3. Credential changes: password first, no claim, audited ids-only ───────
console.log("\nPassword and email changes");
const account = code("lib/auth/account.ts");
// GO4: the probe has a file of its own, shared with the data export.
const probe = code("lib/supabase/password-probe.ts");
const verify = functionBody("lib/auth/account.ts", "verifyCurrentPassword");
check(
  "the current password is rate-limited per account and per IP before Supabase is asked",
  /accountVerifyPerUser/.test(verify) && /accountVerifyPerIp/.test(verify) && verify.indexOf("checkRateLimits") < verify.indexOf("verifyPassword("),
);
const changeEmailBody = exportedBody("lib/auth/account.ts", "changeEmail");
check(
  "changeEmail checks the password before it looks at who holds the address (no oracle)",
  changeEmailBody.indexOf("verifyCurrentPassword") > 0 && changeEmailBody.indexOf("verifyCurrentPassword") < changeEmailBody.indexOf("db.user.findUnique"),
);
check("changeEmail refuses a staff-created person's email (\"ask that branch\")", /emailOnBranchRecord/.test(changeEmailBody));
check("Account settings never opens or touches an AccountClaim (D-01)", !/accountClaim/i.test(account) && !/accountClaim/i.test(actions));
check("changeEmail refuses with the mode off", /mode === "off"[\s\S]{0,80}emailChangeDisabled/.test(changeEmailBody));
check("User.email changes only through resolveAppIdentity (the one sync)", !/user\.update\(/.test(account) && /resolveAppIdentity\(/.test(changeEmailBody));
const sync = functionBody("lib/auth/identity-link.ts", "syncLinkedUser");
check("the email sync audits account.email.change with the write", /"account\.email\.change"/.test(sync) && /\$transaction/.test(sync));
check("account.email.change carries no address (D-20)", !/after:\s*\{[^}]*\bemail\b/.test(sync));
check("changePassword audits account.password.change, centerId null", /"account\.password\.change"/.test(account) && /centerId:\s*null/.test(account));
check("The password probe never uses this session's cookie client", /persistSession:\s*false/.test(probe) && !/cookies|supabase\/server/.test(probe) && /verifyPassword: passwordSignsIn/.test(actions) && !/signInWithPassword/.test(actions));

// ── 4. The ALLOW_UNVERIFIED_EMAIL_CHANGE override ───────────────────────────
console.log("\nALLOW_UNVERIFIED_EMAIL_CHANGE");
const prod = { VERCEL_ENV: "production" };
check("off by default → email is read-only (mode off)", emailChangeMode({}) === "off" && !allowUnverifiedEmailChange({}));
check("only the exact value \"yes\" turns it on", !allowUnverifiedEmailChange({ ALLOW_UNVERIFIED_EMAIL_CHANGE: "true" }));
check("=yes → direct mode", emailChangeMode({ ALLOW_UNVERIFIED_EMAIL_CHANGE: "yes" }) === "direct");
check(
  "never applies under REQUIRE_EMAIL_CONFIRMATION=true (the confirmation flow runs)",
  emailChangeMode({ ALLOW_UNVERIFIED_EMAIL_CHANGE: "yes", REQUIRE_EMAIL_CONFIRMATION: "true" }) === "confirm",
);
check(
  "production refuses it beside REQUIRE_EMAIL_CONFIRMATION=true",
  productionAuthProblems(
    { ...prod, REQUIRE_EMAIL_CONFIRMATION: "true", ALLOW_UNVERIFIED_EMAIL_CHANGE: "yes" },
    { mailer_autoconfirm: false },
  ).length > 0,
);
check(
  "production with a confirming project and no override still passes",
  productionAuthProblems({ ...prod, REQUIRE_EMAIL_CONFIRMATION: "true" }, { mailer_autoconfirm: false }).length === 0,
);
const guard = code("lib/auth/production-guard.ts");
check("the start-up guard warns loudly when it is on", /ALLOW_UNVERIFIED_EMAIL_CHANGE=yes/.test(guard) && /console\.warn/.test(guard));
check("the start-up guard throws for the combination", /unverifiedEmailChangeRequested\(env\) && requireEmailConfirmation\(env\)[\s\S]{0,120}throw new AuthMisconfiguredError/.test(guard));

// ── 5. Every experience reaches it from the user menu ───────────────────────
console.log("\nEvery experience reaches Account settings");
const menu = code("components/shell/user-menu.tsx");
check(
  "the user menu links Account settings above Sign out",
  /accountPath\(experience\)/.test(menu) && menu.indexOf("accountPath(") < menu.indexOf("signOutAction}"),
);
check("AppShell hands its experience to the user menu", /<UserMenu user=\{user\} experience=\{experience\} \/>/.test(code("components/shell/app-shell.tsx")));
for (const [group, file, builder, experience] of [
  ["(center)", "center-shell.tsx", "centerShell", "center"],
  ["(teacher)", "teacher-shell.ts", "teacherShell", "teacher"],
  ["(student)", "student-shell.tsx", "studentShell", "student"],
  ["(parent)", "parent-shell.ts", "parentShell", "parent"],
  ["(admin)", "admin-shell.ts", "adminShell", "admin"],
] as const) {
  const shellPath = `app/[locale]/${group}/${file}`;
  const shellCode = existsSync(join(ROOT, shellPath)) ? code(shellPath) : "";
  const frames = shellCode.match(/\bprops:\s*\{/g)?.length ?? 0;
  const tagged = shellCode.match(new RegExp(`experience: "${experience}"`, "g"))?.length ?? 0;
  check(`${group}: every frame ${builder}() returns is tagged "${experience}"`, frames > 0 && frames === tagged);
  const layout = code(`app/[locale]/${group}/layout.tsx`);
  check(`${group}: the layout renders ${builder}()'s frame`, layout.includes(`await ${builder}()`) && /<AppShell \{\.\.\.frame\.props\}>/.test(layout));
}
const page = code("app/[locale]/account/page.tsx");
// W6: since W1 the five shell calls live in `shellFrameFor` (components/shell/
// experience-frame.ts), which the account page and the inbox share. Same meaning:
// every experience's frame is built there, and the account page renders it.
const frameSelector = code("components/shell/experience-frame.ts");
check(
  "the account page renders every experience's shared frame",
  ["centerShell()", "teacherShell()", "studentShell({ interruptions: false })", "parentShell()", "adminShell()"].every((call) => frameSelector.includes(call)) &&
    /shellFrameFor\(experience\)/.test(page) &&
    /<AppShell \{\.\.\.frame\.props\}>/.test(page),
);
check("the account page keeps both named extension points", /<StudyDetailsSection\b/.test(page) && /<FamilySection\b/.test(page));

// ── F4: sign-up intent, account grade, promotion — the static shape ─────────
console.log("\nF4 - sign-up intent routes, never authorises");
const walkSources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === ".next" ? [] : walkSources(rel);
    return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
  });
const sources = ["app", "lib", "components"].flatMap(walkSources);

check(
  "onboardingPath: STUDENT without a grade -> Your studies; with one -> the hub; PARENT -> the parent portal; TEACHER -> the directory; none -> today's behaviour",
  onboardingPath({ signupIntent: "STUDENT", gradeId: null }) === "/student/onboarding" &&
    onboardingPath({ signupIntent: "STUDENT", gradeId: "g" }) === null &&
    onboardingPath({ signupIntent: "PARENT", gradeId: null }) === "/parent" &&
    onboardingPath({ signupIntent: "TEACHER", gradeId: null }) === "/teacher/centers" &&
    onboardingPath({ signupIntent: null, gradeId: null }) === null,
);
check(
  "sign-up metadata: only STUDENT / PARENT / TEACHER survive; anything else is dropped to null (never stored)",
  profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { signup_intent: "TEACHER" } }).signupIntent === "TEACHER" &&
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { signup_intent: "OWNER" } }).signupIntent === null &&
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { signup_intent: 7 } }).signupIntent === null &&
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: {} }).signupIntent === null,
);
// ── Z12 (D-Z12): the account's name in English and in Arabic ──────────────
{
  const meta = profileFromMetadata({
    id: "x",
    email: "a@b.c",
    user_metadata: { first_name: "Mona", last_name: "Hassan", first_name_ar: "منى", last_name_ar: "حسن".repeat(40) },
  });
  check(
    "Z12: sign-up metadata carries the Arabic name beside the English one (capped at 60 like it)",
    meta.firstName === "Mona" && meta.firstNameAr === "منى" && (meta.lastNameAr ?? "").length === 60,
  );
  check(
    "Z12: a sign-up without an Arabic name (a direct GoTrue call) stores none — it is asked for on Account settings",
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { first_name: "Mona", last_name: "Hassan" } }).firstNameAr === null,
  );
  const signUp = exportedBody("app/[locale]/(auth)/actions.ts", "signUpAction");
  check("Z12: signUpAction sends first_name_ar / last_name_ar in the auth metadata", /first_name_ar:\s*firstNameAr/.test(signUp) && /last_name_ar:\s*lastNameAr/.test(signUp));
  check(
    "Z12: the account profile schema requires both names",
    !accountProfileSchema.safeParse({ firstName: "Mona", lastName: "Hassan", phone: "", preferredLocale: "en", locale: "en" }).success &&
      accountProfileSchema.safeParse({
        firstName: "Mona",
        lastName: "Hassan",
        firstNameAr: "منى",
        lastNameAr: "حسن",
        phone: "",
        preferredLocale: "en",
        locale: "en",
      }).success,
  );
  check("Z12: updateAccountProfile writes the Arabic name on the User row", /firstNameAr:\s*input\.firstNameAr/.test(profileWrite));
  for (const file of ["app/[locale]/(auth)/register/register-form.tsx", "app/[locale]/account/account-forms.tsx"]) {
    check(`Z12: ${file} types the name through NamePairFields`, /<NamePairFields\b/.test(code(file)));
  }
}
// ── Z13 (D-Z13): sign-up requires the account's phone ─────────────────────
{
  const signUp = exportedBody("app/[locale]/(auth)/actions.ts", "signUpAction");
  const base = { signupIntent: "STUDENT", firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن", email: "mona@example.com", password: "abcdefg1", confirmPassword: "abcdefg1", locale: "en", acceptTerms: "on" };
  const noPhone = signUpSchema.safeParse(base);
  const withPhone = signUpSchema.safeParse({ ...base, phone: "٠١٠١٢٣٤٥٦٧٨" });
  check(
    "Z13: the sign-up schema requires a phone (Egyptian mobile), normalized by lib/phone.ts",
    !noPhone.success &&
      !signUpSchema.safeParse({ ...base, phone: "12345" }).success &&
      withPhone.success && withPhone.data.phone === "+201012345678" &&
      inviteSignUpSchema.safeParse({ ...base, signupIntent: undefined, invite: "x".repeat(32), phone: "01012345678" }).success,
  );
  check(
    "Z13: signUpAction refuses a phone an account holds (phoneHasAccount) before Supabase is asked",
    /phoneHeldByAccount\(prisma, phone\)/.test(signUp) && /"phoneHasAccount"/.test(signUp) &&
      signUp.indexOf("phoneHeldByAccount") < signUp.indexOf("auth.signUp("),
  );
  check("Z13: signUpAction sends the phone in the auth metadata", /\bphone,\n/.test(signUp));
  check(
    "Z13: sign-up metadata's phone is normalized (anything else is dropped)",
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { phone: "0101 234 5678" } }).phone === "+201012345678" &&
      profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { phone: "not a phone" } }).phone === null,
  );
  const resolveBody = exportedBody("lib/auth/identity-link.ts", "resolveAppIdentity");
  check("Z13: a new account takes the sign-up's phone onto User.phone when no one holds it", /phone:\s*phoneTaken \? null : profile\.phone/.test(resolveBody));
  check(
    "Z13: phoneHeldByAccount counts only a person with a login (a branch's unlinked record is the link, not a refusal)",
    /authId/.test(exportedBody("lib/db/account.ts", "phoneHeldByAccount")),
  );
  check(
    "Z13: the register form has a required tel input named phone",
    /name="phone"[\s\S]{0,200}type="tel"[\s\S]{0,200}required/.test(code("app/[locale]/(auth)/register/register-form.tsx")),
  );
}
const intentReaders = sources.filter((file) => /\bsignupIntent\b/.test(code(file))).sort();
const NEVER_READ_INTENT = [
  "lib/auth/permissions.ts",
  "lib/auth/relations.ts",
  "lib/db/permissions.ts",
  "lib/db/scoped.ts",
  "lib/db/tenant-scope.ts",
];
check(
  "no permission, relation-resolution or scoping module reads signupIntent — it grants nothing and is checked by no permission",
  NEVER_READ_INTENT.every((file) => !intentReaders.includes(file)) && !intentReaders.some((file) => /\/actions\.ts$/.test(file) && file.includes("(center)")),
  intentReaders.join(", "),
);
check(
  "the only readers of signupIntent are sign-up, routing, onboarding display, the account study and subject gates, the student-account refusal and D-GO3-8",
  intentReaders.every((file) =>
    [
      "app/[locale]/(auth)/actions.ts",
      "app/[locale]/(auth)/register/intent-cards.tsx",
      "app/[locale]/(auth)/register/register-form.tsx",
      "app/[locale]/(auth)/select-center/page.tsx",
      "lib/auth/identity-link.ts",
      "lib/auth/onboarding.ts",
      "lib/auth/tenant.ts",
      "lib/db/account-link.ts", // GO3 (D-GO3-8, approved OLD -> NEW): see the next check
      "lib/db/account-study.ts",
      "lib/db/account.ts", // AA4 (T35, D-AA4-14): whether Account shows "My subject"; approved at AA13 (item 18)
      "lib/db/parents.ts",
      "lib/db/phone-questions.ts", // GO3 (D-GO3-8, approved OLD -> NEW): see the next check
      "lib/validation/auth.ts",
    ].includes(file),
  ),
  intentReaders.join(", "),
);
// GO3 (approved OLD -> NEW: "no linking code reads the sign-up answer"): only
// D-GO3-8 reads it, and only to hide the student question or skip a student's
// record. Every comparison with it is one of these three; the rest copies it.
const intentTests = (path: string) => (code(path).match(/[^\n]*signupIntent (?:===|!==)[^\n]*/g) ?? []).map((line) => line.trim());
check(
  "GO3: linking code compares the sign-up answer only to skip a student's record (email) or keep the answer with the login",
  intentTests("lib/db/account-link.ts").join("|") ===
    '...(contact.signupIntent === "PARENT" ? { studentProfiles: { none: {} } } : {}),|if (login.signupIntent === "PARENT") data.signupIntent = "PARENT";',
  intentTests("lib/db/account-link.ts").join(" | "),
);
check(
  "GO3: …and the phone questions only to hide the student ones, inside the one function that decides it",
  intentTests("lib/db/phone-questions.ts").length === 2 &&
    intentTests("lib/db/phone-questions.ts").every((line) => functionBody("lib/db/phone-questions.ts", "asksAboutStudents").includes(line)),
  intentTests("lib/db/phone-questions.ts").join(" | "),
);
const signUpAction = exportedBody("app/[locale]/(auth)/actions.ts", "signUpAction");
check(
  "signUpAction carries the intent in the auth metadata and writes no User row itself",
  /signup_intent:\s*signupIntent/.test(signUpAction) && !/prisma\.user\./.test(signUpAction),
);
check("the register form requires an intent (a required radio group)", /name="signupIntent"[\s\S]*required/.test(code("app/[locale]/(auth)/register/intent-cards.tsx")));

console.log("\nF4 - the account grade never reaches a branch record");
const study = code("lib/db/account-study.ts");
const setGrade = functionBody("lib/db/account-study.ts", "setAccountGrade");
check("setAccountGrade writes User.gradeId and User.educationSystemId (AA4) and nothing else", /user\.update(Many)?\(/.test(setGrade) && !/studentProfile|enrollment|payment/i.test(setGrade));
check(
  "the only branch write in account-study is the explicit, audited applyAccountGrade (student.grade.account), scoped by centerId",
  (study.match(/studentProfile\.(update|updateMany|create|delete)\w*\(/g) ?? []).length === 1 &&
    /"student\.grade\.account"/.test(study) && /centerId: input\.centerId/.test(study),
);
const ensure = functionBody("lib/db/reservations.ts", "ensureStudentProfile");
check(
  "ensureStudentProfile returns an existing profile untouched, and seeds only a new one from the account",
  ensure.indexOf("if (existing) return existing;") > 0 && ensure.indexOf("if (existing) return existing;") < ensure.indexOf("seedFromAccount("),
);
check("setting the account grade is a session-user action, never a form-supplied user id", !/userId/.test(code("app/[locale]/account/study-actions.ts").replace(/user\.id/g, "")));

console.log("\nF4 - promotion is a branch-record change only");
const promotion = code("lib/db/promotion.ts");
check(
  "lib/db/promotion.ts never writes an enrolment, class, session, payment, user or another table's grade",
  !/\b(enrollment|classGroup|session|payment|refund|settlement|user)\.(update|updateMany|create|createMany|delete|deleteMany|upsert)\(/.test(promotion),
);
check(
  "the batch, its items and the audit row are written on the same transaction as the grade change",
  /\$transaction\(async \(tx\)/.test(promotion) && /tx\.gradePromotionBatch\.create/.test(promotion) && /tx\.gradePromotionItem\.createMany/.test(promotion) && /writeAuditRow\(tx,/.test(promotion),
);
check("both audit actions exist: student.grade.promote and student.grade.promote.undo", /"student\.grade\.promote"/.test(promotion) && /"student\.grade\.promote\.undo"/.test(promotion));
const scopedModels = [...promotion.matchAll(/(?:studentProfile|gradePromotionBatch|enrollment)\.(?:findMany|findFirst|updateMany|groupBy)\(\{\s*where:\s*(\w+)/g)];
check(
  "every studentProfile / batch / enrolment query in promotion.ts is scopedWhere(centerId, ...), and each raw lock names the centre",
  scopedModels.length >= 5 && scopedModels.every((match) => match[1] === "scopedWhere") && (promotion.match(/"centerId" = \$\{centerId\}/g) ?? []).length >= 3,
  String(scopedModels.length),
);
const students = code("app/[locale]/(center)/students/actions.ts");
check(
  "confirm and undo are gated on student.promote and the old one-click promoteGradeAction is gone",
  /export async function confirmPromotionAction[\s\S]*?ctxCan\(ctx, "student\.promote"\)/.test(students) &&
    /export async function undoPromotionAction[\s\S]*?ctxCan\(ctx, "student\.promote"\)/.test(students) &&
    !/promoteGradeAction/.test(students),
);
check("the promote page is gated on student.promote", /requirePermission\(ctx, "student\.promote"\)/.test(code("app/[locale]/(center)/students/promote/page.tsx")));
check(
  "undo window: 14 days, open at exactly 14 days and closed a second later",
  PROMOTION_UNDO_DAYS === 14 &&
    isWithinUndoWindow(new Date(0), undoDeadline(new Date(0))) &&
    !isWithinUndoWindow(new Date(0), new Date(undoDeadline(new Date(0)).getTime() + 1000)),
);
// AA4 (D-AA4-1, D-AA4-8): one list of grades for every system, and the student's own system beside it.
{
  const row = (id: string, nameEn: string, active = true) => ({ id, nameAr: nameEn, nameEn, active });
  const picker = studyPickerData(
    "en",
    { grades: [row("g10", "Grade 10"), row("g9", "Grade 9"), row("g8", "Grade 8", false)], systems: [row("s2", "IGCSE"), row("s1", "American"), row("s3", "Old", false)] },
    { gradeId: null, educationSystemId: "s3" },
    "Off",
  );
  check(
    "the study picker guesses no 'next grade': grades keep the order they are given, systems are listed by name",
    !/next(Grade)?\b/i.test(code("lib/student-grade-options.ts")) &&
      picker.grades.map((option) => option.value).join() === "g10,g9" &&
      picker.systems.map((option) => option.value).join() === "s1,s2,s3",
  );
  check(
    "AA4: an entry the platform switched off is offered only to the student who already has it, and says so",
    picker.systems.find((option) => option.value === "s3")?.label === "Old · Off" && !picker.grades.some((option) => option.value === "g8"),
  );
  const study = { locale: "en", gradeId: "", educationSystemId: "" };
  const refused = studyDetailsSchema.safeParse({ ...study, signUp: "true" });
  const keys = refused.success ? [] : refused.error.issues.map((issue) => issue.message).sort();
  check("AA4: signing up as a student asks for the grade and the system — both required", keys.join() === "gradeRequired,systemRequired", keys.join());
  check("AA4: …while Account → Study details may leave either empty", studyDetailsSchema.safeParse(study).success);
  check("AA4: the sign-up page's study form says it is the sign-up one", /name="signUp"/.test(sources.filter((file) => /onboarding|study/.test(file)).map(code).join("\n")));
}
// ── AA4 (T35, D-AA4-14): a teacher's default subject ───────────────────────
{
  const metadata = (signup_intent: string) =>
    profileFromMetadata({ id: "x", email: "a@b.c", user_metadata: { first_name: "Mona", last_name: "Hassan", signup_intent, default_subject: "subject-1" } });
  check(
    "AA4: a default subject travels only with the TEACHER intent",
    metadata("TEACHER").defaultSubjectId === "subject-1" && metadata("STUDENT").defaultSubjectId === null && metadata("PARENT").defaultSubjectId === null,
  );
  const base = { firstName: "Mona", lastName: "Hassan", firstNameAr: "منى", lastNameAr: "حسن", phone: "01012345678", email: "a@b.co", password: "Passw0rd!x", confirmPassword: "Passw0rd!x", locale: "en", acceptTerms: "on" };
  const without = signUpSchema.safeParse({ ...base, signupIntent: "TEACHER" });
  const withOne = signUpSchema.safeParse({ ...base, signupIntent: "TEACHER", defaultSubjectId: "subject-1" });
  check("AA4: …and is optional at sign-up", without.success && without.data.defaultSubjectId === undefined && withOne.success && withOne.data.defaultSubjectId === "subject-1");
  check(
    "AA4: the id in the metadata is looked up in the catalog (active) before it is stored",
    /catalogSubject\.findFirst\(\{ where: \{ id: profile\.defaultSubjectId, active: true \}/.test(code("lib/auth/identity-link.ts")),
  );
  check(
    "AA4: changing it on Account acts as the session's user and writes only that column",
    /getCurrentUser\(\)/.test(code("app/[locale]/account/default-subject-actions.ts")) &&
      !/formData\.get\("userId"\)/.test(code("app/[locale]/account/default-subject-actions.ts")) &&
      !/membership|studentProfile|classGroup\.update/i.test(functionBody("lib/db/account.ts", "setDefaultSubject")),
  );
}

// ── Y18 (D-Y18): the school year's end and the account-grade change rule.
// Pure and static here; the same rules against real rows (refused with the
// list, an ended class not blocking, Move / Stay / Remind me later, the notice)
// are check:notifications' Y18 block.
console.log("\nY18 - the school year's end and the account-grade rule");
{
  const juneEnd = { month: 6, day: 30 };
  const at = (iso: string) => new Date(iso);
  check("a year end is both parts or neither, and a real day", isValidYearEnd(null, null) && isValidYearEnd(6, 30) && isValidYearEnd(2, 29) && !isValidYearEnd(6, null) && !isValidYearEnd(null, 30) && !isValidYearEnd(4, 31) && !isValidYearEnd(13, 1) && !isValidYearEnd(0, 1));
  check("no year end, no key", currentYearKey(null, at("2026-07-01T10:00:00Z")) === null && yearEndOf({ yearEndMonth: null, yearEndDay: null }) === null && yearEndOf({ yearEndMonth: 6, yearEndDay: null }) === null);
  check(
    "the key is this year from the year end itself (Cairo's day), last year before it",
    currentYearKey(juneEnd, at("2026-06-29T20:00:00Z")) === 2025 && // 23:00 on 29 June in Cairo
      currentYearKey(juneEnd, at("2026-06-29T21:30:00Z")) === 2026 && // 00:30 on 30 June in Cairo
      currentYearKey(juneEnd, at("2026-12-02T10:00:00Z")) === 2026 &&
      currentYearKey(juneEnd, at("2027-01-15T10:00:00Z")) === 2026,
  );
  check("29 February is the 28th in a year without one", yearEndDateKey({ month: 2, day: 29 }, 2027) === "2027-02-28" && yearEndDateKey({ month: 2, day: 29 }, 2028) === "2028-02-29");
  check("the label names the school year that ended", schoolYearLabel(2026) === "2025/26" && schoolYearLabel(2000) === "1999/00");

  const schoolYear = code("lib/db/school-year.ts");
  const blockers = functionBody("lib/db/school-year.ts", "gradeChangeBlockers");
  check(
    "the blockers are ACTIVE enrolments in active, not-ended classes of the current grade, one scoped read per profile",
    /scopedWhere\(profile\.centerId,/.test(blockers) && /status: "ACTIVE"/.test(blockers) && /classGroup: \{ active: true, gradeId, endDate: \{ gte: today \} \}/.test(blockers) &&
      /todayInTimezone\(centreTimeZone\(profile\.center\.settings\), now\)/.test(blockers) && /studentProfileId: profile\.id/.test(blockers),
  );
  check("the blockers read only the user's own active profiles", /userId,\s*active: true/.test(blockers));
  check(
    "setAccountGrade refuses with the list before it writes, and records CHANGED on the same transaction",
    setGrade.indexOf("gradeChangeBlockers(") > 0 && setGrade.indexOf("gradeChangeBlockers(") < setGrade.indexOf("$transaction") &&
      /error: "classesRunning", blockers/.test(setGrade) && /recordSelfGradeChange\(tx,/.test(setGrade),
  );
  const decide = functionBody("lib/db/school-year.ts", "recordYearDecision");
  check(
    "Move re-derives the prompt, refuses while classes run, and changes the account grade only from the prompt's grade",
    /pendingYearPrompt\(tx, userId, now\)/.test(decide) && /gradeChangeBlockers\(tx, userId, prompt\.fromGrade\.id, now\)/.test(decide) &&
      /user\.updateMany\(\{\s*where: \{ id: userId, gradeId: prompt\.fromGrade\.id \}/.test(decide) && !/studentProfile|enrollment\.(update|create|delete)/.test(decide),
  );
  check("nothing in the year-end module writes a branch record", !/studentProfile\.(update|create|delete)|enrollment\.(update|create|delete)/.test(schoolYear));
  const yearActions = code("app/[locale]/account/year-actions.ts");
  check(
    "Remind me later writes no row: only a cookie naming this sign-in",
    /YEAR_PROMPT_LATER_COOKIE/.test(yearActions) && /claims\.sessionId/.test(functionBody("app/[locale]/account/year-actions.ts", "remindYearLaterAction")) &&
      !/prisma\.|recordYearDecision/.test(functionBody("app/[locale]/account/year-actions.ts", "remindYearLaterAction")),
  );
  check("both year-end actions act as the session's user", (yearActions.match(/await getCurrentUser\(\)/g) ?? []).length === 2 && !/name="userId"|formData\.get\("userId"\)/.test(yearActions));
  const shell = code("app/[locale]/(student)/student-shell.tsx");
  check(
    "the dialog follows the rating pop-up: asked only when no rating is pending, and skipped while the cookie names this sign-in",
    /pendingRatings\.length === 0 \? await owedYearPrompt/.test(shell) && /later === \(claims\.sessionId \?\? YEAR_PROMPT_NO_SESSION\)/.test(shell) &&
      shell.indexOf("<RatingPopup") < shell.indexOf("<YearEndDialog"),
  );
  const dialog = code("app/[locale]/(student)/year-end-dialog.tsx");
  check("the dialog is answered, not dismissed: no close button, no outside or Escape dismissal", /showClose=\{false\}/.test(dialog) && /disablePointerDismissal/.test(dialog) && /onOpenChange=\{\(\) => undefined\}/.test(dialog));
  check("the parent portal shows nothing new", !/YearEnd|pendingYearPrompt|GRADE_YEAR_END/.test(sources.filter((file) => file.includes("(parent)")).map(code).join("\n")));
}

// ── W5 (D-W34): the experience list and the remembered one. The list against
// real rows is check:people's W5 block; this is what needs no database.
console.log("\nW5 - the role switcher's list and its cookie");
{
  const center = (id: string, organizationId: string): Center =>
    ({ id, organizationId, name: id, themeColor: "#2563eb", logoPath: null }) as unknown as Center;
  const relation = (id: string, organizationId: string, roles: CenterRelation["roles"]): CenterRelation => ({
    center: center(id, organizationId),
    memberships: [],
    studentProfile: null,
    roles,
  });
  const none = { relations: [], orgGroups: [], hasLinkedChild: false, isPlatformAdmin: false, organizationNames: new Map<string, string>() };
  const everything = buildExperiences({
    relations: [
      relation("b-1", "org-1", ["OWNER"]),
      relation("b-2", "org-1", ["OWNER", "TEACHER"]),
      relation("b-3", "org-2", ["RECEPTIONIST", "STUDENT"]),
    ],
    orgGroups: [{ organizationId: "org-1", organizationName: "Org One", organizationNameEn: null, branches: [center("b-1", "org-1"), center("b-2", "org-1")] }],
    hasLinkedChild: true,
    isPlatformAdmin: true,
    organizationNames: new Map([["org-1", "Org One"], ["org-2", "Org Two"]]),
  });
  check(
    "every kind is listed once, portals first, each organization's Whole Management above its branches, the platform last",
    everything.map((entry) => entry.key).join() === "student,teacher,parent,org:org-1,staff:b-1,staff:b-2,staff:b-3,admin",
    everything.map((entry) => entry.key).join(),
  );
  check("keys are unique", new Set(everything.map((entry) => entry.key)).size === everything.length);
  check(
    "every entry has a label, an icon and a real landing route with no query",
    everything.every((entry) => entry.label.roles.length > 0 && entry.icon && entry.href.startsWith("/") && !entry.href.includes("?")),
  );
  check(
    "a staff entry names its branch and role; the student and teacher roles held there stay in the portals",
    (() => {
      const row = everything.find((entry) => entry.key === "staff:b-3");
      return row?.label.place === "b-3" && row.label.roles.join() === "RECEPTIONIST" && row.centerId === "b-3";
    })(),
  );
  check(
    "a person holding nothing has no experience; one kind has one entry",
    buildExperiences(none).length === 0 && buildExperiences({ ...none, isPlatformAdmin: true }).map((entry) => entry.key).join() === "admin",
  );
  check(
    "two branches as a teacher are one experience; two as staff are two",
    buildExperiences({ ...none, relations: [relation("a", "o", ["TEACHER"]), relation("b", "o", ["TEACHER"])] }).length === 1 &&
      buildExperiences({ ...none, relations: [relation("a", "o", ["RECEPTIONIST"]), relation("b", "o", ["RECEPTIONIST"])] }).length === 2,
  );

  const staff = everything.find((entry) => entry.key === "staff:b-1")!;
  const student = everything.find((entry) => entry.key === "student")!;
  const stored = (value: unknown) => JSON.stringify(value);
  check("a written value parses back", parseLastExperience(stored(lastExperienceOf(staff)))?.centerId === "b-1" && parseLastExperience(stored(lastExperienceOf(student)))?.key === "student");
  check(
    "a value the app never wrote does not parse: not JSON, wrong shape, an extra field, too long",
    ["{", "null", "[]", stored({ centerId: "b-1" }), stored({ key: 7 }), stored({ key: "student", role: "OWNER" }), stored({ key: "x".repeat(300) })].every(
      (raw) => parseLastExperience(raw) === null,
    ),
  );
  const resolved = (raw: string | null) => resolveLastExperience(raw, everything);
  check("no cookie is neither an entry nor stale", resolved(null).entry === null && resolved(null).stale === false);
  check("a value naming a held entry resolves to it", resolved(stored(lastExperienceOf(staff))).entry?.key === "staff:b-1" && resolved(stored(lastExperienceOf(staff))).stale === false);
  check(
    "access lost: a value naming no current entry is ignored and marked stale",
    resolved(stored({ key: "staff:gone", centerId: "gone" })).entry === null && resolved(stored({ key: "staff:gone", centerId: "gone" })).stale === true,
  );
  check("tampered: garbage is ignored and marked stale", resolved("not json").entry === null && resolved("not json").stale === true);
  check(
    "tampered: a held key with another branch's centerId, or a centerId on a portal, is stale, never a selection",
    resolved(stored({ key: "staff:b-1", centerId: "b-2" })).stale === true && resolved(stored({ key: "student", centerId: "b-1" })).stale === true,
  );
  check("the admin key means nothing to an account that is no admin", resolveLastExperience(stored({ key: "admin" }), [student]).entry === null);

  // Who may read it: the hub and the two actions, and nothing a gate is built on.
  const readers = sources.filter((file) => /getLastExperienceCookie|LAST_EXPERIENCE_COOKIE|parseLastExperience|resolveLastExperience/.test(code(file))).sort();
  check(
    "the cookie is read only by its own module, the hub and the auth actions; no gate, tenant or permission module reads it",
    readers.join() === ["app/[locale]/(auth)/actions.ts", "app/[locale]/(auth)/select-center/page.tsx", "lib/auth/active-center.ts", "lib/auth/experiences.ts"].join(),
    readers.join(", "),
  );
  check(LAST_EXPERIENCE_COOKIE, LAST_EXPERIENCE_COOKIE === "kayedu_last_experience");
  const setter = functionBody("lib/auth/active-center.ts", "setLastExperienceCookie");
  check(
    "the cookie is httpOnly, sameSite lax, secure in production, 90 days",
    /httpOnly: true/.test(setter) && /sameSite: "lax"/.test(setter) && /secure: process\.env\.NODE_ENV === "production"/.test(setter) && /maxAge: LAST_EXPERIENCE_MAX_AGE/.test(setter) &&
      /LAST_EXPERIENCE_MAX_AGE = 60 \* 60 \* 24 \* 90/.test(code("lib/auth/active-center.ts")),
  );

  const switchAction = exportedBody("app/[locale]/(auth)/actions.ts", "switchExperienceAction");
  check(
    "a switch looks the key up in the current list before it writes anything",
    /await listExperiences\(user\.id\)\)\.find\(\(item\) => item\.key === parsed\.data\.key\)/.test(switchAction) &&
      switchAction.indexOf("listExperiences") < switchAction.indexOf("setActiveCenterId") &&
      switchAction.indexOf("listExperiences") < switchAction.indexOf("setLastExperienceCookie"),
  );
  check("a switch lands on the entry's route alone: no next, no query", /redirect\(\{ href: entry\.href, locale \}\)/.test(switchAction) && !/next|safeNextPath|searchParams/.test(switchAction));
  check(
    "a switch runs the existing selectors: kayedu_center for staff and Whole Management, All branches for the teacher portal (the row says so)",
    /if \(selection\) await setActiveCenterId\(selection\)/.test(switchAction) && /entry\.kind === "teacher"\) await setTeacherBranchId\(null\)/.test(switchAction),
  );
  check("a switch writes no audit row and checks no permission", !/writeAuditLog|ctxCan|requirePermission/.test(switchAction));
  check("a key that is no longer listed clears the cookie and goes to the hub", /if \(!entry\) \{\s*[^}]*clearLastExperienceCookie\(\)/.test(switchAction));
  check(
    "the action that clears decides against the current list",
    /resolveLastExperience\(await getLastExperienceCookie\(\), await listExperiences\(user\.id\)\)/.test(exportedBody("app/[locale]/(auth)/actions.ts", "forgetStaleExperienceAction")),
  );

  // One list: sign-in's landing, the hub and the switcher.
  const tenant = code("lib/auth/tenant.ts");
  check("sign-in's landing reads the same list", /experienceHomes[\s\S]{0,200}listExperiences\(user\.id\)/.test(tenant));
  const hub = code("app/[locale]/(auth)/select-center/page.tsx");
  check("the hub reads only listExperiences for its choices, and clears a stale value", /listExperiences\(user!\.id\)/.test(hub) && /resolveLastExperience\(/.test(hub) && /\{stale \? <ForgetStaleExperience \/> : null\}/.test(hub));
  check("the hub never redirects on the remembered value (D-W13)", !/redirect\(\{ href: lastUsed/.test(hub) && (hub.match(/\bredirect\(/g) ?? []).length === 2);
  check("the hub still goes straight in for one experience", /experiences\.length === 1 && switchMode !== "1"/.test(hub));

  // Every shell, and the switcher's own rules.
  for (const [file, current] of [
    ["app/[locale]/(center)/center-shell.tsx", /shellExperiences\(\s*ctx\.user\.id,\s*ctx\.rollupOrganizationId \? rollupExperienceKey\(ctx\.rollupOrganizationId\) : staffExperienceKey\(ctx\.center\.id\)/],
    ["app/[locale]/(teacher)/teacher-shell.ts", /shellExperiences\(session\.user\.id, "teacher"\)/],
    ["app/[locale]/(student)/student-shell.tsx", /shellExperiences\(session\.user\.id, "student"\)/],
    ["app/[locale]/(parent)/parent-shell.ts", /shellExperiences\(session\.user\.id, "parent"\)/],
    ["app/[locale]/(admin)/admin-shell.ts", /shellExperiences\(user\.id, "admin"\)/],
  ] as const) {
    const shell = code(file);
    const frames = shell.match(/\bprops:\s*\{/g)?.length ?? 0;
    const carrying = shell.match(/^\s*experiences,$/gm)?.length ?? 0;
    check(`${file}: every frame carries the switcher, current from its own gate`, current.test(shell) && frames > 0 && frames === carrying, `${carrying}/${frames}`);
  }
  check("AppShell and the hub shell render the switcher beside the user menu", /<ExperienceSwitcher\b[^\n]*\n\s*<UserMenu\b/.test(code("components/shell/app-shell.tsx")) && /<ExperienceSwitcher\b[^\n]*\n\s*<UserMenu\b/.test(code("components/shell/hub-shell.tsx")));
  check("one experience or none renders no switcher", /entries\.length <= 1\) return undefined/.test(code("components/shell/experience-switcher-data.ts")));
  const switcher = code("components/shell/experience-switcher.tsx");
  check("the switcher names no role; wording comes from messages", !/\b(owner|manager|receptionist|accountant|teacher|student|parent|admin)\b/i.test(switcher.replace(/^import .*$/gm, "")));
  check(
    "the switcher posts a key only, marks the current one with aria-current and text, and is a menu with the keyboard keys",
    /name="key"/.test(switcher) && !/NextPathInput|name="next"/.test(switcher) && /aria-current="true"/.test(switcher) && /t\("current"\)/.test(switcher) &&
      /role="menu"/.test(switcher) && /role="menuitem"/.test(switcher) && /ArrowDown/.test(switcher) && /popoverItemClass/.test(switcher),
  );
  check("the switcher is a full-width bottom sheet below sm", /inset-x-0 top-auto bottom-0/.test(switcher));
}

signUpAgreementCases(check);
contactLinkCases(check);
accountTabRuleCases(check);
homeScreenCases(check);
topicSwitchCases(check);
savedIsSeenCases(check);
smallChangeCases(check);

if (failures > 0) {
  console.error(`\n${failures} account check(s) failed.`);
  process.exit(1);
}
console.log("\nAll account checks passed.");
