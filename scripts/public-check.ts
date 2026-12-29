/**
 * Public Explore gate (F5) — static, no database:
 *
 *   npm run check:public
 *
 * Proves what a guest can and can't reach without an account:
 *   1. every `(public)` page (and the public components) reads only through
 *      `lib/db/public-catalog.ts` — no other data module, no direct Prisma;
 *   2. that module selects nothing a guest must never see: no phone, email,
 *      altPhone, parent* field, no StudentProfile / Enrollment / Payment field
 *      (an enrolment *count* only, inside `_count`, turned into a status), no
 *      `include`, and every read has an explicit `select`;
 *   3. what leaves the module carries no count — seats are a status;
 *   4. `?next=` refuses off-site values (`safeNextPath`), and a guest's Enrol
 *      goes to sign-in with the page as `next`;
 *   5. only ONBOARDING/ACTIVE/GRACE + `publicListing` branches are listed (BUG4), the logo route
 *      serves a guest only a listed branch's logo, and `noindex` is set while
 *      ALLOW_AUTO_CONFIRM_DEMO is;
 *   6. (Z14, D-Z14) `/kayedu` — What is KayEdu? — is static: no data module,
 *      no session, no request read (`dynamic = "error"`), its own metadata with
 *      the share image, and it is linked from the public header and footer, the
 *      sign-in and the sign-up pages.
 *
 * The behaviour against a database (unlisted / ONBOARDING / SUSPENDED /
 * ARCHIVED branches and inactive or ended classes hidden; the teacher page
 * exposing no count) is `check:student-portal`'s F5 block.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { FEW_SEATS_LEFT, seatStatus } from "../lib/capacity.ts";
import { noIndexDemo } from "../lib/auth/auth-config.ts";
import { appOrigin, appOriginProblem } from "../lib/app-origin.ts";
import { ROUTES, safeNextPath } from "../lib/routes.ts";
import { EXPLORE_BRANCH_PAGE_SIZE, EXPLORE_CLASS_PAGE_SIZE, PUBLIC_LIFECYCLE_STATES } from "../lib/db/public-catalog.ts";
import { listingSourceCases } from "./lib/bug4-cases.ts";
import { manifestCases } from "./lib/bug9-cases.ts";
import { plansAndContactCases } from "./lib/bug6-cases.ts";
import { legalPageCases } from "./lib/go1-cases.ts";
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

/** Comments blanked — a doc comment may *name* a field; code may not select it. */
function code(path: string): string {
  return read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function walk(dir: string): string[] {
  const absolute = join(ROOT, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute).flatMap((entry) => {
    const full = join(absolute, entry);
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    return statSync(full).isDirectory() ? walk(rel) : /\.tsx?$/.test(entry) ? [rel] : [];
  });
}

/** The `{ … }` argument of each `db.<model>.<method>(` call, braces matched. */
function callArguments(source: string, methods: string[]): { call: string; body: string }[] {
  const found: { call: string; body: string }[] = [];
  const pattern = new RegExp(`db\\.(\\w+)\\.(${methods.join("|")})\\(`, "g");
  for (const match of source.matchAll(pattern)) {
    const open = source.indexOf("{", match.index! + match[0].length);
    let depth = 0;
    let end = open;
    for (; end < source.length; end += 1) {
      if (source[end] === "{") depth += 1;
      if (source[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push({ call: `${match[1]}.${match[2]}`, body: source.slice(open, end + 1) });
  }
  return found;
}

console.log("check:public — public Explore (F5)\n");

// ── 1. Public pages read only through the public catalog ────────────────────
console.log("Public pages read only lib/db/public-catalog.ts");

// Z14 (D-Z14): the static What is KayEdu? page and its sections are public files too.
const LANDING_PAGE = "app/[locale]/(landing)/kayedu/page.tsx";
const LANDING_FILES = [...walk("app/[locale]/(landing)"), ...walk("components/landing")];
const PUBLIC_FILES = [...walk("app/[locale]/(public)"), ...walk("components/explore"), ...LANDING_FILES];
check("the public pages exist: the four Explore pages and /kayedu (Z14)", [
  LANDING_PAGE,
  "app/[locale]/(public)/explore/page.tsx",
  "app/[locale]/(public)/explore/[slug]/page.tsx",
  "app/[locale]/(public)/explore/[slug]/classes/[classId]/page.tsx",
  "app/[locale]/(public)/explore/[slug]/teachers/[teacherUserId]/page.tsx",
].every((page) => PUBLIC_FILES.includes(page)));

const ALLOWED_DB_IMPORTS = new Set(["@/lib/db/public-catalog", "@/lib/db/public-plans", "@/lib/db/client"]);
const badImports: string[] = [];
const directPrisma: string[] = [];
for (const file of PUBLIC_FILES) {
  const source = code(file);
  for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
    const target = match[1];
    if (/(^@\/lib\/db\/|lib\/db\/|^@prisma\/client$)/.test(target) && !ALLOWED_DB_IMPORTS.has(target)) {
      badImports.push(`${file} → ${target}`);
    }
  }
  if (/\bprisma\.\w+\.\w+\(/.test(source) || /\bprisma\.\$/.test(source)) directPrisma.push(file);
}
check("no (public) file imports another data module or @prisma/client", badImports.length === 0, badImports.join(", "));
check("no (public) file queries Prisma directly", directPrisma.length === 0, directPrisma.join(", "));

// ── 2. The module's selects are allowlists ──────────────────────────────────
console.log("\nlib/db/public-catalog.ts selects nothing private");

const CATALOG = code("lib/db/public-catalog.ts");

const FORBIDDEN_FIELDS = [
  /\bphone\b/i,
  /\bemail\b/i,
  /\baltPhone\b/,
  /\bcontactPhone\b/,
  /\bparent\w*/i,
  /\bstudentProfiles?\s*:/,
  /\bstudentId\s*:/,
  /\bstudentUserId\b/,
  /\bpayments?\s*:/,
  /\breservations?\s*:/,
  /\battendees\s*:/,
  /\b(priceSnapshot|centerShare\w*|teacherShare\w*|centerShareType|centerShareValue)\b/,
  /\bsessionRating\b/,
  /\bpermissionGrants?\b/,
  /\binclude\s*:/,
];
for (const pattern of FORBIDDEN_FIELDS) {
  check(`never names ${pattern.source}`, !pattern.test(CATALOG));
}

// `enrollments` appears only as the one count inside `_count`, filtered to
// ACTIVE, and is read once — straight into `seatStatus`, never returned.
const enrollmentMentions = CATALOG.match(/\benrollments?\b/g)?.length ?? 0;
const countForm = CATALOG.match(/_count:\s*\{\s*select:\s*\{\s*enrollments:\s*\{\s*where:\s*\{\s*status:\s*"ACTIVE"\s*\}\s*\}\s*\}\s*\}/g)?.length ?? 0;
const countRead = CATALOG.match(/seatStatus\(row\._count\.enrollments,/g)?.length ?? 0;
check(
  "enrollments is named only as one ACTIVE _count, read only into seatStatus",
  countForm === 1 && countRead === 1 && enrollmentMentions === 2,
  `${enrollmentMentions} mention(s), ${countForm} _count form(s), ${countRead} seatStatus read(s)`,
);
check("_count is used exactly once", (CATALOG.match(/_count\s*:/g)?.length ?? 0) === 1);

const reads = callArguments(CATALOG, ["findMany", "findFirst", "findUnique"]);
const unselected = reads.filter((read) => !/\bselect\s*:/.test(read.body)).map((read) => read.call);
check(`every read (${reads.length}) has an explicit select`, reads.length > 0 && unselected.length === 0, unselected.join(", "));

const models = new Set(
  [...CATALOG.matchAll(/db\.(\w+)\.(findMany|findFirst|findUnique|count|groupBy|aggregate)\(/g)].map((match) => match[1]),
);
// AA4 (D-AA4-16): Explore's System filter reads the global education systems; approved at AA13 (item 19).
const allowedModels = new Set(["center", "classGroup", "membership", "catalogSubject", "catalogGrade", "catalogEducationSystem"]);
check(
  "reads only center, classGroup, membership and the catalog",
  [...models].every((model) => allowedModels.has(model)),
  [...models].join(", "),
);
check("counts only branches (the pager), nothing else", [...CATALOG.matchAll(/db\.(\w+)\.count\(/g)].every((match) => match[1] === "center"));
check("no write of any kind", !/db\.\w+\.(create|update|upsert|delete)\w*\(/.test(CATALOG) && !/\$executeRaw|\$queryRaw/.test(CATALOG));

// Every class / teacher read is scoped to one branch (rule 1).
const classReads = callArguments(CATALOG, ["findMany", "findFirst"]).filter((read) =>
  ["classGroup.findMany", "classGroup.findFirst", "membership.findMany"].includes(read.call),
);
check(
  "every class and membership read goes through scopedWhere / publicClassWhere",
  classReads.length > 0 && classReads.every((read) => /scopedWhere\(|publicClassWhere\(/.test(read.body)),
);
check("membership reads are TEACHER only", callArguments(CATALOG, ["findMany"]).filter((read) => read.call === "membership.findMany").every((read) => /role:\s*TEACHER/.test(read.body)));

// ── 2b. The modules the catalog delegates to (Y16, D-Y16) ───────────────────
// Revisions and teacher profiles are read in their own allowlisted modules
// (`lib/db/revisions.ts`, `lib/db/teacher-profiles.ts`), which the public
// catalog calls; the pages still import only the catalog. The same rules hold
// there: explicit selects, no include, nothing private, nothing written but
// the teacher's own profile row.
console.log("\nlib/db/revisions.ts and lib/db/teacher-profiles.ts select nothing private");
const DELEGATES = ["lib/db/revisions.ts", "lib/db/teacher-profiles.ts"];
for (const file of DELEGATES) {
  const source = code(file);
  // A revision's price is `priceSnapshot` (the price shown); its cut is never read.
  const forbidden = FORBIDDEN_FIELDS.filter(
    (pattern) => !(file === "lib/db/revisions.ts" && pattern.source.includes("priceSnapshot")),
  );
  for (const pattern of forbidden) check(`${file} never names ${pattern.source}`, !pattern.test(source));
  if (file === "lib/db/revisions.ts") {
    check(
      "lib/db/revisions.ts names no cut, no share, no payment",
      !/\b(centerShare\w*|teacherShare\w*)\b/.test(source) && !/\bpayments?\s*:/.test(source),
    );
  }
  const delegateReads = callArguments(source, ["findMany", "findFirst", "findUnique"]);
  check(
    `${file}: every read (${delegateReads.length}) has an explicit select`,
    delegateReads.length > 0 && delegateReads.every((read) => /\bselect\s*:/.test(read.body)),
  );
}
check(
  "the catalog reads revisions and profiles only through those modules (it names no session or profile model)",
  !/db\.(session|teacherPublicProfile|user)\./.test(CATALOG) &&
    /from "\.\/revisions\.ts"/.test(CATALOG) &&
    /from "\.\/teacher-profiles\.ts"/.test(CATALOG),
);
check(
  "lib/db/revisions.ts leaves seats as a SeatStatus (bookingSeatStatus) — never a count",
  /seats:\s*SeatStatus/.test(code("lib/db/revisions.ts")) && /bookingSeatStatus\(/.test(code("lib/db/revisions.ts")),
);
check(
  "the only write in lib/db/teacher-profiles.ts is the teacher's own profile row",
  [...code("lib/db/teacher-profiles.ts").matchAll(/db\.(\w+)\.(create|update|upsert|delete)\w*\(/g)].every(
    (match) => match[1] === "teacherPublicProfile",
  ),
);

// ── 3. What leaves the module carries no count ──────────────────────────────
console.log("\nNo count leaves the module");

function typeBody(name: string): string {
  const start = CATALOG.indexOf(`export type ${name} = {`);
  if (start < 0) return "";
  return CATALOG.slice(start, CATALOG.indexOf("};", start));
}
for (const name of ["PublicBranch", "PublicClass", "PublicTeacher"]) {
  const body = typeBody(name);
  check(`${name} is exported`, body.length > 0);
  check(`${name} has no count, capacity, enrolled or seats-left field`, !/\b(count|_count|capacity|enrolled\w*|seatsLeft|remaining|ratingCount|ratings)\s*:/i.test(body));
}
check("PublicClass carries seats as a SeatStatus", /seats:\s*SeatStatus/.test(typeBody("PublicClass")));
check("ratings come only from the average-only teacherRatingAverages", /teacherRatingAverages/.test(CATALOG) && !/teacherRatingAverage\(/.test(CATALOG));

check("seatStatus: uncapped is open", seatStatus(500, 0) === "open");
check("seatStatus: more than FEW_SEATS_LEFT free is open", seatStatus(10 - FEW_SEATS_LEFT - 1, 10) === "open");
check(`seatStatus: ${FEW_SEATS_LEFT} or fewer free is few`, seatStatus(10 - FEW_SEATS_LEFT, 10) === "few" && seatStatus(9, 10) === "few");
check("seatStatus: at or over capacity is full", seatStatus(10, 10) === "full" && seatStatus(12, 10) === "full");
check("FEW_SEATS_LEFT is 3", FEW_SEATS_LEFT === 3);

// No public page or component renders a private field by name.
const renderLeaks = PUBLIC_FILES.filter((file) =>
  /\.(phone|email|altPhone|contactPhone|parent\w*|studentCode|_count)\b/.test(code(file)),
);
check("no public page or component reads a phone, email, parent, student or count field", renderLeaks.length === 0, renderLeaks.join(", "));

// ── 4. ?next= stays on this site ────────────────────────────────────────────
console.log("\n?next= refuses off-site values");

const OFF_SITE = [
  "//evil.com",
  "//evil.com/explore",
  "/\\evil.com",
  "https://evil.com",
  "http://evil.com/en/explore",
  "javascript:alert(1)",
  "evil.com/explore",
  "/%0d%0aLocation:%20https://evil.com".replace(/%0d%0a/, "\r\n"),
  "\t//evil.com",
  `/${"a".repeat(600)}`,
];
const leaks = OFF_SITE.filter((value) => safeNextPath(value) !== null);
check("safeNextPath refuses every off-site value", leaks.length === 0, leaks.map((value) => JSON.stringify(value)).join(", "));
check("safeNextPath keeps a class page as-is", safeNextPath("/explore/center-60/classes/abc-123") === "/explore/center-60/classes/abc-123");

const enrol = code("components/explore/enrol-action.tsx");
check("a guest's Enrol is sign-in with the page as next", /ROUTES\.login\}\?next=\$\{encodeURIComponent\(returnPath\)\}/.test(enrol));
check("a signed-in Enrol is the existing ReserveButton (reserveOrEnroll)", /<ReserveButton\b/.test(enrol));
check("login and sign-up still pass next through safeNextPath", (code("app/[locale]/(auth)/actions.ts").match(/safeNextPath\(next\)/g)?.length ?? 0) >= 2);

// ── 5. Listing, logos, robots, shell ────────────────────────────────────────
console.log("\nListing, logos, noindex, shell");

// BUG4 (note 22), OLD -> NEW 1 (given): ONBOARDING is hidden from Explore -> shown when the listing is on.
check("only ONBOARDING, ACTIVE and GRACE are listable", [...PUBLIC_LIFECYCLE_STATES].sort().join(",") === "ACTIVE,GRACE,ONBOARDING");
check("a listed branch also needs publicListing", /settings:\s*\{\s*is:\s*\{\s*publicListing:\s*true\s*\}\s*\}/.test(CATALOG));
// AA1 (D-AA1): the setup checklist never holds a branch back — its state and its own switch decide, nothing else.
check("Explore never reads the setup checklist or branch health", !/branch-health|CHECKLIST_ITEMS|setupIncomplete/.test(CATALOG));
check("a listed class is active, accepts new students and has not ended", /active:\s*true/.test(CATALOG) && /acceptsNewStudents:\s*true/.test(CATALOG) && /endDate:\s*\{\s*gte:\s*todayInTimezone\(/.test(CATALOG));
check("page sizes: branches 12, classes 20", EXPLORE_BRANCH_PAGE_SIZE === 12 && EXPLORE_CLASS_PAGE_SIZE === 20);

const logos = code("app/api/logos/[centerId]/route.ts");
check("logo route: a guest gets only a listed branch's logo", /publicBranchLogo\(/.test(logos) && /signedIn\s*\?\s*await centerLogoPath/.test(logos));
check("logo route: still refuses a path outside the centre", /isPathInCenter\(/.test(logos));

check("noIndexDemo is on only when ALLOW_AUTO_CONFIRM_DEMO=yes", noIndexDemo({ ALLOW_AUTO_CONFIRM_DEMO: "yes" }) && !noIndexDemo({}) && !noIndexDemo({ ALLOW_AUTO_CONFIRM_DEMO: "no" }));
const rootLayout = code("app/[locale]/layout.tsx");
check("the root layout sets robots noindex, nofollow under noIndexDemo", /noIndexDemo\(\)/.test(rootLayout) && /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/.test(rootLayout));

// Z1 (D-Z01): a malformed NEXT_PUBLIC_APP_URL failed every page's metadata on Vercel.
const origin = (value: string | undefined) => appOrigin({ NEXT_PUBLIC_APP_URL: value });
check(
  "appOrigin: a clean origin, a trailing slash, a bare host (read as https), unset and garbage — never a throw",
  origin("https://kayedu.example") === "https://kayedu.example" &&
    origin(" https://kayedu.example/ ") === "https://kayedu.example" &&
    origin("http://localhost:3000") === "http://localhost:3000" &&
    origin("kayedu-demo.vercel.app") === "https://kayedu-demo.vercel.app" &&
    origin(undefined) === null &&
    origin("") === null &&
    origin("ftp://kayedu.example") === null &&
    origin("https://") === null &&
    origin("http://exa mple.com") === null,
);
check(
  "appOriginProblem names a repaired or ignored value, and nothing for a clean or unset one",
  appOriginProblem({ NEXT_PUBLIC_APP_URL: "kayedu-demo.vercel.app" }) !== null &&
    appOriginProblem({ NEXT_PUBLIC_APP_URL: "ftp://x" }) !== null &&
    appOriginProblem({ NEXT_PUBLIC_APP_URL: "https://kayedu.example" }) === null &&
    appOriginProblem({}) === null,
);
const appUrlReaders = [...walk("app"), ...walk("lib"), ...walk("components"), "proxy.ts", "instrumentation.ts"]
  .filter((file) => /process\.env\.NEXT_PUBLIC_APP_URL|env\.NEXT_PUBLIC_APP_URL/.test(code(file)))
  .sort();
check(
  "NEXT_PUBLIC_APP_URL is read only through lib/app-origin.ts (and the start-up guard's unset warning)",
  appUrlReaders.join() === ["lib/app-origin.ts", "lib/auth/production-guard.ts"].join(),
  appUrlReaders.join(", "),
);
check("the root layout's metadataBase comes from appOrigin()", /const origin = appOrigin\(\)/.test(rootLayout) && !/new URL\(process\.env/.test(rootLayout));

const pages = PUBLIC_FILES.filter((file) => file.endsWith("/page.tsx"));
const untitled = pages.filter((page) => !/export async function generateMetadata/.test(read(page)));
check("every public page sets its own metadata title", untitled.length === 0, untitled.join(", "));

const shell = code("components/explore/public-shell.tsx");
check("the public shell has the KayEdu logo, Explore, the language toggle and the auth links", ["<KayEduLogo", "<LocaleToggle", "ROUTES.explore", "ROUTES.login", "ROUTES.register"].every((token) => shell.includes(token)));
check("the public header and footer link What is KayEdu? (Z14)", shell.includes("ROUTES.kayedu") && code("components/explore/public-footer.tsx").includes("ROUTES.kayedu") && /<PublicFooter\b/.test(shell));
check("a signed-out visitor to / lands on Explore", /if \(!identity\) redirect\(\{ href: ROUTES\.explore, locale \}\)/.test(code("app/[locale]/page.tsx")));

const discover = code("app/[locale]/(student)/student/discover/page.tsx");
const discoverClass = code("app/[locale]/(student)/student/discover/[centerId]/[classId]/page.tsx");
// Y15 (D-Y15): the page renders its cards through DiscoverCardGrid, which renders the shared ClassCard.
const discoverGrid = code("app/[locale]/(student)/student/discover/discover-card-grid.tsx");
check(
  "Discover reuses the shared ClassCard and ClassDetail (no fork)",
  (/<ClassCard\b/.test(discover) || (/<DiscoverCardGrid\b/.test(discover) && /<ClassCard\b/.test(discoverGrid))) &&
    /from "@\/components\/explore\/class-card"/.test(discoverGrid) &&
    /<ClassDetail\b/.test(discoverClass),
);

// ── 5b. What is KayEdu? (Z14, D-Z14) ──────────────────────────────────────
console.log("\nWhat is KayEdu? (/kayedu) is static and linked");

const landing = code(LANDING_PAGE);
check("ROUTES.kayedu is /kayedu", ROUTES.kayedu === "/kayedu");
check("the page is prerendered: dynamic = \"error\" and setRequestLocale", /export const dynamic = "error"/.test(landing) && /setRequestLocale\(locale\)/.test(landing));
check("the root layout sets the request locale from the URL (what lets a page be static)", /setRequestLocale\(locale\)/.test(rootLayout));
// D-SUB-1: the prices KayEdu's admin sets are the one thing these pages read.
const landingReads = LANDING_FILES.filter((file) =>
  /from "(@\/lib\/(db(?!\/public-plans")|auth|supabase|notifications)\/[^"]*|next\/headers|@prisma\/client)"/.test(code(file)) ||
  /\b(getCurrentUser|getAppIdentity|getAuthUser|getTenantContext|cookies|headers)\(/.test(code(file)),
);
check("no /kayedu file reads a session, cookies, headers or any data but the public prices", landingReads.length === 0, landingReads.join(", "));
const publicPlansSource = code("lib/db/public-plans.ts");
check("SUB: the public prices are read by one function that reads the prices only", /loadPlans\(/.test(publicPlansSource) && !/\.(findMany|findFirst|findUnique|count|aggregate)\(/.test(publicPlansSource));
check(
  "SUB: /kayedu and /contact are made again when a price is saved, and every few minutes",
  [LANDING_PAGE, "app/[locale]/(landing)/contact/page.tsx"].every((page) => /export const revalidate = \d+/.test(code(page)) && /await publicPlans\(\)|publicPlans\(\)\]/.test(code(page))) &&
    /\[ROUTES\.kayedu, ROUTES\.contact\]/.test(code("app/[locale]/(admin)/admin/billing/actions.ts")),
);
const signedInRoute = code("app/api/signed-in/route.ts");
check(
  "SUB: a page made once for everyone asks the browser whether it is signed in, and the answer is yes or no only",
  /<SessionSwitch\b/.test(code("components/explore/public-shell.tsx")) && /json\(\{ signedIn: Boolean\(/.test(signedInRoute) && /no-store/.test(signedInRoute) && !/prisma|\bid\b|email|phone|name/i.test(signedInRoute.replace(/import .*/g, "")),
);
check(
  "SUB: the public header, the top of What is KayEdu and the sign-up page lead straight to the plans",
  /ROUTES\.plans\b/.test(code("components/explore/public-shell.tsx")) && /ROUTES\.plans\b/.test(code("components/landing/landing-sections.tsx")) && /<PlansLinks\b/.test(code("app/[locale]/(auth)/register/page.tsx")) &&
    ["center", "premium"].every((audience) => code("components/shared/plans-links.tsx").includes(`ROUTES.plansOf("${audience}")`)) && /id=\{`plans-\$\{audience\}`\}/.test(code("components/landing/plans-section.tsx")),
);
check("SUB: the public footer does not repeat Create account", !/ROUTES\.register/.test(code("components/explore/public-footer.tsx")));
check("the page renders the public shell without a session (signedIn={null})", /<PublicShell signedIn=\{null\}/.test(landing));
check(
  "its metadata has a title, a description and the share image",
  /title:\s*\{\s*absolute:/.test(landing) && /description:\s*t\("description"\)/.test(landing) && /images:\s*\[\{\s*url:\s*"\/opengraph-image\.png"/.test(landing),
);
check("robots is left to the root layout (noindex while the demo flag is set)", !/robots\s*:/.test(landing));
check(
  "sign-in and sign-up link What is KayEdu?",
  ["app/[locale]/(auth)/login/page.tsx", "app/[locale]/(auth)/register/page.tsx"].every((page) => /<AboutKayEduLink\b/.test(code(page))) &&
    code("components/shared/about-kayedu-link.tsx").includes("ROUTES.kayedu"),
);

// ── 6. Images (U9) ───────────────────────────────────────────────────────────
console.log("\nClass and teacher images");

// The allowlist gains exactly one thing: the card's image path (a signing route, never a key).
check("PublicClass carries imageUrl as a signing-route path", /imageUrl:\s*string\s*\|\s*null/.test(typeBody("PublicClass")));
check("PublicClass, PublicTeacher and PublicBranch expose no storage key", ["PublicClass", "PublicTeacher", "PublicBranch"].every((name) => !/\b(coverKey|photoKey|logoPath)\b/.test(typeBody(name))));
check("the teacher page's photo is a separate read, so PublicTeacher keeps its F5 shape", /export async function publicTeacherPhotoUrl/.test(CATALOG) && !/photoUrl/.test(typeBody("PublicTeacher")));
check("a guest's image lookup requires a listed branch and a listed class", /export async function publicClassImage[\s\S]*?publicBranchWhere\(\{ id: centerId \}\)[\s\S]*?publicClassWhere\(branch, now, \{ id: classId \}\)/.test(CATALOG));
check("a guest's teacher photo needs a listed class there, or is the one on the teacher's own public profile (static)", /export async function publicTeacherPhotoKey[\s\S]*?publicClassWhere\(branch, now, \{ teacherId: teacherUserId \}\)/.test(CATALOG));

const classImages = code("app/api/class-images/[centerId]/[classId]/route.ts");
const teacherPhotos = code("app/api/teacher-photos/[centerId]/[teacherUserId]/route.ts");
check("class-image route: a guest goes through publicClassImage, a signed-in user through the accessible-centre lookup, and the key is re-checked against the centre", /publicClassImage\(/.test(classImages) && /accessibleCenterId\(/.test(classImages) && /isPathInCenter\(/.test(classImages));
check("teacher-photo route: a guest goes through publicTeacherPhotoKey and the key is re-checked against the centre", /publicTeacherPhotoKey\(/.test(teacherPhotos) && /isPathInCenter\(/.test(teacherPhotos));
check("both routes cache a guest's copy only briefly", /public, max-age=300, s-maxage=300/.test(classImages) && /public, max-age=300, s-maxage=300/.test(teacherPhotos));

legalPageCases(check);
plansAndContactCases(check);
listingSourceCases(check);
manifestCases(check);

console.log(failures === 0 ? "\nAll public checks passed." : `\n${failures} public check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
