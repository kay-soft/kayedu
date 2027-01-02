/**
 * Design-pass check — the R10a gate (docs/03-build-order.md R10a,
 * docs/04-design-system.md §5 "Language toggle" / "Page header" / "Filter row").
 *
 * Run with:  npm run check:design
 *
 * CLAUDE.md rule 1 forbids browser testing, so — like `check:rtl` — this
 * statically enforces the mechanisms the presentation pass put in place so
 * they cannot quietly regress:
 *
 *   1. There is exactly one locale switch (`LocaleToggle`), it carries the
 *      query string across, and it is rendered by every shell and the auth
 *      layout. No second locale-switching component or `Link locale=` exists.
 *   2. No nav item is `disabled`, and the "Soon" row is gone from the shell.
 *   3. No native `<select>` in `app/` or `components/` (the shadcn/Base UI
 *      `Select` is the product's one dropdown).
 *   4. No hardcoded hex colour, and no arbitrary or palette-scale colour
 *      class, in `app/` or `components/` — apart from a short, justified
 *      allowlist below. Colour comes from the tokens in `app/globals.css`.
 *   5. KPI cards carry no accent colour (semantic colours are for status
 *      only), and the dashboard does not reintroduce one.
 *   6. Every page is covered by `docs/06-design-pass-survey.md`, and every
 *      page that is not an auth/print/redirect screen opens with
 *      `PageHeader` (directly, or through its route group's layout).
 *   7. The sidebar, the header and the branch switcher all take the centre's
 *      name from the same `brand.name`, so the avatar initial cannot drift
 *      from the label beside it.
 *
 *   8. (R10b) The initials rule: the first letter of the displayed name, no
 *      leading-word skipping, Arabic and Latin — asserted by running
 *      `lib/initials.ts`, not by reading it.
 *   9. (R10b) The four detail pages open with `PageHeader` and lay out with
 *      `DetailLayout`; their verbs are one `ActionBar`; the student and teacher
 *      Delete lives in `DeleteRecordCard`, not in the edit form.
 *  10. (R10b) The Add student / Add teacher dialogs are the shared
 *      `DialogShell` with `FormSection`s (mounted by `DialogLauncher`), keep
 *      what was typed on a refused submit, and put the duplicate-match panel
 *      under the phone field.
 *
 * 12. (T4) URL state is soft: no GET filter form outside the shared
 *      interceptor (`UrlFilterForm`; Reception's scan field is the one
 *      allow-listed hard submit), every pager/tab link is a `SoftLink`, every
 *      list/report page marks its results with `ResultsRegion`, and the merge
 *      that turns a submitted form into the next query string is asserted by
 *      running it (`lib/ui/url-filter-params.ts`).
 *
 * 13. (T6) Whole Management is analytics-only: every `"use server"` file
 *      under `(center)` calls `requireBranchScope` straight after each
 *      `getTenantContext(` (an allowlist, with a reason per entry, is the only
 *      way out); every centre page — and every centre print page — except
 *      Analytics returns `PickBranchScreen` straight after its context (the
 *      Dashboard redirects to Analytics); the T1 `RollupNotice` is gone; and
 *      the guard itself is asserted by running it (`lib/auth/branch-scope.ts`).
 *
 * 14. (E1) A `"use server"` file exports only async functions (and types). Next
 *      turns each export into a server-action reference and throws on any
 *      other value — a constant, an object, an initial form state — and the
 *      failing page then shows "This screen didn't load". Such values live in
 *      a normal module (`lib/validation/*`, `action-state.ts`).
 *
 * Pure static analysis — no database needed. (The "no change under prisma/,
 * lib/db/, lib/money.ts, lib/auth/" constraint is reported with
 * `git diff --stat` in the R10a summary rather than gated here.)
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";

import { PICK_BRANCH, isPickBranch, requireBranchScope } from "../lib/auth/branch-scope.ts";
import { brandColors, contrast, readableOn } from "../lib/brand-color.ts";
import { WORKSPACE_COLORS } from "../lib/workspace-colors.ts";
import {
  DRAFT_PREFIX,
  RESTORE_MARKER,
  RESTORE_MARKER_MS,
  changedFields,
  draftKey,
  mayStore,
  pathWithoutLocale,
  readDraft,
  removeAllDrafts,
  takeRestoreMarker,
  writeDraft,
  writeRestoreMarker,
  type DraftStorage,
} from "../lib/client/draft-store.ts";
import { ERROR_BOUNDARIES } from "../lib/error-boundaries.ts";
import { centerInitial, nameInitial, personInitials } from "../lib/initials.ts";
import { THEME_COOKIE, THEME_SCRIPT, parseTheme, themeFromCookies } from "../lib/theme.ts";
import { EMPTY_TRAIL, backStep, nextTrail, type Visit } from "../lib/ui/nav-trail.ts";
import { mergeFilterParams } from "../lib/ui/url-filter-params.ts";
import { readSource } from "./lib/source.ts";
import { findSenders, type Sender } from "./lib/up1-feedback-scan.ts";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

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

function norm(path: string): string {
  return path.replace(/\\/g, "/");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Every `.tsx`/`.ts` source file under `app/` and `components/`, repo-relative. */
function uiFiles(): string[] {
  return [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components"))]
    .filter((file) => /\.(tsx|ts)$/.test(file))
    .map((file) => norm(relative(ROOT, file)));
}

/** Source with block and line comments blanked, so prose is never matched. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, lead) => lead + " ".repeat(m.length - lead.length));
}

const FILES = uiFiles();

// ── Y4. Density (docs/04 §15) ───────────────────────────────────────────────

function checkDensity() {
  const shell = stripComments(read("components/shared/dialog-shell.tsx"));
  const dialog = stripComments(read("components/ui/dialog.tsx"));
  const css = read("app/globals.css");

  check(
    "DialogShell has three widths: narrow 32rem, default 42rem, wide 56rem",
    /size === "narrow"[\s\S]*sm:max-w-lg/.test(shell) &&
      /size === "default" && "sm:max-w-2xl"/.test(shell) &&
      /size === "wide" && "sm:max-w-4xl"/.test(shell),
  );
  check("DialogShell's default width is the 42rem one", /size = "default"/.test(shell));
  check(
    "Dialog bands use a 16px gutter at every width (no sm:px-6) and the body is a container",
    !/sm:px-6/.test(dialog) && /@container flex-1 p-4/.test(dialog),
  );
  check(
    "The compact (40px from md) control variant exists and the dialog popup opts in",
    /@custom-variant dense/.test(css) && /"dense fixed inset-0/.test(dialog),
  );
  check(
    "Every form control carries md:dense:h-10 beside its 44px height",
    [
      "components/ui/input.tsx",
      "components/ui/select.tsx",
      "components/ui/combobox.tsx",
      "components/ui/date-picker.tsx",
      "components/ui/time-picker.tsx",
      "components/ui/button.tsx",
      "components/shared/submit-button.tsx",
      "components/shared/link-button.tsx",
    ].every((file) => /h-11[^"`]*md:dense:h-10|md:dense:h-10[^"`]*h-11|size-11 md:dense:size-10/.test(read(file))),
  );

  // Wide (56rem) is for the class forms, and the two list-heavy dialogs that
  // show a class or a file row per card: Copy to next term (AA5) and Import
  // from Excel (AA9) — docs/04 §11.15 and §15.
  const wideUsers = FILES.filter((file) => /size="wide"/.test(stripComments(read(file))));
  const allowedWide = [
    "classes/class-form.tsx",
    "classes/[id]/class-profile-form.tsx",
    "classes/copy-to-term-dialog.tsx",
    "components/center/people-import-dialog.tsx",
  ];
  check(
    'size="wide" is used only by the class forms, Copy to next term and Import from Excel',
    wideUsers.every((file) => allowedWide.some((allowed) => norm(file).endsWith(allowed))),
    wideUsers.join(", "),
  );

  // A dialog's sections sit in a grid that follows the dialog's width, not the screen's.
  check(
    "DialogSections and FieldGrid lay out by container width (no lg:/sm: columns)",
    /@3xl:grid-cols-2/.test(shell) && !/lg:grid-cols-2/.test(shell) && /@sm:grid-cols-2/.test(read("components/shared/field.tsx")),
  );

  // Y23 (D-Y23): the sweep's own rules.
  check(
    "The Settings pages are a dense surface (the layout's content wrapper opts in)",
    /className="dense min-w-0">\{children\}/.test(stripComments(read("app/[locale]/(center)/settings/layout.tsx"))),
  );
  const general = stripComments(read("app/[locale]/(center)/settings/general-form.tsx"));
  check(
    "General settings: cards two across by the form's own width (@3xl, CSS columns since Z15), fields paired by the card's (@md) — no viewport sm: pairs",
    /@container flex flex-col gap-6/.test(general) &&
      /@3xl:columns-2/.test(general) &&
      /@md:grid-cols-2/.test(general) &&
      !/\bsm:grid-cols-2/.test(general),
  );
}

// ── Z15. Layout fixes (D-Z15, docs/04 §15 "The roster card") ────────────────

function checkLayoutZ15() {
  console.log("\nLayout fixes (Z15)");
  const layout = stripComments(read("components/shared/detail-layout.tsx"));
  check(
    "DetailLayout has no sticky side column (it clipped the cards: Card is overflow-hidden and shrinks in a capped flex column) and offers a full-width top row",
    !/stickySide|max-h-\[calc\(100dvh/.test(layout) && /\btop\?: ReactNode/.test(layout),
  );
  check(
    "No page asks for a sticky side column",
    FILES.every((file) => !/\bstickySide\b/.test(stripComments(read(file)))),
  );

  const roster = stripComments(read("app/[locale]/(center)/sessions/[id]/session-roster.tsx"));
  check(
    "The session roster is a card grid: 1 column, 2 from md, 3 from xl, 4 from 2xl (Z17)",
    /grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4/.test(roster) && /data-roster-row/.test(roster),
  );
  check(
    "A roster card: the name on one line (truncate) with the full name in its tooltip, and a Find on this roster box",
    /title=\{row\.name\}/.test(roster) && /\btruncate\b/.test(roster) && /t\("findLabel"\)/.test(roster),
  );
  check(
    "A roster card's actions are Check in (unmarked) or a menu (Popover) — no inline attendance control, no inline payment form",
    /<Popover\b/.test(roster) &&
      !/<AttendanceControl\b/.test(roster) &&
      /<DialogShell[\s\S]*paymentFormAction/.test(roster) &&
      /<DialogShell[\s\S]*voidFormAction/.test(roster) &&
      /<DialogShell[\s\S]*refundFormAction/.test(roster),
  );
  const sessionPage = stripComments(read("app/[locale]/(center)/sessions/[id]/page.tsx"));
  check("The session page puts the roster in the layout's full-width top row", /<DetailLayout[\s\S]*top=\{\s*<SessionCheckInProvider/.test(sessionPage));

  const classRoster = stripComments(read("app/[locale]/(center)/classes/[id]/class-roster.tsx"));
  check(
    "The class roster lists are card grids that follow the card's width (container query)",
    /@container flex flex-col gap-6/.test(classRoster) && /@xl:grid-cols-2 @4xl:grid-cols-3/.test(classRoster),
  );
  const classPage = stripComments(read("app/[locale]/(center)/classes/[id]/page.tsx"));
  check("The class page's roster is a full-width row under the columns (below=)", /below=\{\s*<DetailCard title=\{t\("roster\.title"\)\}/.test(classPage));

  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read(`messages/${locale}.json`)) as { Sessions: { roster: Record<string, string> } };
    check(
      `Sessions.roster has the Z15 keys in ${locale}`,
      ["actionsFor", "unpaid", "findLabel", "findPlaceholder", "findCount", "noMatches"].every((key) => typeof messages.Sessions.roster[key] === "string"),
    );
  }

  // Settings and profile pages: cards flow in columns (no grid rows of unequal cards leaving blank blocks).
  const account = stripComments(read("app/[locale]/account/page.tsx"));
  check(
    "Account: the small sections are two explicit columns from lg (no CSS-column balancing gaps)",
    /flex flex-col gap-6 lg:flex-row lg:items-start/.test(account) && !/columns-\d/.test(account),
  );
  const adminBranch = stripComments(read("app/[locale]/(admin)/admin/centers/[id]/page.tsx"));
  check("The admin branch page's six forms flow in two columns from xl", /xl:columns-2/.test(adminBranch));
  const teacherProfile = stripComments(read("app/[locale]/(teacher)/teacher/profile/page.tsx"));
  const publicProfile = stripComments(read("app/[locale]/(teacher)/teacher/profile/public-profile-form.tsx"));
  check(
    "The teacher Profile: full-width sections, the public profile form splits by its card's width",
    !/xl:grid-cols-2/.test(teacherProfile) && /@3xl:grid-cols-2/.test(publicProfile),
  );
}

// ── Z16. Motion and phone density (D-Z16, docs/04 §4 "Motion", §15 "Phones") ─

/**
 * Pages that still bypass a shared motion component or token — Z16 changed the
 * shared components only (D-Z16 item 5); Z17's page sweep moves each of these
 * onto `Spinner` / `transition-ui` and empties this list. A file leaves the
 * list the moment it is clean (the check fails on a listed file that no longer
 * offends, so the list cannot rot).
 *
 * Z17 (D-Z17): emptied — the four own spinners are `Spinner`, the three
 * untokened transitions `transition-ui` / `transition-ui-fast`. Kept as the
 * mechanism: a file is listed here only with a recorded reason.
 */
const Z17_MOTION_BYPASSES: Record<string, string> = {};

/** What a UI file may not write: a raw duration, delay or curve, an untokened transition, a spinner of its own. */
const RAW_MOTION: [RegExp, string][] = [
  [/\bduration-(?:\d|\[\d)/, "a raw Tailwind duration (use duration-(--motion-*))"],
  [/\bdelay-(?:\d|\[\d)/, "a raw Tailwind delay"],
  [/(?<![\w(-])ease-(?:in|out|in-out|linear)\b(?!-)/, "a built-in easing (use ease-(--ease-*))"],
  [/\btransition-all\b/, "transition-all"],
  [/\btransition-(?:colors|opacity|transform|shadow)\b/, "an untokened transition (use transition-ui / transition-ui-fast)"],
  [/\btransition-\[/, "an untokened transition-[…] (give it duration-(--motion-*) on the same line)"],
  [/\b(?:animationDelay|animationDuration|transitionDuration|transitionDelay)\s*:/, "a duration or delay in a style prop"],
  [/\[(?:animation|transition)(?:-duration|-delay)?:[^\]]*\d+m?s/, "an arbitrary raw duration"],
  [/\banimate-spin\b/, "a spinner of its own (use <Spinner />)"],
];

/** A token duration on the same line makes a named transition (`transition-opacity`, `transition-[width]`) tokened. */
const TOKEN_DURATION = /duration-(?:\(--motion-|\[var\(--motion-)/;

function checkMotion() {
  console.log("\nMotion and phone density (Z16)");
  const css = stripComments(read("app/globals.css"));
  // AA3: the light block is `:root, .theme-light`.
  const rootAt = css.search(/:root,\s*\.theme-light\s*\{/);
  const root = css.slice(rootAt, css.indexOf("}", rootAt));

  // 1. The tokens, with the decided values.
  const token = (name: string) => root.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim();
  check(
    "Durations are tokens: instant 100ms, quick 150ms, base 200ms, slow 300ms (and the pending delay 300ms, the stagger 30ms)",
    token("motion-instant") === "100ms" &&
      token("motion-quick") === "150ms" &&
      token("motion-base") === "200ms" &&
      token("motion-slow") === "300ms" &&
      token("motion-pending-delay") === "300ms" &&
      token("motion-stagger") === "30ms" &&
      !/--motion-fast\b/.test(css),
  );
  check(
    "Easings are tokens: ease-out (entering), ease-in (leaving), ease-spring (an overshoot for feedback)",
    /^cubic-bezier\(/.test(token("ease-out") ?? "") &&
      /^cubic-bezier\(/.test(token("ease-in") ?? "") &&
      /^cubic-bezier\(0\.\d+,\s*1\.\d+/.test(token("ease-spring") ?? ""),
  );
  check(
    "Distances, the press scale and the elevation scale are tokens",
    ["motion-distance-xs", "motion-distance-sm", "motion-distance-md", "motion-distance-lg", "motion-press-scale", "motion-pop-scale"].every((name) => token(name)) &&
      token("motion-press-scale") === "0.96" &&
      ["elevation-1", "elevation-2", "elevation-3", "elevation-4"].every((name) => token(name)),
  );
  const tokenMs = [...root.matchAll(/--motion-[\w-]+:\s*(\d+)ms/g)].map((match) => Number(match[1]));
  check("No motion token is longer than 400ms", tokenMs.length > 0 && tokenMs.every((ms) => ms <= 400), tokenMs.join(", "));
  const outsideRoot = css.replace(root, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const rawMs = [...outsideRoot.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)m?s\b/g)].map((match) => match[0]).filter((value) => value !== "0.01ms");
  check("globals.css writes no raw duration outside the tokens (only the reduced-motion 0.01ms)", rawMs.length === 0, rawMs.join(", "));
  const theme = css.slice(css.indexOf("@theme inline {"), css.indexOf("}", css.indexOf("@theme inline {")));
  for (const [shadow, level] of [["card", 1], ["card-hover", 2], ["popover", 3], ["dialog", 4]] as const) {
    check(`shadow-${shadow} is elevation ${level} (a theme shadow, so it composes with a ring)`, theme.includes(`--shadow-${shadow}: var(--elevation-${level});`));
  }
  check("No shadow is a hand-written @utility (it would replace a ring rather than compose with it)", !/@utility shadow-/.test(css));

  // 2. Reduced motion.
  check(
    "The global reduced-motion rule stands (every animation and transition ~0, smooth scrolling off)",
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation-duration: 0\.01ms !important[\s\S]*?transition-duration: 0\.01ms !important/.test(css),
  );
  const utilityBody = (name: string) => {
    const start = css.indexOf(`@utility ${name} {`);
    if (start < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
    }
    return "";
  };
  for (const name of ["pressable", "hover-lift", "stagger-in", "pulse-success", "reveal-rise", "reveal-on-scroll"]) {
    const body = utilityBody(name);
    check(
      `@utility ${name} moves only under prefers-reduced-motion: no-preference`,
      body !== "" && /prefers-reduced-motion: no-preference/.test(body) && !/\b(?:scale|translate|animation):/.test(body.split("@media")[0]),
    );
  }
  const float = utilityBody("motion-float");
  check(
    "@utility motion-float fades everywhere and moves (scale, translate) only under no-preference",
    /opacity: 0/.test(float.split("@media")[0]) && !/(scale|translate):/.test(float.split("@media")[0]) && /prefers-reduced-motion: no-preference[\s\S]*scale:/.test(float),
  );

  // 3. No raw motion in a UI file.
  const offenders: string[] = [];
  const stillListed: string[] = [];
  for (const file of FILES) {
    if (file === "components/ui/spinner.tsx") continue;
    // Line by line: a named transition is fine when the same line gives it a token duration.
    const lines = stripComments(read(file)).split("\n");
    const found = RAW_MOTION.filter(([pattern, what]) =>
      lines.some((line) => pattern.test(line) && !(what.startsWith("an untokened") && TOKEN_DURATION.test(line))),
    ).map(([, what]) => what);
    if (Z17_MOTION_BYPASSES[file]) {
      if (found.length === 0) stillListed.push(file);
      continue;
    }
    if (found.length) offenders.push(`${file} (${found.join("; ")})`);
  }
  check("No raw duration, delay, curve, untokened transition or own spinner in app/ or components/ (Z17 list aside)", offenders.length === 0, offenders.join(" | "));
  check("The Z17 bypass list names only files that still bypass (remove a file once it is clean)", stillListed.length === 0, stillListed.join(", "));

  // 4. The shared components carry the motion.
  const button = stripComments(read("components/ui/button.tsx"));
  check("Button presses (pressable: ~0.96, springing back) on its base class", /"group\/button[^"]*\bpressable\b/.test(button) && !/active:not-aria-\[haspopup\]:translate-y-px/.test(button));
  check(
    "Button sm / icon-sm keep a 44px hit area below md (40px from md)",
    /sm: "[^"]*after:-inset-y-1 md:after:-inset-y-0\.5/.test(button) && /"icon-sm": "[^"]*after:-inset-1 md:after:-inset-0\.5/.test(button),
  );
  const dialog = stripComments(read("components/ui/dialog.tsx"));
  check(
    "Dialog: the backdrop fades; on a phone the panel comes up from the bottom; it enters ease-out (slow) and leaves ease-in (base)",
    /max-sm:data-\[starting-style\]:translate-y-full/.test(dialog) &&
      /data-\[ending-style\]:ease-\(--ease-in\)/.test(dialog) &&
      /duration-\(--motion-slow\)/.test(dialog) &&
      /data-\[ending-style\]:duration-\(--motion-base\)/.test(dialog) &&
      /shadow-dialog/.test(dialog),
  );
  for (const file of ["components/ui/popover.tsx", "components/ui/select.tsx", "components/ui/combobox.tsx"]) {
    check(`${file}'s floating panel enters through motion-float`, /\bmotion-float\b/.test(stripComments(read(file))));
  }
  check("Select and Combobox turn their chevron while open", /group-data-\[popup-open\]\/select:rotate-180/.test(read("components/ui/select.tsx")) && /group-data-\[popup-open\]\/trigger:rotate-180/.test(read("components/ui/combobox.tsx")));
  const toast = stripComments(read("components/ui/toast.tsx"));
  check("A toast arrives on a short arc (toast-arc) and leaves ease-in", /\btoast-arc\b/.test(toast) && /data-\[ending-style\]:ease-\(--ease-in\)/.test(toast));
  for (const file of ["components/shared/submit-button.tsx", "components/shared/dialog-shell.tsx"]) {
    check(`${file} shows the delayed Spinner while pending`, /<Spinner\b/.test(stripComments(read(file))));
  }
  check("The Spinner fades in after the pending delay", /motion-appear-late/.test(read("components/ui/spinner.tsx")) && /@utility motion-appear-late[\s\S]*?var\(--motion-pending-delay\)/.test(css));
  for (const [file, component] of [
    ["components/shared/stat-grid.tsx", "StatGrid"],
    ["components/explore/class-card.tsx", "ClassCardGrid"],
    ["components/explore/branch-card.tsx", "BranchCardGrid"],
  ] as const) {
    check(`${component} staggers its items in (stagger-in)`, /\bstagger-in\b/.test(stripComments(read(file))));
  }
  check(
    "stagger-in: at most 8 items animate, ≤ 30ms apart",
    /nth-child\(n \+ 9\)[\s\S]*?animation: none/.test(utilityBody("stagger-in")) && /var\(--motion-stagger\)/.test(utilityBody("stagger-in")),
  );
  for (const file of ["components/explore/class-card.tsx", "components/explore/revision-card.tsx", "components/explore/branch-card.tsx"]) {
    check(`${file}: an openable card lifts on hover (hover-lift)`, /\bhover-lift\b/.test(stripComments(read(file))));
  }
  check(
    "A successful check-in pulses the roster card once (usePulseOnChange → pulse-success)",
    /usePulseOnChange\(/.test(read("app/[locale]/(center)/sessions/[id]/session-roster.tsx")) && /pulse-success/.test(read("lib/ui/use-pulse-on-change.ts")),
  );

  // 5. Phone density.
  const card = stripComments(read("components/ui/card.tsx"));
  check("Card padding is 12px on a phone, 16px from sm, 20px from md", /\[--card-spacing:--spacing\(3\)\] sm:\[--card-spacing:--spacing\(4\)\] md:\[--card-spacing:--spacing\(5\)\]/.test(card));
  check("CardTitle is a step smaller on a phone (14px, 16px from sm)", /text-sm leading-snug font-semibold text-text-primary sm:text-base/.test(card));
  check("SectionHeader is a step smaller on a phone (16px, 18px from sm)", /text-base font-semibold text-text-primary sm:text-lg/.test(read("components/shared/section-header.tsx")));
  const listFilters = stripComments(read("components/shared/list-filters.tsx"));
  check("ListFilters: one Filters · n button below md, opening a bottom sheet (narrow DialogShell)", /md:hidden/.test(listFilters) && /<DialogShell[\s\S]*size="narrow"/.test(listFilters));
  for (const file of ["app/[locale]/(student)/student/discover/discover-filters.tsx", "components/explore/revision-filters.tsx"]) {
    check(`${file} renders ListFilters (one button on a phone)`, /<ListFilters\b/.test(stripComments(read(file))));
  }
  check("BottomActionBar: a page's one main action sits in a sticky bar at the thumb below md", /fixed inset-x-0 bottom-0/.test(read("components/shared/bottom-action-bar.tsx")) && /md:hidden/.test(read("components/shared/bottom-action-bar.tsx")));
  for (const locale of ["en", "ar"]) {
    const shared = (JSON.parse(read(`messages/${locale}.json`)) as { Shared: { filters?: Record<string, string> } }).Shared.filters ?? {};
    check(`messages/${locale}.json has Shared.filters (open, title, done, reset)`, ["open", "title", "done", "reset"].every((key) => typeof shared[key] === "string"));
  }
}

// ── Z17. The page sweep (D-Z17, docs/04 §17.7) ──────────────────────────────

/** The pages whose one main action is the phone's bottom bar (Fitts). */
const Z17_BOTTOM_ACTION_PAGES = [
  "app/[locale]/(center)/students/page.tsx",
  "app/[locale]/(center)/teachers/page.tsx",
  "app/[locale]/(center)/classes/page.tsx",
  "app/[locale]/(center)/sessions/page.tsx",
  "app/[locale]/(center)/workbooks/workbook-list-view.tsx",
  "app/[locale]/(teacher)/teacher/sessions/page.tsx",
  "app/[locale]/(teacher)/teacher/assessments/page.tsx",
  "app/[locale]/(assistant)/assistant/[teacherId]/assessments/page.tsx",
];

/** The filter rows Z16 listed, now one Filters · n button on a phone (Hick). */
const Z17_LIST_FILTERS = [
  "app/[locale]/(center)/classes/class-filters.tsx",
  "app/[locale]/(center)/sessions/session-filters.tsx",
  "app/[locale]/(center)/settlements/settlement-filters.tsx",
  "app/[locale]/(center)/workbooks/workbook-filters.tsx",
  "app/[locale]/(teacher)/teacher/assessments/assessment-filters.tsx",
  "app/[locale]/(teacher)/teacher/assessments/[id]/results/results-filters.tsx",
  // AA2 (T39)
  "app/[locale]/(teacher)/teacher/students/student-filters.tsx",
];

/** AA2 (D-AA2; docs/04 §5 "Filter row", §11.33). */
function checkAA2Layouts() {
  console.log("\nAA2 — the builder's side column, the filter row's action slot, the create dialogs");
  const builder = stripComments(read("app/[locale]/(teacher)/teacher/assessments/builder.tsx"));
  check(
    "T44: from lg the builder's side column sticks, is never taller than what is above the action bar, and scrolls inside itself",
    /lg:sticky lg:top-20/.test(builder) && /lg:max-h-\[calc\(100dvh-6rem-var\(--builder-bar,4\.5rem\)\)\]/.test(builder) && /lg:overflow-y-auto/.test(builder),
  );
  check(
    "T44: the action bar measures itself into --builder-bar, and the page's scroll padding reads it",
    /setProperty\("--builder-bar"/.test(builder) && /data-builder-bar/.test(builder) &&
      /html:has\(\[data-builder-bar\]\)\s*\{\s*scroll-padding-bottom: calc\(var\(--builder-bar/.test(read("app/globals.css")),
  );
  check(
    "T44: below lg Ready to publish folds behind one button (aria-expanded), and an early Publish opens it",
    /aria-expanded=\{readyOpen\}/.test(builder) && /aria-controls="builder-ready"/.test(builder) && /setReadyOpen\(true\)/.test(builder),
  );
  const premium = stripComments(read("app/[locale]/(admin)/admin/teachers/premium-console.tsx"));
  check(
    "T34: Find and Grant / Extend sit in the filter row's action slot (44px, full width under the fields on a phone)",
    (premium.match(/<FilterBarAction>/g) ?? []).length === 2 && (premium.match(/FILTER_ROW_CLASS/g) ?? []).length === 3 &&
      /\[&>\*\]:h-11 \[&>\*\]:w-full sm:\[&>\*\]:w-auto/.test(read("components/shared/filter-bar.tsx")),
  );
  const create = stripComments(read("app/[locale]/(admin)/admin/centers/create-center-form.tsx"));
  check(
    "T56: Create center and Create branch open the form in the shared dialog, and it keeps what was typed on a refusal",
    /<DialogLauncher/.test(create) && /<DialogShell/.test(create) && /startTransition\(\(\) => formAction\(formData\)\)/.test(create) &&
      !/<Card\b/.test(create) && /<CreateCenterButtons/.test(read("app/[locale]/(admin)/admin/centers/page.tsx")),
  );
  for (const file of ["components/center/new-teacher-fields.tsx", "app/[locale]/(center)/teachers/[id]/teacher-profile-form.tsx"]) {
    check(`T52: ${file} shows Trusted teacher on and read-only, with the hint, while the branch is open to any teacher`, /trusted\.openHint/.test(read(file)) && /disabled/.test(stripComments(read(file))));
  }
  check(
    "T52: saving a teacher never rewrites the stored switch while it is read-only",
    /openToTeacherRequests\(scope\.ctx\.settings\) \? \{\} : \{ isTrustedTeacher \}/.test(read("app/[locale]/(center)/teachers/actions.ts")),
  );
}

function checkPageSweepZ17() {
  console.log("\nThe page sweep (Z17)");
  check("Z17: every motion bypass Z16 listed is gone (Z17_MOTION_BYPASSES is empty)", Object.keys(Z17_MOTION_BYPASSES).length === 0);

  const bar = stripComments(read("components/shared/bottom-action-bar.tsx"));
  const css = read("app/globals.css");
  check(
    "BottomActionBar marks itself and the page makes room at its end (no spacer beside a header action), toasts above the bar",
    /data-bottom-action-bar/.test(bar) &&
      !/aria-hidden className="h-\[calc/.test(bar) &&
      /body:has\(\[data-bottom-action-bar\]\)\s*\{\s*padding-bottom:/.test(css) &&
      // UP1: what is at the bottom is measured (`toast-place.ts`), so every bar counts, and the keyboard.
      /data-bottom-bar/.test(bar) &&
      /--toast-lift/.test(read("components/ui/toast.tsx")),
  );
  for (const file of Z17_BOTTOM_ACTION_PAGES) {
    check(`${file}: the one main action is a BottomActionBar`, /<BottomActionBar>/.test(stripComments(read(file))));
  }
  for (const file of Z17_LIST_FILTERS) {
    check(`${file} renders ListFilters (one button on a phone)`, /<ListFilters\b/.test(stripComments(read(file))));
  }
  check(
    "The date filter stays in view on Sessions and Settlements (its own FilterBar, outside the sheet)",
    ["app/[locale]/(center)/sessions/session-filters.tsx", "app/[locale]/(center)/settlements/settlement-filters.tsx"].every((file) =>
      /<FilterBar>\s*<DateFilter/.test(stripComments(read(file))),
    ),
  );
  check(
    "Assessment results: the search stays at the top, outside the sheet (Jakob)",
    /<UrlFilterForm[\s\S]*name="q"[\s\S]*<ListFilters/.test(stripComments(read("app/[locale]/(teacher)/teacher/assessments/[id]/results/results-filters.tsx"))),
  );
  check("Sessions' KPI row is two up on a phone (three counts, one short sum)", /<StatGrid count=\{4\} dense>/.test(stripComments(read("app/[locale]/(center)/sessions/page.tsx"))));
  const recent = stripComments(read("app/[locale]/(center)/reception/recent-check-ins.tsx"));
  const pulseList = stripComments(read("app/[locale]/(center)/reception/newest-pulse-list.tsx"));
  check(
    "The desk's success feedback: the newest Recent check-in pulses once on a new check-in (never on load)",
    /<NewestPulseList newestId=\{rows\[0\]\?\.id \?\? null\}/.test(recent) &&
      /\[&>li:first-child\]:pulse-success/.test(pulseList) &&
      /useState\(newestId\)/.test(pulseList),
  );
  check(
    "Class details (Discover, Explore): two facts a row on a phone, three from xl",
    /<dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:gap-4 xl:grid-cols-3">/.test(stripComments(read("components/explore/class-detail.tsx"))),
  );
  check(
    "A class's upcoming sessions (Discover) sit two across from lg, three from 2xl, and stagger in",
    /stagger-in grid gap-2 lg:grid-cols-2 2xl:grid-cols-3/.test(stripComments(read("app/[locale]/(student)/student/discover/upcoming-sessions.tsx"))),
  );
  for (const file of ["app/[locale]/(student)/student/schedule/page.tsx", "app/[locale]/(parent)/parent/page.tsx"]) {
    check(`${file}: Upcoming and Past side by side from 2xl`, /2xl:grid 2xl:grid-cols-2 2xl:items-start/.test(stripComments(read(file))));
  }
  for (const file of ["app/[locale]/(teacher)/teacher/classes/page.tsx", "app/[locale]/(teacher)/teacher/sessions/page.tsx"]) {
    check(`${file}: the card list staggers in`, /<ul className="stagger-in flex flex-col gap-3">/.test(stripComments(read(file))));
  }

  // Found by the Z17 screenshots: the Sessions list's headings read SESSION_COLUMNS from a
  // "use client" module — a server file gets a client reference there, not the object, so
  // every width class was undefined. A value shared by server and client lives in a plain module.
  const isClient = (source: string) => /^\s*["']use client["']/.test(source);
  const clientConstants = new Map<string, string[]>();
  for (const file of FILES) {
    const source = read(file);
    if (!isClient(source)) continue;
    const names = [...source.matchAll(/export const ([A-Z][A-Z0-9_]+)\b/g)].map((match) => match[1]);
    if (names.length) clientConstants.set(`@/${file.replace(/\.tsx?$/, "")}`, names);
  }
  const leaks: string[] = [];
  for (const file of FILES) {
    const source = read(file);
    if (isClient(source)) continue;
    for (const match of source.matchAll(/import \{([^}]*)\} from "([^"]+)"/g)) {
      const names = clientConstants.get(match[2]);
      const used = names?.filter((name) => new RegExp(`\\b${name}\\b`).test(match[1].replace(/\btype \w+/g, "")));
      if (used?.length) leaks.push(`${file} <- ${match[2]} (${used.join(", ")})`);
    }
  }
  check("No server file reads an UPPER_CASE value from a \"use client\" module (it would get a client reference)", leaks.length === 0, leaks.join(" | "));
  for (const file of ["app/[locale]/(teacher)/teacher/classes/[id]/page.tsx", "app/[locale]/(assistant)/assistant/[teacherId]/classes/[id]/page.tsx"]) {
    const source = stripComments(read(file));
    check(
      `${file}: a session row's actions wrap beside a fixed date column (no shrink-0 action group)`,
      !/flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap/.test(source) && /(?:sm|md):w-40 (?:sm|md):shrink-0/.test(source),
    );
  }
  check(
    "The Sessions list's column widths live in a plain module, read by the page and the row",
    !/SESSION_COLUMNS = /.test(read("app/[locale]/(center)/sessions/session-row.tsx")) &&
      /export const SESSION_COLUMNS = /.test(read("app/[locale]/(center)/sessions/session-columns.ts")),
  );
}

// ── Brand assets (Y23, D-Y23, docs/04 "Brand assets") ───────────────────────

/** A PNG's pixel size, from its IHDR chunk. */
function pngSize(path: string): { width: number; height: number } | null {
  const bytes = readFileSync(join(ROOT, path));
  if (bytes.length < 24 || bytes.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function checkBrand() {
  console.log("\nBrand assets (Y23)");

  // UI1 (D-UI1-11): the files are whatever `npm run brand:import` wrote down — an SVG or a sharp PNG of any shape.
  const assets = read("lib/brand-assets.ts");
  const brandFiles = [...assets.matchAll(/\{ src: "(\/brand\/kayedu-[a-z-]+\.(?:svg|png))", width: ([\d.]+), height: ([\d.]+) \}/g)].map(([, src, width, height]) => ({ file: `public${src}`, shape: Number(width) / Number(height) }));
  // BUG9 (D-BUG9-1): the background decides, so there is a file for each, and no plate.
  check(
    "lib/brand-assets.ts names the logo and the icon for light and for dark, and the wide one for the sidebar",
    brandFiles.length === 5 && ["BRAND_FULL", "BRAND_FULL_ON_DARK", "BRAND_HORIZONTAL_ON_DARK", "BRAND_MARK", "BRAND_MARK_ON_DARK"].every((name) => new RegExp(`export const ${name}: BrandAsset = \\{ src: "/brand/kayedu-`).test(assets)) && !/PLATE/.test(assets),
  );
  for (const { file, shape } of brandFiles) {
    const there = existsSync(join(ROOT, file));
    const box = there && file.endsWith(".svg") ? /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(read(file)) : null;
    const size = there && file.endsWith(".png") ? pngSize(file) : box ? { width: Number(box[1]), height: Number(box[2]) } : null;
    check(`${file} exists, with the proportions the page keeps for it`, size !== null && Math.abs(size.width / size.height / shape - 1) < 0.02, size ? `${size.width}×${size.height}` : "missing or unreadable");
  }
  const progress = stripComments(read("components/shared/navigation-progress.tsx"));
  check("A tapped link always answers: one progress line, in the root layout, only after the pending delay (UI1)", /<NavigationProgress \/>/.test(read("app/[locale]/layout.tsx")) && /motion-appear-late/.test(progress) && /event\.defaultPrevented/.test(progress));
  check("The picture uploads, a new workspace and the premium lookup answer in the page's language, not the browser's (UI1)", ["components/shared/image-upload-form.tsx", "app/[locale]/(center)/settings/branding/logo-form.tsx", "app/[locale]/(admin)/admin/teachers/premium-console.tsx", "components/teacher/workspaces/workspace-controls.tsx"].every((file) => /\bnoValidate\b/.test(stripComments(read(file)))));
  const APP_ICONS = [
    ["public/brand/kayedu-icon-192.png", 192],
    ["public/brand/kayedu-icon-512.png", 512],
    ["public/brand/kayedu-icon-maskable-512.png", 512],
  ] as const;
  const strayBrand = readdirSync(join(ROOT, "public/brand")).filter((name) => ![...brandFiles.map(({ file }) => file), ...APP_ICONS.map(([file]) => file)].some((file) => file.endsWith(`/${name}`)));
  check("public/brand holds no file the app does not use", strayBrand.length === 0, strayBrand.join(", "));
  check("brand-source/ says what to put in it, and brand:import reads it", existsSync(join(ROOT, "brand-source/README.md")) && /"brand:import": "node scripts\/brand-import\.mts"/.test(read("package.json")));
  for (const [file, width, height] of [
    ["app/icon.png", 192, 192],
    ["app/apple-icon.png", 180, 180],
    ["app/opengraph-image.png", 1200, 630],
    ...APP_ICONS.map(([file, side]) => [file, side, side] as const),
  ] as const) {
    const size = existsSync(join(ROOT, file)) ? pngSize(file) : null;
    check(`${file} is ${width}×${height}`, size?.width === width && size?.height === height, size ? `${size.width}×${size.height}` : "missing or not a PNG");
  }
  const favicon = existsSync(join(ROOT, "app/favicon.ico")) ? readFileSync(join(ROOT, "app/favicon.ico")) : Buffer.alloc(6);
  const faviconSizes = Array.from({ length: favicon.readUInt16LE(4) }, (_, index) => favicon.readUInt8(6 + index * 16));
  check("app/favicon.ico holds 16, 32 and 48px", faviconSizes.join() === "16,32,48", faviconSizes.join());
  // A PNG's colour type: 6 has transparency, 2 has none. A phone paints what is behind a transparent icon itself.
  const colourType = (file: string) => readFileSync(join(ROOT, file))[25];
  check("The phone icons have a solid background", colourType("app/apple-icon.png") === 2 && colourType("public/brand/kayedu-icon-maskable-512.png") === 2);

  const logo = stripComments(read("components/shared/kayedu-logo.tsx"));
  check(
    "KayEduLogo takes variant (full | mark, and horizontal on navy only), tone (light | dark) and size, and reads its alt text from next-intl",
    /variant\?: "full" \| "mark"/.test(logo) && /variant: "horizontal"; tone: "dark"/.test(logo) && /tone\?: "light" \| "dark"/.test(logo) && /size\?: KayEduLogoSize/.test(logo) && /t\("logoAlt"\)/.test(logo),
  );
  check(
    "The logo's height is fixed, its width follows the artwork up to a widest width, and it is never mirrored",
    /min\(calc\(var\(--logo-h\) \* \$\{aspect/.test(logo) && (logo.match(/\[--logo-h:[\d.]+rem\] \[--logo-max:[\d.]+rem\]/g) ?? []).length === 3 && !/rtl:|scale-x|dark:invert|filter/.test(logo),
  );
  check(
    "The background decides the file: the page's own surface switches with the theme, navy always takes the dark one, and nothing is behind it (BUG9)",
    /if \(tone === "dark"\) return image\(onDark, "block"\);/.test(logo) && /image\(onLight, "block dark:hidden", true\)/.test(logo) && /image\(onDark, "hidden dark:block", true\)/.test(logo) && !/plate|bg-/i.test(logo),
  );
  check("The brand files are served only through KayEduLogo (no other <img> or url() of /brand/)", FILES.every((file) => file.endsWith("kayedu-logo.tsx") || !/\/brand\/kayedu/.test(stripComments(read(file)))));
  check("ProductMark is gone", !existsSync(join(ROOT, "components/shared/product-mark.tsx")) && FILES.every((file) => !/\bProductMark\b/.test(stripComments(read(file)))));

  // Where the full logo goes.
  for (const file of [
    "components/shared/auth-frame.tsx",
    "components/shared/public-header.tsx",
    "components/explore/public-shell.tsx",
    "components/shell/hub-shell.tsx",
    "components/shell/app-shell.tsx",
  ]) {
    check(`${file} draws <KayEduLogo>`, /<KayEduLogo\b/.test(stripComments(read(file))));
  }
  // The platform's brand (no branch) is the logo; a branch keeps its own and gets the credit.
  const from = stripComments(read("components/shell/from-context.ts"));
  check("PLATFORM_BRAND is the one brand marked platform", /platform: true/.test(from) && (from.match(/platform: true/g) ?? []).length === 1);
  const appShell = stripComments(read("components/shell/app-shell.tsx"));
  check("The sidebar with no branch has the wide logo across its top, and the icon when it is narrow (BUG9)", /<KayEduLogo variant="mark" tone="dark"[^>]*\/>[\s\S]{0,160}<KayEduLogo variant="horizontal" tone="dark"[^>]*\[--logo-max:100%\]/.test(appShell));
  check("A branch's sidebar keeps its BrandAvatar and ends with Powered by KayEdu", /brand\.platform \?/.test(appShell) && /<BrandAvatar\b/.test(appShell) && /<PoweredByKayEdu\b/.test(appShell));
  // Print: a credit in the footer of receipts and slips, never on the ID card.
  // AA7: the slip's sheet is a component now, shared with the teacher's own view of it.
  for (const file of [
    "components/shared/settlement-slip-sheet.tsx",
    "app/[locale]/(print)/workbooks/[id]/sales/[saleId]/receipt/page.tsx",
    "app/[locale]/(print)/teacher/workspaces/[id]/workbooks/[bookId]/sales/[saleId]/receipt/page.tsx",
    "components/shared/session-print-sheet.tsx",
  ]) {
    check(`${file} ends with <PoweredByKayEdu>`, /<PoweredByKayEdu\b/.test(stripComments(read(file))));
  }
  const idCard = ["app/[locale]/(print)/students/[id]/card/page.tsx", "components/center/id-card-preview.tsx"];
  check("The ID card carries no KayEdu logo or credit (it is the branch's)", idCard.every((file) => !/KayEduLogo|PoweredByKayEdu|\/brand\//.test(stripComments(read(file)))));

  // Messages, in both languages.
  for (const lang of ["en", "ar"]) {
    const shellMessages = (JSON.parse(read(`messages/${lang}.json`)) as { Shell?: Record<string, string> }).Shell ?? {};
    check(`messages/${lang}.json has Shell.logoAlt and Shell.poweredBy`, Boolean(shellMessages.logoAlt) && Boolean(shellMessages.poweredBy));
  }
}

// ── 1. One locale toggle ────────────────────────────────────────────────────

function checkLocaleToggle() {
  console.log("Language toggle");

  const toggleFile = "components/shared/locale-toggle.tsx";
  check("components/shared/locale-toggle.tsx exists", existsSync(join(ROOT, toggleFile)));

  const stray = FILES.filter((file) => /locale-?(switch|toggle|picker|select)/i.test(file) && file !== toggleFile);
  check("No other locale-switch component file exists", stray.length === 0, stray.join(", "));

  // The only place a locale is chosen to navigate to is the toggle: nothing
  // else may iterate `routing.locales` or pass `locale=` to a `Link`.
  const importsRouting: string[] = [];
  const linkWithLocale: string[] = [];
  const routerSwitch: string[] = [];
  for (const file of FILES) {
    if (file === toggleFile) continue;
    // The root layout validates the URL's locale and enumerates static params;
    // it never offers the user a choice of language.
    if (file === "app/[locale]/layout.tsx") continue;
    const source = stripComments(read(file));
    if (/from\s+["']@\/lib\/i18n\/routing["']/.test(source)) importsRouting.push(file);
    const flat = source.replace(/\n/g, " ");
    if (/<Link\b[^>]*\blocale=/.test(flat)) linkWithLocale.push(file);
    if (/\.(replace|push)\([^)]*\{\s*locale\b/.test(flat)) routerSwitch.push(file);
  }
  check("Nothing but the toggle imports the locale list (routing)", importsRouting.length === 0, importsRouting.join(", "));
  check('No other component passes `locale=` to a Link', linkWithLocale.length === 0, linkWithLocale.join(", "));
  check("No other component switches locale through the router", routerSwitch.length === 0, routerSwitch.join(", "));

  const toggle = read(toggleFile);
  check("The toggle carries the query string (useSearchParams)", /useSearchParams/.test(toggle));
  check("The toggle navigates with next-intl's Link and the target locale", /<Link\b[\s\S]*?locale=\{target\}/.test(toggle));
  check("The toggle is wrapped in Suspense (useSearchParams)", /<Suspense/.test(toggle));
  check("The toggle names its target in aria-label", /aria-label=\{label\}/.test(toggle));

  const renderers = [
    "components/shell/app-shell.tsx",
    "app/[locale]/(auth)/layout.tsx",
    "components/shared/public-header.tsx",
    "components/explore/public-shell.tsx",
  ];
  for (const file of renderers) {
    check(`${file} renders <LocaleToggle />`, /<LocaleToggle\b/.test(read(file)));
  }
  // DES: every screen outside a shell carries the public header (mark + toggle).
  for (const file of ["app/[locale]/not-found.tsx", "app/[locale]/error.tsx"]) {
    check(`${file} renders <PublicHeader />`, /<PublicHeader\b/.test(read(file)));
  }
  // F5: a signed-out `/` is not a screen of its own — it redirects to Explore,
  // whose public shell carries the mark and the toggle (check:public asserts both).
  check(
    "app/[locale]/page.tsx sends a signed-out visitor to Explore (the public shell renders the toggle)",
    /if \(!identity\) redirect\(\{ href: ROUTES\.explore, locale \}\)/.test(stripComments(read("app/[locale]/page.tsx"))),
  );

  // Every experience layout is a shell, and a shell is `AppShell`.
  for (const group of ["(center)", "(teacher)", "(student)", "(parent)", "(admin)"]) {
    const layout = `app/[locale]/${group}/layout.tsx`;
    check(`${layout} wraps its pages in AppShell`, /<AppShell\b/.test(read(layout)));
  }
}

// ── AA3. Light and dark (T19) ───────────────────────────────────────────────

/** Tokens whose one value serves both themes, each with the reason. */
const SAME_IN_BOTH = new Set([
  "--brand", // the default blue reads on both; a branch's own is adjusted by brandColors
  "--brand-fg",
  "--text-on-dark", // the sidebar and the auth panel are navy in both themes
  "--text-on-dark-strong",
  "--text-on-dark-muted",
  "--sidebar-accent-foreground",
  "--danger-strong", // solid red and what is written on it
  "--danger-on",
  "--thumb",
  "--logo-plate", // branch logos are drawn for white paper
]);

/** `--name: value` pairs of the block that opens at `marker`. */
function tokensAt(css: string, marker: RegExp): Map<string, string> {
  const start = css.search(marker);
  const open = css.indexOf("{", start);
  let depth = 0;
  let end = open;
  for (; end < css.length; end += 1) {
    if (css[end] === "{") depth += 1;
    if (css[end] === "}" && (depth -= 1) === 0) break;
  }
  return new Map([...css.slice(open + 1, end).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

function checkTheme() {
  console.log("\nAA3 — light and dark");
  const css = stripComments(read("app/globals.css"));
  const light = tokensAt(css, /:root,\s*\.theme-light\s*\{/);
  const darkOnly = tokensAt(css, /\n\s*\.dark\s*\{/);
  const dark = new Map([...light, ...darkOnly]);

  const colour = /^#[0-9a-f]{3,8}$|^rgb|^0 /i;
  const missing = [...light].filter(([name, value]) => colour.test(value) && !darkOnly.has(name) && !SAME_IN_BOTH.has(name)).map(([name]) => name);
  check("Every colour token has a dark value (or is listed as the same in both)", light.size > 60 && darkOnly.size > 30 && missing.length === 0, missing.join(", "));
  const unknown = [...darkOnly.keys()].filter((name) => !light.has(name));
  check("The dark set names only tokens the light set has", unknown.length === 0, unknown.join(", "));
  check("Dark is screen-only, so paper always takes the light set", /@media screen \{\s*\.dark \{/.test(css) && /@custom-variant dark \{\s*@media screen \{\s*&:is\(\.dark \*\):not\(\.theme-light \*\)/.test(css));

  const value = (set: Map<string, string>, name: string): string => {
    const raw = set.get(name) ?? "";
    const alias = /^var\((--[\w-]+)\)$/.exec(raw);
    return alias ? value(set, alias[1]) : raw;
  };
  // Text 4.5:1, an edge or a dot 3:1 (WCAG 2.2 AA). Light is measured with the
  // same list, so neither theme can drift.
  const pairs: [string, string[], number][] = [
    ...["--text-primary", "--text-secondary", "--text-muted"].map((text): [string, string[], number] => [text, ["--bg-canvas", "--bg-surface", "--bg-subtle", "--bg-hover"], 4.5]),
    ["--text-placeholder", ["--bg-surface"], 4.5],
    ["--brand-text", ["--bg-canvas", "--bg-surface"], 4.5],
    ...["success", "warning", "danger", "info"].map((status): [string, string[], number] => [`--${status}-fg`, ["--bg-surface", `--${status}-bg`], 4.5]),
    // BUG7 (note 34): exams are orange, a colour of its own.
    ["--exam-fg", ["--bg-surface", "--bg-canvas", "--exam-bg"], 4.5],
    ["--exam", ["--bg-surface", "--bg-canvas"], 3],
    ["--danger-on", ["--danger", "--danger-strong"], 4.5],
    ["--brand-fg", ["--brand"], 4.5],
    ["--border-control", ["--bg-surface"], 3],
    ["--text-on-dark", ["--bg-sidebar", "--bg-sidebar-hover"], 4.5],
    ["--text-on-dark-muted", ["--bg-sidebar"], 4.5],
  ];
  for (const [theme, set] of [["light", light], ["dark", dark]] as const) {
    const low = pairs.flatMap(([text, backgrounds, least]) =>
      backgrounds.flatMap((background) => {
        const measured = contrast(value(set, text), value(set, background));
        return measured >= least ? [] : [`${text} on ${background} ${measured.toFixed(2)} < ${least}`];
      }),
    );
    check(`Every ${theme} pair passes WCAG AA (text 4.5:1, a field's edge 3:1)`, low.length === 0, low.join(" | "));
  }
  const dots = ["success", "warning", "danger", "info"].filter((status) => contrast(value(dark, `--${status}`), value(dark, "--bg-surface")) < 3);
  check("The four status colours stand out on the dark surface (3:1)", dots.length === 0, dots.join(", "));

  const notItsOwn = [light, dark].flatMap((set) => ["", "-bg", "-fg"].flatMap((part) => ["success", "warning", "danger", "info"].filter((status) => value(set, `--exam${part}`).toLowerCase() === value(set, `--${status}${part}`).toLowerCase()).map((status) => `--exam${part} = --${status}${part}`)));
  check("BUG7: the exam's orange is no status colour: not the amber of Late and Pending, in either theme", value(light, "--exam") !== "" && notItsOwn.length === 0, notItsOwn.join(" | "));

  // AA10 (T32, D-AA10-1): the ten workspace colours — a dot or a stripe — 3:1 on the surface in both themes,
  // and the tokens hold exactly the palette's values (the stored one is the light value).
  const workspaceLow = WORKSPACE_COLORS.flatMap((color, index) =>
    (["light", "dark"] as const).flatMap((theme) => {
      const set = theme === "light" ? light : dark;
      const measured = contrast(value(set, `--ws-${index + 1}`), value(set, "--bg-surface"));
      return measured >= 3 ? [] : [`--ws-${index + 1} ${theme} ${measured.toFixed(2)} < 3`];
    }),
  );
  check(
    "AA10: the ten workspace colours stand out on the surface in both themes (3:1) and the tokens are lib/workspace-colors.ts's values",
    workspaceLow.length === 0 &&
      WORKSPACE_COLORS.every((color, index) => value(light, `--ws-${index + 1}`).toLowerCase() === color.hex && value(dark, `--ws-${index + 1}`).toLowerCase() === color.dark),
    workspaceLow.join(" | "),
  );

  // The branch's own colour.
  const branches = ["#2563eb", "#0D9488", "#7C3AED", "#F59E0B", "#DC2626", "#16A34A", "#0f172a", "#fff59d"];
  const unreadable = branches.flatMap((hex) =>
    (["light", "dark"] as const).flatMap((theme) => {
      const colours = brandColors(hex, theme);
      const surface = value(theme === "light" ? light : dark, "--bg-surface");
      const fine =
        contrast(colours.on, colours.fill) >= 4.5 && contrast(colours.text, surface) >= 4.5 && (theme === "light" || contrast(colours.fill, surface) >= 3);
      return fine ? [] : [`${hex} ${theme}`];
    }),
  );
  check("A branch's colour reads in both themes: on its own fill, as text, and as a fill on the dark surface", unreadable.length === 0, unreadable.join(", "));
  check("In light the fill is the branch's own colour, unchanged", branches.every((hex) => brandColors(hex, "light").fill === hex.toLowerCase()));
  check("The default brand text is what brandColors gives for the default blue", value(light, "--brand-text") === brandColors("#2563eb", "light").text && value(dark, "--brand-text") === brandColors("#2563eb", "dark").text);
  check("readableOn picks white wherever it passes AA, ink otherwise", readableOn("#2563eb") === "#ffffff" && readableOn("#f59e0b") === "#0f172a");
  check("The shell hands the branch's colour over in both themes ([data-brand])", /data-brand style=\{brandStyle\(brand\.themeColor\)\}/.test(read("components/shell/app-shell.tsx")) && /\.dark \[data-brand\]/.test(css));

  // The pick: one cookie, the same answer before React and in it.
  check("parseTheme: light and dark are picks, anything else is none", parseTheme("dark") === "dark" && parseTheme("light") === "light" && parseTheme(null) === null && parseTheme("system") === null);
  check("With no pick the app is light", themeFromCookies("") === "light" && themeFromCookies(`${THEME_COOKIE}=system`) === "light");
  const run = (cookie: string): boolean => {
    let on = false;
    const page = { cookie, documentElement: { classList: { toggle: (_name: string, force: boolean) => (on = force) } } };
    // A dark device throughout: it must make no difference.
    new Function("document", "matchMedia", THEME_SCRIPT)(page, () => ({ matches: true }));
    return on;
  };
  const cookies = ["", `${THEME_COOKIE}=dark`, `a=1; ${THEME_COOKIE}=light; b=2`, `${THEME_COOKIE}=system`, `x${THEME_COOKIE}=dark`];
  check(
    "The script in <head> and themeFromCookies() agree for every cookie, whatever the device",
    cookies.every((cookie) => run(cookie) === (themeFromCookies(cookie) === "dark")),
  );
  const layout = stripComments(read("app/[locale]/layout.tsx"));
  check("The root layout mounts ThemeScript and reads no cookie (the static /kayedu page, Z14)", /<ThemeScript \/>/.test(layout) && /suppressHydrationWarning/.test(layout) && !/cookies\(/.test(layout));
  check("The theme is never read in render: both faces are drawn and `dark:` shows one", /dark:hidden/.test(read("components/shared/theme-toggle.tsx")) && !/useState|useEffect/.test(read("components/shared/theme-toggle.tsx")));

  for (const file of [
    "components/shell/app-shell.tsx",
    "components/shell/hub-shell.tsx",
    "components/shared/public-header.tsx",
    "components/explore/public-shell.tsx",
    "app/[locale]/(auth)/layout.tsx",
    "app/[locale]/(restricted)/layout.tsx",
  ]) {
    check(`${file} has the light/dark toggle right after the language toggle`, /<LocaleToggle\b[^>]*\/>\s*<ThemeToggle\b/.test(stripComments(read(file))));
  }
  check("A restricted account saves neither pick (persist={false})", /<LocaleToggle persist=\{false\} \/>\s*<ThemeToggle persist=\{false\} \/>/.test(read("app/[locale]/(restricted)/layout.tsx")));
  check("The print routes stay light on screen", /className="theme-light /.test(read("app/[locale]/(print)/layout.tsx")));
  const darkUtilities = FILES.filter((file) => file.endsWith(".tsx") && /["'\s]dark:(?!hidden|block|inline|sr-only)[\w[-]/.test(stripComments(read(file))));
  check("No component restyles itself for dark (`dark:` only shows or hides): colours come from the tokens", darkUtilities.length === 0, darkUtilities.join(", "));
}

// ── AA3. Switching language keeps what was typed (T45) ──────────────────────

/** A long or multi-step form, and where it opts in to a draft. */
const DRAFTED_FORMS: [string, RegExp][] = [
  ["app/[locale]/(teacher)/teacher/assessments/builder.tsx", /<FormDraft form=\{`assessment-/],
  ["app/[locale]/(center)/classes/add-class-dialog.tsx", /draft="new-class"/],
  ["app/[locale]/(center)/classes/[id]/class-profile-form.tsx", /draft="edit-class"/],
  ["app/[locale]/(center)/classes/copy-to-term-dialog.tsx", /draft="copy-to-term"/],
  ["app/[locale]/(center)/sessions/new-session-dialog.tsx", /draft="new-session"/],
  ["app/[locale]/(center)/approvals/teacher-request-actions.tsx", /draft=\{`approve-/],
  ["app/[locale]/(center)/students/add-student-dialog.tsx", /draft = "new-student"[\s\S]*draft=\{draft\}/],
  ["app/[locale]/(center)/students/[id]/student-profile-form.tsx", /<FormDraft form="student-profile">/],
  ["app/[locale]/(center)/teachers/add-teacher-dialog.tsx", /draft="new-teacher"/],
  ["app/[locale]/(center)/teachers/[id]/teacher-profile-form.tsx", /<FormDraft form="teacher-profile">/],
  // BUG5: the Branches page opens one pop-up for each branch and kind, so the name is a prop ("request" by default).
  ["components/teacher/request-dialog.tsx", /draft = "request",[\s\S]*<DialogLauncher\s+draft=\{draft\}/],
  ["app/[locale]/(teacher)/teacher/centers/teach-at-center-card.tsx", /draft=\{`request-class-\$\{branch\.id\}`\}[\s\S]*draft=\{`request-session-\$\{branch\.id\}`\}/],
  ["components/teacher/add-own-student.tsx", /draft="add-own-student"/],
  ["components/teacher/schedule-request-dialog.tsx", /draft=\{`\$\{target\.kind\}-/],
  ["components/workbooks/workbook-dialogs.tsx", /draft=\{initial \? `workbook-/],
  ["app/[locale]/(center)/expenses/expense-form.tsx", /<FormDraft form="expense">/],
  ["app/[locale]/(center)/settings/general-form.tsx", /<FormDraft form="general-settings">/],
  ["app/[locale]/(center)/settings/permissions/permissions-form.tsx", /<FormDraft form="permissions">/],
  ["app/[locale]/(center)/settings/card/card-form.tsx", /<FormDraft form="card-layout">/],
  ["app/[locale]/(center)/settings/rooms/rooms-manager.tsx", /draft="new-room"/],
  ["app/[locale]/(center)/settings/hours/hours-editor.tsx", /<FormDraft form="branch-hours"/],
  ["app/[locale]/(center)/settings/hours/special-days.tsx", /draft="special-hours"/],
  ["components/settings/entity-manager.tsx", /draft="new-entry"/],
  ["app/[locale]/(auth)/register/register-form.tsx", /<FormDraft form="register">/],
  ["app/[locale]/(auth)/forgot-password/forgot-password-form.tsx", /<FormDraft form="forgot-password">/],
  ["app/[locale]/(student)/student/onboarding/onboarding-flow.tsx", /<FormDraft form="onboarding">/],
  ["app/[locale]/account/account-forms.tsx", /<FormDraft form="account-profile">/],
  ["app/[locale]/(admin)/admin/announcements/announcement-dialogs.tsx", /draft="new-announcement"/],
];

function checkDrafts() {
  console.log("\nAA3 — switching language keeps what was typed");
  for (const [file, pattern] of DRAFTED_FORMS) check(`${file} keeps a draft`, pattern.test(read(file)));

  const toggle = stripComments(read("components/shared/locale-toggle.tsx"));
  check("The toggle stores every draft before it navigates, and asks first when something would be lost", /keepDraftsAcrossSwitch\(\)/.test(toggle) && /onClickCapture=\{[\s\S]*?losesTypedData\(\)[\s\S]*?preventDefault\(\)/.test(toggle));
  check("The toggle replaces the address and keeps the scroll", (toggle.match(/\breplace\b\s+scroll=\{false\}/g) ?? []).length === 2);
  const shell = stripComments(read("components/shared/dialog-shell.tsx"));
  check("A drafted dialog carries the language toggle and the note, and closing it forgets the draft", /draft \? <LocaleToggle/.test(shell) && /draft\?\.restored \? <DraftNote/.test(shell) && /if \(!next\) session\?\.discard\(\)/.test(shell));
  for (const file of ["input", "textarea", "select", "combobox", "date-picker", "time-picker", "switch", "checkbox"]) {
    check(`components/ui/${file}.tsx keeps itself inside a FormDraft`, /useDraft(Text|State)\(/.test(read(`components/ui/${file}.tsx`)));
  }
  check("Signing out clears every draft", ["components/shell/sign-out-button.tsx", "components/shell/user-menu.tsx"].every((file) => /onSubmit=\{clearDrafts\}/.test(read(file))));
  check("A draft belongs to the person and their branch (DraftOwner in both signed-in shells)", /<DraftOwner id=\{`\$\{user\.id\}:\$\{scope\?\.activeId \?\? ""\}`\}>/.test(read("components/shell/app-shell.tsx")) && /<DraftOwner id=\{userId\}>/.test(read("components/shell/hub-shell.tsx")));

  // What may never be stored.
  const refused: [string, string?][] = [["password", "password"], ["currentPassword"], ["confirmPassword"], ["photo", "file"], ["id", "hidden"], ["code"], ["codes"], ["joinCode"], ["token"], ["paymentMethodId"], ["paymentAmount"], ["refundReason"], ["discountValue"]];
  const allowed: [string, string?][] = [["firstName"], ["phone", "tel"], ["price", "number"], ["amount", "number"], ["note"], ["email", "email"], ["title"]];
  check("A password, a code, a token, a file, a hidden field and a payment field are never stored", refused.every(([name, type]) => !mayStore(name, type)), refused.filter(([name, type]) => mayStore(name, type)).map(([name]) => name).join(", "));
  check("…and an ordinary field is", allowed.every(([name, type]) => mayStore(name, type)));

  const kept = new Map<string, string>();
  const storage: DraftStorage = {
    get length() {
      return kept.size;
    },
    key: (index) => [...kept.keys()][index] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, text) => void kept.set(key, text),
    removeItem: (key) => void kept.delete(key),
  };
  const key = draftKey("u1:c1", "/en/classes", "new-class");
  check("The key is the same in both languages, and another branch's is not", key === draftKey("u1:c1", "/ar/classes", "new-class") && key !== draftKey("u1:c2", "/ar/classes", "new-class") && key.startsWith(DRAFT_PREFIX));
  check("pathWithoutLocale drops only a locale segment", pathWithoutLocale("/ar") === "/" && pathWithoutLocale("/en/arabic") === "/arabic" && pathWithoutLocale("/areas") === "/areas");
  check("Only what differs from the form's start is kept", JSON.stringify(changedFields([["a", { value: "1", baseline: "1" }], ["b", { value: ["x"], baseline: [] }]])) === '{"b":["x"]}');
  writeDraft(storage, key, { fields: { price: "150" }, reopen: true }, 1_000);
  const found = readDraft(storage, key);
  check("A draft is read back with its reopen mark", found?.fields.price === "150" && found.reopen === true);

  // AA14 (A4, D-AA14-24): a draft is restored only after a language or theme switch (marker, 30 s); otherwise cleared.
  check("No switch, no marker: nothing says a draft may be restored", takeRestoreMarker(storage, 1_000) === null);
  writeRestoreMarker(storage, "/en/classes", 1_000);
  check("The toggle's marker names the page without its language, and counts once", takeRestoreMarker(storage, 2_000) === "/classes" && takeRestoreMarker(storage, 2_001) === null && !kept.has(RESTORE_MARKER));
  writeRestoreMarker(storage, "/en/classes", 1_000);
  check("…for 30 seconds", RESTORE_MARKER_MS === 30_000 && takeRestoreMarker(storage, 1_000 + RESTORE_MARKER_MS) === null && !kept.has(RESTORE_MARKER));
  kept.set(RESTORE_MARKER, "not ours");
  check("…and a marker that is not ours restores nothing", takeRestoreMarker(storage, 1_000) === null && !kept.has(RESTORE_MARKER));
  const drafts = stripComments(read("lib/client/form-draft.tsx"));
  check(
    "A form reads its draft only on a page reached by the toggle, and removes it on any other arrival",
    /function currentDraft\([\s\S]*?if \(reachedBySwitch\(page\)\) return readDraft\([\s\S]*?removeDraft\([\s\S]*?return null;/.test(drafts) && (drafts.match(/\breadDraft\(/g) ?? []).length === 1,
  );
  check("Leaving a form by navigation removes its draft at once", /if \(!this\.sending && Date\.now\(\) < this\.switchingUntil\) this\.write\(false\);\s*else this\.remove\(\);/.test(drafts));
  check("No draft lives on for hours", !/MAX_AGE|12 \* 60/.test(stripComments(read("lib/client/draft-store.ts")) + drafts));

  writeDraft(storage, key, { fields: { price: "150" } }, 1_000);
  writeDraft(storage, key, { fields: {} }, 1_000);
  check("Back to the form's start = no draft", kept.size === 0);
  kept.set("other", "1");
  writeDraft(storage, key, { fields: { price: "150" } }, 1_000);
  writeRestoreMarker(storage, "/en/classes", 1_000);
  removeAllDrafts(storage);
  check("Clearing removes the drafts, the marker and nothing else", kept.size === 1 && kept.has("other"));
  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    check(`messages/${locale}.json has the note, the question and the theme labels`, Boolean(messages.Shared?.draft?.restored && messages.LocaleToggle?.unsavedTitle && messages.LocaleToggle?.switchAnyway && messages.ThemeToggle?.toDark && messages.ThemeToggle?.toLight));
  }
}

// ── AA3. "enroll" (T33) ─────────────────────────────────────────────────────

function checkSpelling() {
  console.log("\nAA3 — enroll, enrollment");
  const values: string[] = [];
  const collect = (node: unknown): void => {
    if (typeof node === "string") values.push(node);
    else if (node && typeof node === "object") Object.values(node).forEach(collect);
  };
  collect(JSON.parse(read("messages/en.json")));
  const old = values.filter((text) => /\benrol(s|ment|ments)?\b/i.test(text));
  check("messages/en.json says enroll and enrollment, never enrol or enrolment", old.length === 0, old.slice(0, 5).join(" | "));
}

// ── 2. No "Soon" / disabled nav ─────────────────────────────────────────────

function checkNav() {
  console.log("\nNavigation");

  const nav = stripComments(read("components/shell/nav.ts"));
  check("No nav item is `disabled`", !/\bdisabled\b/.test(nav));

  const navItem = stripComments(read("components/shell/nav-item.tsx"));
  check("NavItem has no disabled/'Soon' branch", !/disabled|soon/i.test(navItem));

  const shell = stripComments(read("components/shell/app-shell.tsx"));
  check("AppShell passes no 'Soon' label", !/soon/i.test(shell));

  for (const locale of ["en", "ar"]) {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    check(`messages/${locale}.json has no Shell.soon key`, !("soon" in (messages.Shell ?? {})));
  }
}

// ── 3. No native <select> ───────────────────────────────────────────────────

/**
 * BUG1 (note 9) — a price's arrows move by 1 EGP and stop at 0, and 250.50 can
 * still be typed: `step="any"`, in one component. A number field for money
 * anywhere else, or a step of a piastre, brings the old arrows back.
 */
function checkMoneyFields() {
  const sources = FILES.filter((file) => /\.tsx?$/.test(file)).map((file) => [file, stripComments(read(file))] as const);
  const piastreSteps = sources.filter(([, source]) => /step(?:=\{?|:\s*)["']?0?\.\d/.test(source)).map(([file]) => file);
  check("No field's arrows move by a part of a pound", piastreSteps.length === 0, piastreSteps.join(", "));
  // Millimetres on the ID card and seats in a room are not money.
  const notMoney = ["components/ui/money-input.tsx", "app/[locale]/(center)/settings/card/card-style-controls.tsx", "app/[locale]/(center)/settings/rooms/rooms-manager.tsx"];
  const decimals = sources
    .filter(([file, source]) => !notMoney.includes(file) && [...source.matchAll(/<Input\b(?:[^>]|=>)*>/g)].some(([tag]) => /type="number"/.test(tag) && /inputMode="decimal"/.test(tag)))
    .map(([file]) => file);
  check("Every number field for an amount of money is MoneyInput", decimals.length === 0, decimals.join(", "));
  check(
    "MoneyInput and the settings' money field: arrows of 1 from 0, any amount can be typed",
    /<Input min=\{0\} step="any" \{\.\.\.props\} type="number"/.test(read("components/ui/money-input.tsx")) && /step: "any"/.test(read("components/settings/entity-fields.tsx")),
  );
}

function checkNativeSelect() {
  console.log("\nControls");

  const offenders = FILES.filter((file) => {
    if (!file.endsWith(".tsx")) return false;
    return /<select[\s>]/.test(stripComments(read(file)));
  });
  check("No native <select> in app/ or components/", offenders.length === 0, offenders.join(", "));
}

// ── 4. Tokens, not hardcoded colours ────────────────────────────────────────

/**
 * Files allowed to carry a hex literal, each with the reason. Anything not
 * listed here must take its colour from `app/globals.css`.
 */
const HEX_ALLOWLIST: Record<string, string> = {
  "app/[locale]/(admin)/admin/centers/create-center-form.tsx":
    "the new-centre form's default theme colour — the same value as the --brand token, stored as data",
  "app/[locale]/(center)/settings/card/card-style-controls.tsx":
    "ID-card colour swatches and fallbacks — a centre's own card colours are user content, not UI chrome",
  "app/[locale]/layout.tsx":
    "the viewport themeColor for the mobile browser's chrome — the --bg-canvas token's value in each theme, which Next needs as literals (DES, AA3)",
};

/**
 * AA3 (D-AA3-10): files allowed a `white` or `black` utility. Everywhere else a
 * fixed white or black is wrong in one of the two themes: a surface is
 * `bg-surface`, text on navy is `text-text-on-dark-strong`, text on solid red
 * is `text-danger-on`, a switch's thumb is `bg-thumb`.
 */
const WHITE_BLACK_ALLOWLIST: Record<string, string> = {
  "app/[locale]/(center)/settings/card/card-form.tsx":
    "the ID-card editor's selection frame, drawn over the branch's own card, whose colours no theme changes",
};

const COLOUR_UTILITIES = "bg|text|border|ring|outline|divide|fill|stroke|from|to|via|shadow|accent|caret|decoration|placeholder";
const PALETTE_NAMES =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";

function checkTokens() {
  const hexOffenders: string[] = [];
  const arbitrary: string[] = [];
  const palette: string[] = [];

  for (const file of FILES) {
    if (!file.endsWith(".tsx")) continue;
    const source = stripComments(read(file));
    if (/#[0-9a-fA-F]{3,8}\b/.test(source) && !(file in HEX_ALLOWLIST)) hexOffenders.push(file);
    if (new RegExp(`\\b(${COLOUR_UTILITIES})-\\[(#|rgb|hsl|oklch|color)`).test(source)) arbitrary.push(file);
    if (new RegExp(`\\b(${COLOUR_UTILITIES})-(${PALETTE_NAMES})-\\d{2,3}\\b`).test(source)) palette.push(file);
  }

  check("No hex colour outside the justified allowlist", hexOffenders.length === 0, hexOffenders.join(", "));

  // DES (docs/04 §2): text drawn in a status colour uses the darker `-fg`
  // shade — the base shades failed AA on their own tints (amber 1.93:1).
  const baseStatusText = FILES.filter(
    (file) => file.endsWith(".tsx") && /text-(success|warning|danger|info|destructive)(?!-)/.test(stripComments(read(file))),
  );
  check(
    "Status-coloured text uses the -fg shade (text-success-fg …), never the base token",
    baseStatusText.length === 0,
    baseStatusText.join(", "),
  );
  // AA3: a fixed white or black is right in one theme only.
  const whiteBlack = FILES.filter(
    (file) =>
      file.endsWith(".tsx") &&
      !(file in WHITE_BLACK_ALLOWLIST) &&
      new RegExp(`\\b(${COLOUR_UTILITIES})-(white|black)\\b`).test(stripComments(read(file))),
  );
  check("AA3: no bg-white / text-black (any white or black utility) outside the allowlist", whiteBlack.length === 0, whiteBlack.join(", "));
  for (const [file, reason] of Object.entries(WHITE_BLACK_ALLOWLIST)) {
    check(`Allowlisted file still exists: ${file}`, existsSync(join(ROOT, file)), reason);
  }
  check("No arbitrary colour class (bg-[#…], text-[rgb(…)])", arbitrary.length === 0, arbitrary.join(", "));
  check("No palette-scale colour class (bg-green-500, text-slate-900, …)", palette.length === 0, palette.join(", "));

  for (const [file, reason] of Object.entries(HEX_ALLOWLIST)) {
    check(`Allowlisted file still exists: ${file}`, existsSync(join(ROOT, file)), reason);
  }
}

// ── 5. Semantic colours are for status only ─────────────────────────────────

function checkNoDecorativeAccents() {
  console.log("\nKPI cards");

  const statCard = stripComments(read("components/shared/stat-card.tsx"));
  check("StatCard has no accent prop / top-border colour", !/\baccent\b/.test(statCard));

  const offenders = FILES.filter((file) => file.endsWith(".tsx") && /<StatCard\b[^>]*\baccent=/.test(stripComments(read(file)).replace(/\n/g, " ")));
  check("No page passes accent= to a StatCard", offenders.length === 0, offenders.join(", "));

  const dashboard = stripComments(read("app/[locale]/(center)/dashboard/page.tsx"));
  check(
    "The dashboard colours nothing but status badges (no success/warning/info utilities outside <Badge>)",
    !/\b(?:bg|text|border|ring)-(?:success|warning|info|danger)\b/.test(dashboard),
  );
}

// ── 6. Survey coverage and PageHeader ───────────────────────────────────────

/** Pages that are not "a page with a title": signed-out, print, or redirect-only. */
const PAGEHEADER_EXEMPT: Record<string, string> = {
  "app/[locale]/page.tsx":
    "entry point — redirect-only: a signed-in visitor goes home, a signed-out one to Explore (F5), which renders its own heading",
  "app/[locale]/[...rest]/page.tsx": "unknown-path catch-all — calls notFound(), renders nothing (DES)",
  "app/[locale]/(landing)/kayedu/page.tsx":
    "What is KayEdu? (Z14) — a public product page: its hero carries the one h1, in the public shell",
  "app/[locale]/(landing)/terms/page.tsx": "legal page (GO1) — LegalDocument carries the one h1, in the public shell",
  "app/[locale]/(landing)/privacy/page.tsx": "legal page (GO1) — LegalDocument carries the one h1, in the public shell",
  "app/[locale]/(student)/student/profile/page.tsx": "redirect-only (the layout renders the profile form)",
  "app/[locale]/(teacher)/teacher/requests/[id]/page.tsx": "redirect-only (BUG5) — a notice about a request opens the list that shows it",
  "app/[locale]/(auth)/login/page.tsx": "signed-out screen — AuthCard carries the heading",
  "app/[locale]/(auth)/register/page.tsx": "signed-out screen — AuthCard carries the heading",
  "app/[locale]/(auth)/invite/[token]/page.tsx": "signed-out screen — AuthCard carries the heading",
  "app/[locale]/(auth)/select-center/page.tsx": "signed-out screen — AuthCard carries the heading",
  "app/[locale]/(auth)/account-pending/page.tsx": "signed-out screen — AuthCard carries the heading",
  "app/[locale]/(auth)/family/join/page.tsx": "auth screen (F3, guests too) — AuthCard carries the heading",
  "app/[locale]/(auth)/assistant-join/page.tsx": "auth screen (W7a, guests too) — AuthCard carries the heading",
  "app/[locale]/(auth)/workspace-join/page.tsx": "auth screen (W10, guests too) — AuthCard carries the heading",
  "app/[locale]/(auth)/join/[token]/page.tsx": "auth screen (AA10 registration link, guests too) — AuthCard carries the heading",
  "app/[locale]/(auth)/forgot-password/page.tsx": "signed-out screen (GO2) — AuthCard carries the heading",
  "app/[locale]/(auth)/reset-password/page.tsx": "auth screen (GO2, a visit a reset link opened) — AuthCard carries the heading",
  "app/[locale]/(auth)/confirm-phone/page.tsx": "auth screen (GO2, after sign-up or from Account) — AuthCard carries the heading",
  "app/[locale]/(auth)/your-centers/page.tsx": "auth screen (GO3, after the phone is confirmed, or from a card or a notice) — AuthCard carries the heading",
  "app/[locale]/(restricted)/account-suspended/page.tsx": "restricted screen (Y19) in the signed-out frame — AuthCard carries the heading",
  "app/[locale]/(restricted)/change-password/page.tsx": "restricted screen (Y19) in the signed-out frame — AuthCard carries the heading",
  "app/[locale]/(restricted)/accept-terms/page.tsx": "restricted screen (GO1) in the signed-out frame — AuthCard carries the heading",
  "app/[locale]/(print)/sessions/[id]/print/page.tsx": "print sheet — no app chrome",
  "app/[locale]/(print)/schedule/print/page.tsx": "print sheet — no app chrome (BUG10, the week for the wall)",
  "app/[locale]/(print)/students/[id]/card/page.tsx": "print sheet — no app chrome",
  "app/[locale]/(print)/students/[id]/paper/page.tsx": "print sheet — no app chrome",
  "app/[locale]/(print)/teacher/sessions/[id]/print/page.tsx": "print sheet — no app chrome",
  "app/[locale]/(print)/settlements/[sessionId]/slip/page.tsx": "print sheet — no app chrome (Y12 payment slip)",
  "app/[locale]/(print)/teacher/settlements/[sessionId]/slip/page.tsx": "print sheet — no app chrome (AA7, the teacher's own slip)",
  "app/[locale]/(print)/workbooks/[id]/sales/[saleId]/receipt/page.tsx": "print sheet — no app chrome (Y13 workbook sale receipt)",
  "app/[locale]/(print)/students/[id]/report/page.tsx": "print sheet — no app chrome (ADD4, the report for the parent)",
  "app/[locale]/(print)/classes/[id]/report/page.tsx": "print sheet — no app chrome (ADD4, a report for each student of the class)",
  "app/[locale]/(print)/parent/performance/report/page.tsx": "print sheet — no app chrome (ADD4, the parent's own copy)",
  "app/[locale]/(print)/teacher/workspaces/[id]/students/[studentId]/report/page.tsx": "print sheet — no app chrome (ADD4, a private student's report)",
  "app/[locale]/(print)/teacher/workspaces/[id]/classes/[classId]/report/page.tsx": "print sheet — no app chrome (ADD4, a private class's reports)",
  "app/[locale]/(print)/admin/billing/payments/[id]/receipt/page.tsx": "print sheet — no app chrome (D-SUB-7 KayEdu's own receipt)",
  "app/[locale]/(print)/teacher/workspaces/[id]/workbooks/[bookId]/sales/[saleId]/receipt/page.tsx": "print sheet — no app chrome (Z8 workspace sale receipt)",
};

/**
 * True when the page renders `<Name` for a component it imports from a repo
 * module (the `@/` alias or a relative path) whose source renders `<PageHeader`.
 * One level only: a view that itself delegates the header is not followed.
 */
function rendersViewWithPageHeader(page: string, source: string): boolean {
  const imports = source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g);
  for (const [, names, specifier] of imports) {
    let base: string;
    if (specifier.startsWith("@/")) base = specifier.slice(2);
    else if (specifier.startsWith(".")) base = norm(join(page, "..", specifier));
    else continue;
    const file = [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`].find((candidate) => existsSync(join(ROOT, candidate)));
    if (!file || !/<PageHeader\b/.test(read(file))) continue;
    const rendered = names
      .split(",")
      .map((name) => name.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop()!)
      .filter(Boolean)
      .some((name) => new RegExp(`<${name}\\b`).test(source));
    if (rendered) return true;
  }
  return false;
}

function checkPages() {
  console.log("\nPages");

  const pages = FILES.filter((file) => file.endsWith("/page.tsx") && file.startsWith("app/[locale]/"));
  const survey = read("docs/06-design-pass-survey.md");

  const unsurveyed = pages.filter((page) => !survey.includes(page));
  check(
    `docs/06-design-pass-survey.md covers every page (${pages.length})`,
    unsurveyed.length === 0,
    unsurveyed.join(", "),
  );

  const missing: string[] = [];
  for (const page of pages) {
    if (page in PAGEHEADER_EXEMPT) continue;
    const pageSource = read(page);
    if (/<PageHeader\b/.test(pageSource)) continue;
    // Z6/Z7 old -> new: a page may render a shared view that opens with PageHeader
    // (Workbooks and Codes share `WorkbookListView` / `WorkbookDetailView`,
    // the teacher's two pages `TeacherProductsView`): followed one import deep.
    if (rendersViewWithPageHeader(page, pageSource)) continue;
    // A route group's (or the settings section's) layout may supply it.
    const segments = page.split("/");
    let covered = false;
    for (let depth = segments.length - 1; depth >= 2; depth -= 1) {
      const layout = [...segments.slice(0, depth), "layout.tsx"].join("/");
      if (existsSync(join(ROOT, layout)) && /<PageHeader\b/.test(read(layout))) {
        covered = true;
        break;
      }
    }
    if (!covered) missing.push(page);
  }
  check("Every non-exempt page opens with PageHeader (itself or via its layout)", missing.length === 0, missing.join(", "));

  for (const exempt of Object.keys(PAGEHEADER_EXEMPT)) {
    check(`Exempt page still exists: ${exempt}`, existsSync(join(ROOT, exempt)));
  }
}

// ── 7. One name for the centre across the shell ─────────────────────────────

function checkShellBrandName() {
  console.log("\nShell branding");

  const shell = stripComments(read("components/shell/app-shell.tsx"));
  const flatShell = shell.replace(/\n/g, " ");
  check("The sidebar avatar takes brand.name", /<BrandAvatar[^>]*\bname=\{brand\.name\}/.test(flatShell));
  check("The branch switcher takes brand.name", /<BranchSwitcher[^>]*\bactiveName=\{brand\.name\}/.test(flatShell));
  // Y23 (D-Y23): where there is no branch the label is KayEdu's logo, otherwise brand.name.
  // Z3 (D-Z03 item 2) old -> new: the name sits in its own wrapping <span title={brand.name}>
  // (two lines at 375px, an ellipsis below it) instead of bare text — same rule, new markup.
  check(
    "The header's own label is brand.name (KayEdu's logo where the brand is the platform's)",
    // AA3: the platform's side also shows the mark alone on a phone with the role switcher.
    // UI1 old -> new: the logo may carry a className (its widest width on a phone).
    // BUG9 old -> new: the full logo at every width, tall as the bar (allowed 1, the logo's sizes).
    /\{brand\.platform \? \([\s\S]{0,400}?<KayEduLogo size="md"[^>]*\/>[\s\S]{0,80}?\) : \(\s*<span\s+title=\{brand\.name\}[^>]*>\s*\{brand\.name\}\s*<\/span>\s*\)\}\s*<\/span>/.test(shell),
  );

  // `name.charAt(0)` (half a surrogate pair, takes a quote mark, ignores the
  // generic-word rule) is what once made two screens disagree with the
  // sidebar about a centre's initial. `BrandAvatar` is the only way to draw one.
  const rawInitials = FILES.filter(
    (file) => file.endsWith(".tsx") && /\.name\.trim\(\)\.charAt\(0\)/.test(stripComments(read(file))),
  );
  check("No screen derives a centre initial with name.charAt(0)", rawInitials.length === 0, rawInitials.join(", "));
}

// ── 8. Initials: the first letter of the displayed name ─────────────────────

function checkInitials() {
  console.log("\nInitials");

  const cases: [string, string, string][] = [
    // [name as displayed, expected, why]
    ["مركز النور", "م", "Arabic: no skipping of the generic word مركز"],
    ["النور", "ا", "Arabic: the literal first letter (the article ال is not skipped either)"],
    ["أحمد علي", "أ", "Arabic person: the hamza stays on the letter"],
    ["Nour Academy", "N", "Latin: first letter"],
    ["Academy of Nour", "A", "Latin: a generic leading word is not skipped"],
    ["The Nile School", "T", "Latin: 'The' is not skipped"],
    ["nour", "N", "Latin: upper-cased"],
    ['"نور"', "ن", "a leading quote mark is not the initial"],
    ["  (Nour)", "N", "leading whitespace and a bracket are not the initial"],
    ["\u{1D4D0}bc", "\u{1D4D0}", "astral code point is kept whole, not half a surrogate"],
    ["7 Stars", "7", "a digit counts"],
    ["", "?", "empty"],
    ["—", "?", "no letter or digit at all"],
  ];
  for (const [name, expected, why] of cases) {
    check(
      `nameInitial(${JSON.stringify(name)}) = ${expected} — ${why}`,
      nameInitial(name) === expected,
      `got ${nameInitial(name)}`,
    );
  }

  check("centerInitial is the same rule as nameInitial", centerInitial === nameInitial);
  check(
    "centerInitial('مركز النور') = م (the sidebar shows the first letter it displays)",
    centerInitial("مركز النور") === "م",
  );
  check("personInitials('Mona', 'Salem') = MS", personInitials("Mona", "Salem") === "MS");
  check("personInitials('منى', 'سالم') = مس", personInitials("منى", "سالم") === "مس");
  check("personInitials('Mona', '-') = M (single-name placeholder)", personInitials("Mona", "-") === "M");

  const source = stripComments(read("lib/initials.ts"));
  check("lib/initials.ts has no generic-word list", !/GENERIC|academy|مركز/i.test(source));

  for (const file of ["components/shared/brand-avatar.tsx", "components/shared/person-avatar.tsx"]) {
    check(`${file} takes its letter from lib/initials.ts`, /from\s+["']@\/lib\/initials["']/.test(read(file)));
  }
}

// ── Z12. Person names (D-Z12) ───────────────────────────────────────────────

/** A raw person-name join in source: a template interpolating a name part, two parts side by side in JSX, or an array join. */
const RAW_NAME_PATTERNS: RegExp[] = [
  /\$\{[^}]*\.(?:parentF|parentL|f|l)(?:irst|ast)Name(?:Ar)?\b[^}]*\}/,
  /\{[\w.?!]+\.(?:first|parentFirst)Name(?:Ar)?\}\s*\{?["' ]*\}?\s*\{[\w.?!]+\.(?:last|parentLast)Name(?:Ar)?\}/,
  /\[[\w.?!]+\.(?:first|parentFirst)Name(?:Ar)?,\s*[\w.?!]+\.(?:last|parentLast)Name(?:Ar)?\]/,
];

export function rawNameJoin(source: string): string | null {
  for (const pattern of RAW_NAME_PATTERNS) {
    const hit = source.match(pattern);
    if (hit) return hit[0];
  }
  return null;
}

/** A name input posted outside the shared name block. */
const NAME_INPUT = /name=["'](?:parent)?(?:F|f)irstName(?:Ar)?["']|name=["'](?:parent)?(?:L|l)astName(?:Ar)?["']/;

function checkPersonNames() {
  console.log("\nPerson names (Z12)");
  const flagged = [
    "<p>{`${user.firstName} ${user.lastName}`}</p>",
    "<span>{row.firstName} {row.lastName}</span>",
    "const n = [student.parentFirstName, student.parentLastName].join(' ');",
    "title={`${a.firstNameAr} ${a.lastNameAr}`}",
  ];
  const fine = [
    "<p>{displayName(user, locale)}</p>",
    "<NamePairFields values={{ firstName, lastName }} />",
    "firstName={account.firstName}",
  ];
  check(
    "The raw-name rule flags template, JSX and array joins and passes displayName",
    flagged.every((line) => rawNameJoin(line) !== null) && fine.every((line) => rawNameJoin(line) === null),
    `missed: ${flagged.filter((line) => rawNameJoin(line) === null).join(" | ")}; false: ${fine.filter((line) => rawNameJoin(line) !== null).join(" | ")}`,
  );

  const offenders = FILES.filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ file, hit: rawNameJoin(stripComments(read(file))) }))
    .filter((row) => row.hit !== null);
  check(
    "No .tsx builds a person's name from its parts — every display goes through lib/person-name.ts's displayName",
    offenders.length === 0,
    offenders.map((row) => `${row.file}: ${row.hit}`).join("; "),
  );

  const inputs = FILES.filter((file) => file.endsWith(".tsx") && file !== "components/shared/name-pair-fields.tsx").filter(
    (file) => NAME_INPUT.test(stripComments(read(file))),
  );
  check(
    "Every form types a name through NamePairFields (English + Arabic, both required)",
    inputs.length === 0,
    inputs.join(", "),
  );
  const block = read("components/shared/name-pair-fields.tsx");
  check(
    "NamePairFields renders the English pair LTR and the Arabic pair RTL",
    /dir=\{script === "en" \? "ltr" : "rtl"\}/.test(block) && /lang=\{script\}/.test(block),
  );
  check(
    "lib/identity.ts no longer exports a one-language name join (fullName/localName)",
    !/export function (fullName|localName)\b/.test(read("lib/identity.ts")),
  );
}

/**
 * AA1 (D-AA1) — a branch's or a center's name rendered raw: `center.name` or
 * `organization.name` (any path ending in one) in a `.tsx` shows one language
 * in both locales. The one exception is a form that edits the stored value,
 * marked on the spot: `name={center.name /* raw: … *\/}`.
 */
const RAW_BRANCH_NAME = /\b(?:center|organization|org)\??\.name\b(?!\s*\/\* raw:)/;

export function rawBranchName(source: string): string | null {
  return source.match(RAW_BRANCH_NAME)?.[0] ?? null;
}

function checkBranchNames() {
  console.log("\nBranch and center names (AA1)");
  const flagged = [
    "<CardTitle>{ctx.center.name}</CardTitle>",
    "title={organization.name}",
    "branch: row.center?.name",
    "label: org.name,",
  ];
  const fine = [
    "<p>{branchName(ctx.center, locale)}</p>",
    "{orgName(organization, locale)}",
    "name={center.name /* raw: the stored value is what is edited */}",
    "<span>{center.nameEn}</span>",
  ];
  check(
    "The raw branch-name rule flags center.name / organization.name and passes the resolvers and a marked edit field",
    flagged.every((line) => rawBranchName(line) !== null) && fine.every((line) => rawBranchName(line) === null),
    `missed: ${flagged.filter((line) => rawBranchName(line) === null).join(" | ")}; false: ${fine.filter((line) => rawBranchName(line) !== null).join(" | ")}`,
  );
  // Line and doc comments are dropped; an inline `/* raw: … *\/` marker must stay readable here.
  const withoutProse = (source: string) => source.replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const offenders = FILES.filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ file, hit: rawBranchName(withoutProse(read(file))) }))
    .filter((row) => row.hit !== null);
  check(
    "No .tsx renders a branch's or a center's raw name — every display goes through lib/branch-name.ts",
    offenders.length === 0,
    offenders.map((row) => `${row.file}: ${row.hit}`).join("; "),
  );
  const resolver = read("lib/branch-name.ts");
  check(
    "branchName and orgName need nameEn in the type, so a query that forgot it does not compile",
    /export type BilingualName = \{ name: string; nameEn: string \| null \};/.test(resolver),
  );
}

// ── 9. Detail pages ─────────────────────────────────────────────────────────

const DETAIL_PAGES = [
  "app/[locale]/(center)/classes/[id]/page.tsx",
  "app/[locale]/(center)/sessions/[id]/page.tsx",
  "app/[locale]/(center)/teachers/[id]/page.tsx",
  "app/[locale]/(center)/students/[id]/page.tsx",
];

/** Detail routes with their own chrome: printed sheets have the print toolbar, tokens and taking screens no list; a request's page only redirects (BUG5). */
const NO_BACK = [/\(print\)\//, /\(auth\)\//, /\(teacher\)\/teacher\/requests\//];
/** A detail page whose Back is drawn by the one view it renders. */
const BACK_IN_VIEW = /<WorkbookDetailView\b/;

/** AA1 (D-AA1): a page at `…/[id]` (its last segment an id) always has the Back control. */
function checkBackLinks() {
  const visit = (path: string, href = path): Visit => ({ path, href, raw: `/en${href}` });
  const list = nextTrail(nextTrail(EMPTY_TRAIL, visit("/dashboard"), false), visit("/students", "/students?grade=g1"), false);
  const detail = nextTrail(list, visit("/students/1"), false);
  check("Back from a page opened from its list steps back in history (filters kept)", backStep(detail, "/students")?.kind === "history");
  const tabbed = nextTrail(detail, visit("/students/1", "/students/1?tab=payments"), false);
  const step = backStep(tabbed, "/students");
  check("…after a tab on the page itself, it opens the list at its remembered address", step?.kind === "href" && step.href === "/students?grade=g1");
  const popped = backStep(nextTrail(list, visit("/students/1"), true), "/students");
  check("…and never steps back when the page was reached with the browser's own Back or Forward", popped?.kind === "href");
  check(
    "Back from anywhere else, or after a reload, is the list's plain URL",
    backStep(detail, "/teachers") === null && backStep(nextTrail(EMPTY_TRAIL, visit("/students/1"), false), "/students") === null,
  );
  const missing = FILES.filter((file) => /\/\[(?!\.)[^/\]]+\]\/page\.tsx$/.test(file) && !/\[(?:locale|teacherId)\]\/page\.tsx$/.test(file))
    .filter((file) => !NO_BACK.some((pattern) => pattern.test(file)))
    .filter((file) => {
      const source = stripComments(read(file));
      if (/\bback=|<BackLink\b/.test(source) || BACK_IN_VIEW.test(source)) return false;
      // A section drawn under a layout that already has the Back control (a workspace's first tab).
      const layout = file.replace(/page\.tsx$/, "layout.tsx");
      return !(existsSync(join(ROOT, layout)) && /\bback=/.test(read(layout)));
    });
  check("Every detail page has the one Back control (PageHeader back, or BackLink)", missing.length === 0, missing.join(", "));
}

function checkDetailPages() {
  console.log("\nDetail pages");

  for (const page of DETAIL_PAGES) {
    const source = stripComments(read(page));
    check(`${page} opens with <PageHeader>`, /<PageHeader\b/.test(source));
    check(`${page} lays out with <DetailLayout>`, /<DetailLayout\b/.test(source));
    check(`${page} links back through PageHeader's back prop`, /\bback=\{\{/.test(source));
    check(`${page} hand-rolls no two-column grid`, !/xl:grid-cols-|lg:grid-cols-\[/.test(source));
    check(`${page} uses no raw <Card> (DetailCard carries the card)`, !/<Card\b/.test(source));
  }

  // The verbs are one ActionBar in the header, on the pages that have verbs.
  for (const page of [DETAIL_PAGES[0], DETAIL_PAGES[1], DETAIL_PAGES[3]]) {
    const flat = stripComments(read(page)).replace(/\n/g, " ");
    check(`${page} puts its verbs in <ActionBar inHeader>`, /<ActionBar\s+inHeader\b/.test(flat));
  }

  const layout = stripComments(read("components/shared/detail-layout.tsx"));
  // Y23 (D-Y23): the split default moved from lg to xl — below it the side cards sit
  // under the main column in a two-up grid. `lg` stays available as a prop.
  check(
    "DetailLayout is main (2fr) + side (1fr) from xl (lg when a page asks)",
    /xl:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)\]/.test(layout) &&
      /lg:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)\]/.test(layout) &&
      /split = "xl"/.test(layout),
  );
  check("DetailLayout is one column below its split", !/(^|[\s"`])grid-cols-\[/.test(layout));

  const header = stripComments(read("components/shared/page-header.tsx"));
  check(
    "PageHeader supports back / leading / meta",
    /\bback\b/.test(header) && /\bleading\b/.test(header) && /\bmeta\b/.test(header),
  );
  // AA1 (D-AA1, old → new): the arrow moved into the one Back control PageHeader renders.
  check("PageHeader's back is the shared BackLink", /<BackLink\b/.test(header));
  check("BackLink's arrow mirrors in Arabic", /rtl:-scale-x-100/.test(read("components/shared/back-link.tsx")));
  checkBackLinks();

  // Delete is a danger zone at the foot, not a button beside Save.
  for (const form of [
    "app/[locale]/(center)/students/[id]/student-profile-form.tsx",
    "app/[locale]/(center)/teachers/[id]/teacher-profile-form.tsx",
  ]) {
    const source = stripComments(read(form));
    check(`${form} no longer carries Delete`, !/delete(Student|Teacher)Action|confirmingDelete|canDelete/.test(source));
  }
  for (const page of [DETAIL_PAGES[2], DETAIL_PAGES[3]]) {
    const source = stripComments(read(page));
    check(
      `${page} renders the danger zone (DeleteRecordCard) only behind its delete permission`,
      /ctxCan\(ctx,\s*"(student|teacher)\.delete"\)[\s\S]{0,40}<DeleteRecordCard/.test(source),
    );
  }
  check(
    "The class page keeps Delete/Deactivate in the Edit class dialog (unchanged)",
    /deleteClassAction/.test(stripComments(read("app/[locale]/(center)/classes/[id]/class-profile-form.tsx"))),
  );

  const session = stripComments(read(DETAIL_PAGES[1]));
  check(
    "The session page still gates End session, Delete session and the lifecycle verbs behind the same conditions",
    /canEnd\s*=\s*!rosterReadOnly\s*&&\s*displayStatus === "LIVE"\s*&&\s*ctxCan\(ctx,\s*"session\.close"\)/.test(session) &&
      /canDelete\s*=\s*deleteBlockers !== null && deleteBlockers\.length === 0/.test(session) &&
      /locked=\{rosterReadOnly\}/.test(session),
  );
}

// ── 10. Add student / Add teacher dialogs ───────────────────────────────────

function checkAddDialogs() {
  console.log("\nAdd dialogs");

  const dialogs: [string, string][] = [
    ["app/[locale]/(center)/students/add-student-dialog.tsx", "app/[locale]/(center)/students/student-form.tsx"],
    ["app/[locale]/(center)/teachers/add-teacher-dialog.tsx", "app/[locale]/(center)/teachers/teacher-form.tsx"],
  ];
  for (const [launcher, form] of dialogs) {
    const launcherSource = stripComments(read(launcher));
    const formSource = stripComments(read(form));
    check(`${launcher} mounts through DialogLauncher (fresh on every open)`, /<DialogLauncher\b/.test(launcherSource));
    check(`${launcher} does not use the bare Dialog primitives`, !/components\/ui\/dialog/.test(launcherSource));
    check(`${form} is the shared <DialogShell>`, /<DialogShell\b/.test(formSource));
    check(
      `${form} is built from <FormSection>s in <DialogSections>`,
      /<FormSection\b/.test(formSource) && /<DialogSections>/.test(formSource),
    );
    check(
      `${form} has Cancel + a primary in the shell footer (cancelLabel / submitLabel)`,
      /cancelLabel=/.test(formSource) && /submitLabel=/.test(formSource),
    );
    check(
      `${form} keeps what was typed on a refused submit (startTransition, not <form action>)`,
      /startTransition\(\(\) => formAction\(formData\)\)/.test(formSource) && !/<form\b[^>]*\baction=/.test(formSource),
    );
  }

  const studentForm = stripComments(read(dialogs[0][1])).replace(/\n/g, " ");
  check(
    "Add student: the match panel is passed to ContactFields' belowPhone slot",
    /belowPhone=\{[\s\S]*<MatchPanel\b/.test(studentForm),
  );
  check(
    "Add student: the primary is held back while a match, the grade and system question, or \"the same person?\" waits",
    /submitDisabled=\{match !== null \|\| warning !== null \|\| samePerson\.panel !== null\}/.test(studentForm),
  );
  const newTeacherFields = stripComments(read("components/center/new-teacher-fields.tsx")).replace(/\n/g, " ");
  check(
    "Add teacher: the match panel is passed to ContactFields' belowPhone slot",
    /belowPhone=\{[\s\S]*<MatchPanel\b/.test(newTeacherFields),
  );

  const contact = stripComments(read("components/center/contact-fields.tsx"));
  const phoneAt = contact.indexOf("-phone`}");
  const altAt = contact.indexOf("-altPhone`}");
  const belowAt = contact.indexOf("belowPhone ?");
  const emailAt = contact.indexOf("-email`}");
  check(
    "ContactFields renders the phone, then the alternate, then belowPhone, then the email",
    phoneAt > 0 && phoneAt < altAt && altAt < belowAt && belowAt < emailAt,
  );

  const match = stripComments(read("components/center/match-panel.tsx"));
  check(
    "The match panel's affirmative action is its own solid button (not a SubmitButton)",
    /<Button\s+type="submit"/.test(match) && !/SubmitButton/.test(match),
  );
}


// ── 10. Centring never mixes a logical inset with a physical translate (SYS) ─
// `start-1/2` resolves to `right: 50%` in Arabic while `-translate-x-1/2`
// always moves left — every dialog sat half its width off-centre in RTL.
// Centre with symmetric insets + auto margins, or translate on both axes
// with a physical-free layout.

function checkRtlCentring() {
  const offenders = FILES.filter((file) => {
    const source = stripComments(readSource(join(ROOT, file)));
    return /(?:^|[\s"'`])(?:\w+:)*(?:start|end)-1\/2/.test(source) && /-?translate-x-/.test(source);
  });
  check(
    "No element is centred with a logical start/end-1/2 plus a physical translate-x (RTL off-centre, SYS)",
    offenders.length === 0,
    offenders.join(", "),
  );
}

// ── 11. Every mutation answers (DES Phase 3, docs/04 §14.2) ─────────────────

/** Route groups under app/[locale]: each keeps a way out of its own failures. */
function checkRouteGroupBoundaries() {
  const base = join(ROOT, "app", "[locale]");
  const groups = readdirSync(base).filter(
    (entry) => /^\(.+\)$/.test(entry) && statSync(join(base, entry)).isDirectory(),
  );
  const missing = groups.flatMap((group) =>
    ["error.tsx", "not-found.tsx"]
      .filter((file) => !existsSync(join(base, group, file)))
      .map((file) => `${group}/${file}`),
  );
  check(
    `Every route group has error.tsx and not-found.tsx (${groups.length} groups)`,
    groups.length > 0 && missing.length === 0,
    missing.join(", "),
  );

  // Z1 (D-Z01): every boundary reports itself to the server log under its own name.
  const boundaries = [
    { name: "[locale]", file: join(base, "error.tsx") },
    ...groups.map((group) => ({ name: group, file: join(base, group, "error.tsx") })),
  ].filter(({ file }) => existsSync(file));
  const unnamed = boundaries
    .filter(({ name, file }) => !readSource(file).includes(`<ErrorState boundary="${name}"`))
    .map(({ name }) => name);
  const listed = [...ERROR_BOUNDARIES].sort().join();
  check(
    `Every error.tsx passes its own boundary name to ErrorState, and ERROR_BOUNDARIES lists exactly them (${boundaries.length})`,
    unnamed.length === 0 && listed === boundaries.map(({ name }) => name).sort().join(),
    unnamed.length > 0 ? `unnamed: ${unnamed.join(", ")}` : `list: ${listed}`,
  );
  const state = stripComments(readSource(join(ROOT, "components/shared/error-state.tsx")));
  check(
    "ErrorState reports the boundary, digest and error class (never the message) to the server once per error",
    /reportBoundaryErrorAction\(\{ boundary, digest: error\.digest, name: error\.name \}\)/.test(state) &&
      /\}, \[boundary, error\]\)/.test(state),
  );
}

/**
 * Form state comes from `useGuardedActionState` (a network failure becomes a
 * Retry toast), and every state it returns is reported: a toast through
 * `useActionFeedback`, or the state's own error/status/field errors rendered.
 */
function checkActionsReport() {
  const plain: string[] = [];
  const unreported: string[] = [];
  for (const file of FILES) {
    if (!file.endsWith(".tsx")) continue;
    const source = stripComments(readSource(join(ROOT, file)));
    if (/\buseActionState\(/.test(source)) plain.push(file);
    for (const match of source.matchAll(/const\s*\[\s*(\w+)\s*,[^\]]*\]\s*=\s*useGuardedActionState\(/g)) {
      const name = match[1];
      const isReported = (n: string) =>
        new RegExp(`\\b${n}\\.(error|status|fieldErrors)\\b`).test(source) ||
        new RegExp(`useActionFeedback\\(\\s*${n}\\b`).test(source);
      // Two modes of one form merged into one state (`const state = a ? x : y`).
      const aliases = [...source.matchAll(new RegExp(`const\\s+(\\w+)\\s*(?::[^=]+)?=[^;]*\\b${name}\\b`, "g"))].map(
        (alias) => alias[1],
      );
      // BUG2: the state while it is still about what the form asks — the `answer` a hook
      // hands back for it (`useSlotAnswer`, or a form's own hook around it), under its own name.
      for (const shown of source.matchAll(new RegExp(`const\\s*\\{[^}]*\\banswer(?::\\s*(\\w+))?[^}]*\\}\\s*=\\s*use\\w+\\([^;]*\\b${name}\\b`, "g"))) {
        aliases.push(shown[1] ?? "answer");
      }
      if (!isReported(name) && !aliases.some(isReported)) unreported.push(`${file} (${name})`);
    }
  }
  check(
    "Form state comes from useGuardedActionState, never a bare useActionState (network failures are retryable)",
    plain.length === 0,
    plain.join(", "),
  );
  check(
    "Every action state is reported — a toast, or its error/status rendered (no silent mutation)",
    unreported.length === 0,
    unreported.join(", "),
  );
}

/**
 * UP1 (D-UP1-1): what sends an action and says nothing by the usual way, each with
 * its reason. `success`: no toast after it is done. `error`: said by another part.
 */
const QUIET_SENDERS: Record<string, { success?: string; error?: string }> = {
  "app/[locale]/(admin)/admin/billing/billing-dialogs.tsx result[0]": { error: "the dialogs that use the hook show the line" },
  "app/[locale]/(admin)/admin/centers/support-open-dialog.tsx state": { success: "opens the branch, with support mode's banner" },
  "app/[locale]/(admin)/admin/users/user-support.tsx state": { success: "the card turns into the temporary password, shown once" },
  "app/[locale]/(auth)/forgot-password/forgot-password-form.tsx state": { success: "the page turns into the next step (type the code, or look in the email)" },
  "app/[locale]/(auth)/invite/[token]/accept-invitation-form.tsx state": { success: "useAcceptedInvitation says it, with the role and the branch" },
  "app/[locale]/(auth)/login/login-form.tsx state": { success: "goes into the app" },
  "app/[locale]/(auth)/register/register-form.tsx state": { success: "goes into the app, or turns into \"Check your email\"" },
  "app/[locale]/(center)/settlements/pay-teacher-button.tsx state": { success: "usePaidToast says the amount" },
  "app/[locale]/(student)/student/assessments/start-attempt.tsx state": { success: "opens the exam" },
  "app/[locale]/account/family-controls.tsx ": { error: "the two dialogs that use the hook show the line" },
  "components/admin/workspace-view-open.tsx state": { success: "opens the workspace, with the view's banner" },
  "components/assistants/join-assistant-form.tsx preview": { success: "a look at the code: the window asks to confirm" },
  "components/workspaces/join-workspace-form.tsx preview": { success: "a look at the code: the window asks to confirm" },
  "components/teacher/add-own-student.tsx found": { success: "a search: the students it found" },
  "components/teacher/bring-from-lists.tsx state": { success: "the card turns into the list of who was added and who was not" },
  "components/teacher/workspaces/workspace-join-link-card.tsx state": { success: "the card turns into the link, shown once" },
};

/** UP1: actions called without a hook, each with what the person sees. Anything else uses `useGuardedActionState`. */
const DIRECT_CALLS: Record<string, string> = {
  listCopyClassesAction: "read", previewClassCopyAction: "read", copyClassAction: "the window turns into the list of copies",
  previewHolidayAddAction: "read", previewHolidayRemovalAction: "read", addHolidayAction: "toast", removeHolidayAction: "toast",
  resolveReceptionInputAction: "read", resolveReceptionStudentAction: "read", searchAddAttendeeCandidatesAction: "read",
  saveWeeklyHoursAction: "toast", repeatSpecialDayAction: "toast", deleteSpecialDayAction: "toast", updateSpecialDayAction: "toast", saveSpecialDaysAction: "toast",
  removeMemberAction: "toast", setDefaultExperienceAction: "toast", submitAttemptAction: "toast",
  endTermClassesAction: "the window turns into what was ended", previewStudentBulkAction: "read", previewStudentLeavingAction: "read",
  saveAnswerAction: "\"Saved\" beside the timer, for every answer", attemptHeartbeatAction: "no button",
  addToFutureSessionAction: "the panel's caller says it: a toast, or the desk's result in its place",
  checkInAction: "the panel's caller says it: a toast, or the desk's result in its place",
  grantPremiumAction: "the one action its hook is given", extendPremiumAction: "the one action its hook is given",
  revokePremiumAction: "the one action its hook is given", lookupPremiumAccountAction: "read",
  assistantWorkspaceCheckBuyerAction: "read", assistantWorkspaceSearchBuyersAction: "read", assistantWorkspaceSessionBuyersAction: "read",
  workspaceCheckWorkbookBuyerAction: "read", workspaceSearchWorkbookBuyersAction: "read", workspaceSessionWorkbookBuyersAction: "read",
  previewDiscountAction: "read", lookupPersonByPhoneAction: "read", requestTermsAction: "read", loadNotificationPanelAction: "read",
  reportBoundaryErrorAction: "no button", forgetStaleExperienceAction: "no button",
  saveOwnLocaleAction: "the page changes its language", saveOwnThemeAction: "the page changes its colours",
};

/** UP1: forms that post to an action themselves. Each leads to another page. */
const PLAIN_FORMS = new Set([
  "signOutAction", "selectCenterAction", "selectTeacherBranchAction", "switchExperienceAction",
  "exitSupportAction", "exitWorkspaceViewAction", "openNotificationAction", "remindYearLaterAction",
]);

/** UP1 (D-UP1-1, docs/04 §14.2): every button that sends something says what happened, where the person is. */
function checkEveryAnswerIsSeen() {
  console.log("\nEvery save is seen (UP1)");
  const { senders, direct, forms } = findSenders(ROOT);
  const quiet = (sender: Sender) => QUIET_SENDERS[`${sender.file} ${sender.state}`] ?? {};
  const where = (sender: Sender) => `${sender.file}:${sender.line} (${sender.state || sender.by})`;
  const noSuccess = senders.filter((sender) => !sender.success && !quiet(sender).success);
  const noError = senders.filter((sender) => !sender.error && !quiet(sender).error);
  check(
    `Every action says it is done: a toast, or a reason here (${senders.length} places)`,
    senders.length > 200 && noSuccess.length === 0,
    noSuccess.map(where).join(", "),
  );
  check("Every action says why it was refused: a toast, and the line beside the button", noError.length === 0, noError.map(where).join(", "));
  const unknown = direct.filter((call) => !(call.by in DIRECT_CALLS));
  check("An action is called without the hook only where this list says what the person sees", unknown.length === 0, unknown.map(where).join(", "));
  const plain = forms.filter((form) => !PLAIN_FORMS.has(form.by));
  check("A form posts to an action by itself only when it leads to another page", plain.length === 0, plain.map(where).join(", "));
  const used = new Set(senders.map((sender) => `${sender.file} ${sender.state}`));
  const stale = Object.keys(QUIET_SENDERS).filter((key) => !used.has(key));
  check("The list of quiet places names only places that exist", stale.length === 0, stale.join(", "));

  // A refusal shown by `FormMessage` alone is a line that may be out of sight.
  const lines = FILES.filter((file) => file.endsWith(".tsx")).flatMap((file) =>
    [...stripComments(readSource(join(ROOT, file))).matchAll(/<FormMessage(?: className="[^"]*")?>\{\w+(?:\.has\([^)]*\) \? \w+)?\(\w*[sS]tate\.error\b/g)].map(() => file),
  );
  check("An answer's refusal is an AnswerMessage (the line and the toast), never a FormMessage alone", lines.length === 0, lines.join(", "));
  const silentBars = FILES.filter((file) => file.endsWith(".tsx")).filter((file) => {
    const source = stripComments(readSource(join(ROOT, file)));
    return /<div[^>]*className="sticky bottom-0/.test(source) && !/data-bottom-bar/.test(source) && !BARS_IN_A_POPOVER.has(file);
  });
  check("Every bar fixed at the bottom is marked, so a toast stands above it", silentBars.length === 0, silentBars.join(", "));
}

const BARS_IN_A_POPOVER = new Set(["components/shared/date-filter.tsx"]);

/** The auth actions that end in `redirect()` — they never return to a form. */
const VOID_ACTION_ALLOWLIST: Record<string, string> = {
  signOutAction: "ends in redirect() to the sign-in page",
  selectCenterAction: "ends in redirect() into the chosen branch",
  selectTeacherBranchAction: "ends in redirect() back into the teacher portal (U7)",
  switchExperienceAction: "ends in redirect() into the chosen experience's landing page (W5)",
  exitSupportAction: "ends in redirect() to the branch's admin page (Y20); the banner's Exit has nothing to report back",
  exitWorkspaceViewAction:
    "ends in redirect() to the teacher's admin page (AA10, D-AA10-11) — the read-only workspace view's Exit, like exitSupportAction; nothing to report back",
  remindYearLaterAction:
    "sets this sign-in's cookie only (Y18, D-Y18): it writes no row and has no refusal to report; the page re-renders without the dialog, or redirects to `next`",
};

function checkActionsReturnResults() {
  const offenders: string[] = [];
  for (const file of FILES) {
    if (!file.endsWith(".ts")) continue;
    const raw = readSource(join(ROOT, file));
    if (!/^\s*["']use server["']/.test(raw)) continue;
    const source = stripComments(raw);
    for (const match of source.matchAll(/export\s+async\s+function\s+(\w+)\s*\([^()]*\)\s*:\s*Promise<void>/g)) {
      if (!(match[1] in VOID_ACTION_ALLOWLIST)) offenders.push(`${file} (${match[1]})`);
    }
  }
  check(
    "No Server Action returns void — a refusal must not look like a success",
    offenders.length === 0,
    offenders.join(", "),
  );
}

/** A `catch` that swallows silently, each with the reason it may. */
const SILENT_CATCH_ALLOWLIST: Record<string, string> = {
  "components/center/slot-conflict-notice.tsx":
    "an advisory preview — the server's own conflict check still answers on submit",
  "components/center/use-busy-times.ts":
    "the time picker's busy marks are advisory (Y5) — no marks never blocks, and the server's conflict check still answers on submit",
  "app/[locale]/(center)/settings/card/card-form.tsx":
    "getBBox() throws while the card is display:none; there is nothing to measure, not a failure",
  "components/family/join-family-form.tsx":
    "sessionStorage can be blocked (a private window); the parent code then has to be typed again — nothing failed (F3)",
};

function checkNoSilentCatches() {
  const offenders = FILES.filter((file) => {
    if (file in SILENT_CATCH_ALLOWLIST) return false;
    const source = stripComments(readSource(join(ROOT, file)));
    return (
      /\bcatch\s*(\([^)]*\))?\s*\{\s*\}/.test(source) ||
      /\.catch\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|undefined|null)\s*\)/.test(source)
    );
  });
  check(
    "No empty or comment-only catch outside the allowlist (errors are never silent)",
    offenders.length === 0,
    offenders.join(", "),
  );
}

// ── 12. URL state is soft navigation (T4, docs/02-architecture.md §14) ──────

/** Every `<form …>` opening tag in a source file, comments blanked. */
function formTags(source: string): string[] {
  return [...stripComments(source).matchAll(/<form\b[^>]*>/g)].map((match) => match[0]);
}

/** The one hard (full-document) GET submit left, and why. */
const HARD_GET_SUBMIT_ALLOWLIST: Record<string, string> = {
  "app/[locale]/(center)/reception/reception-search.tsx":
    "Reception's scan field: the barcode scanner's type-fast-then-Enter submit is verified against the full-page GET (docs/04 §11.8 Scanner contract)",
};

/** Controls that change URL state — a page rendering any of them must mark its results region. */
const URL_STATE_CONTROLS = [
  "<Pagination",
  "<FilterBar",
  "<ClassFilters",
  "<SessionFilters",
  // Z9 (D-Z09 item 1): the teacher's TeacherSessionFilters is gone — Today / Upcoming / Past tabs (QueueTabs) and the Branch filter.
  // Y7 — the Students and Teachers list filters (ListFilters → FilterBar).
  "<StudentFilters",
  "<TeacherFilters",
  // AA2 (T39) — the teacher's Students filters (ListFilters → FilterBar).
  "<TeacherStudentFilters",
  // Y9 — the Approvals Teacher filter and sort (ListFilters → FilterBar).
  "<ApprovalFilters",
  "<DiscoverFilters",
  "<ChildSelector",
  "<ParentDateFilter",
  "<ScheduleDateFilter",
  "<TypeAheadSearch",
  "<AddAttendeeSearch",
  "<QueueTabs",
  // Z10 (D-Z10 item 1) — the Audit trail's filters (ListFilters → FilterBar).
  "<AuditTrailFilters",
  "<AuditFilters",
];

function checkSoftUrlState() {
  // The merge, by running it.
  const query = (current: string, fields: [string, string][]) =>
    mergeFilterParams(new URLSearchParams(current), fields).toString();
  check(
    "mergeFilterParams: a field replaces what the URL held, an empty field removes the param",
    query("status=LIVE&q=ali", [
      ["status", ""],
      ["teacherId", "t1"],
    ]) === "q=ali&teacherId=t1",
  );
  check(
    "mergeFilterParams: params the form does not own are kept",
    query("child=c1&date=2026-10-01", [["date", "2026-10-02"]]) === "child=c1&date=2026-10-02",
  );
  check(
    "mergeFilterParams: page resets when a filter changed",
    !query("status=LIVE&page=3", [["status", "COMPLETED"]]).includes("page="),
  );
  check(
    "mergeFilterParams: page survives re-submitting the same filters",
    query("status=LIVE&page=3", [["status", "LIVE"]]).split("&").sort().join("&") === "page=3&status=LIVE",
  );
  check(
    "mergeFilterParams: a whitespace-only value is not written to the URL",
    query("q=ali", [["q", "   "]]) === "",
  );

  // The interceptor.
  const filters = read("components/shared/url-filters.tsx");
  check(
    "The interceptor navigates inside a transition, with scroll: false, on next-intl's router",
    /useTransition\(\)/.test(filters) &&
      /startTransition\(/.test(filters) &&
      /scroll:\s*false/.test(filters) &&
      /from\s+"@\/lib\/i18n\/navigation"/.test(filters),
  );
  check(
    "The interceptor is a form with no action (a plain GET without JavaScript) that only preventDefaults in onSubmit",
    /<form\b[\s\S]*?onSubmit=/.test(filters) && !/\baction=/.test(stripComments(filters)),
  );

  // No bare GET form anywhere: a `<form>` with neither an action nor a handler
  // reloads the document. The soft ones are the interceptor and its callers.
  const bare: string[] = [];
  for (const file of FILES) {
    if (!file.endsWith(".tsx")) continue;
    const source = read(file);
    for (const tag of formTags(source)) {
      const flat = tag.replace(/\s+/g, " ");
      if (/\baction=/.test(flat) || /\bonSubmit=/.test(flat) || /\{\.\.\./.test(flat)) continue;
      bare.push(file);
    }
    if (/\bmethod=["']get["']/i.test(stripComments(source))) bare.push(`${file} (method="get")`);
  }
  check(
    'No GET filter form outside the shared interceptor (UrlFilterForm) — no bare <form>, no method="get"',
    bare.length === 0,
    bare.join(", "),
  );

  const filterBar = read("components/shared/filter-bar.tsx");
  check(
    "FilterBar renders the interceptor, not its own <form>",
    /<UrlFilterForm\b/.test(filterBar) && !/<form\b/.test(stripComments(filterBar)),
  );
  for (const file of [
    "components/teacher/branch-filter.tsx",
    "app/[locale]/(student)/student/schedule/schedule-date-filter.tsx",
    "app/[locale]/(parent)/parent/parent-date-filter.tsx",
    "app/[locale]/(parent)/parent/child-selector.tsx",
  ]) {
    check(`${file} filters through UrlFilterForm`, /<UrlFilterForm\b/.test(read(file)));
  }
  // Z16 (D-Z16): Discover's and Explore's filters are a ListFilters (one button on a
  // phone), which renders FilterBar → UrlFilterForm. Z17 (D-Z17): the classes list's too.
  for (const file of ["app/[locale]/(student)/student/discover/discover-filters.tsx", "app/[locale]/(center)/classes/class-filters.tsx"]) {
    check(
      `${file} filters through UrlFilterForm (via ListFilters → FilterBar)`,
      /<ListFilters\b/.test(read(file)) && /<FilterBar\b/.test(read("components/shared/list-filters.tsx")),
    );
  }

  // The type-ahead's submit is soft except where it is allow-listed.
  const typeAhead = stripComments(read("components/center/type-ahead-search.tsx"));
  check(
    "TypeAheadSearch submits through useUrlFilters unless softSubmit is false",
    /useUrlFilters\(\)/.test(typeAhead) &&
      /urlFilters\.submit\(/.test(typeAhead) &&
      /softSubmit\s*=\s*true/.test(typeAhead),
  );
  const hard = FILES.filter((file) => /softSubmit=\{false\}/.test(stripComments(read(file))));
  check(
    "Only the allow-listed scan field opts out of the soft submit",
    hard.length === Object.keys(HARD_GET_SUBMIT_ALLOWLIST).length &&
      hard.every((file) => file in HARD_GET_SUBMIT_ALLOWLIST),
    hard.join(", "),
  );

  // Pagers, tabs and resets are SoftLinks, not scrolling Links or bare anchors.
  const pagination = stripComments(read("components/center/pagination.tsx"));
  check("Pagination links are SoftLinks", /<SoftLink\b/.test(pagination) && !/<Link\b/.test(pagination));
  const soft = stripComments(read("components/shared/soft-link.tsx"));
  check(
    "SoftLink keeps the scroll position (scroll={false}) and reports pending",
    /scroll\s*=\s*false/.test(soft) && /useLinkStatus/.test(soft) && /useReportUrlPending/.test(soft),
  );
  const dateFilter = stripComments(read("components/shared/date-filter.tsx"));
  check(
    "The date filter's Reset is a SoftLink, not a reloading <a>",
    /<SoftLink\b/.test(dateFilter) && !/<a\b/.test(dateFilter),
  );
  const audit = stripComments(read("app/[locale]/(center)/audit/page.tsx"));
  check("The audit filter tabs are SoftLinks", /<SoftLink\b[\s\S]*?hrefFor\(kind\)/.test(audit));
  // F7: the approvals type tabs — SoftLink pills from `sm`, a Select (moved
  // through useUrlFilters) below it, and never a horizontally scrolling strip.
  const queueTabs = stripComments(read("components/shared/queue-tabs.tsx"));
  check(
    "The approvals type tabs are SoftLinks from sm and a Select (useUrlFilters) below it, with no sideways scroll",
    /<SoftLink\b/.test(queueTabs) &&
      /useUrlFilters\(\)/.test(queueTabs) &&
      /<Select\b/.test(queueTabs) &&
      /hidden[^"]*sm:flex/.test(queueTabs) &&
      /sm:hidden/.test(queueTabs) &&
      !/overflow-x/.test(queueTabs),
  );

  // Results regions: every page with URL-state controls dims its results while pending.
  const region = stripComments(read("components/shared/results-region.tsx"));
  check(
    "ResultsRegion marks aria-busy and dims with opacity only (no skeleton, no height change)",
    /aria-busy=\{pending\}/.test(region) &&
      /opacity-60/.test(region) &&
      !/Skeleton|animate-pulse|min-h-|h-\[/.test(region),
  );
  const missingRegion = FILES.filter((file) => {
    if (!/\/page\.tsx$/.test(file)) return false;
    const source = stripComments(read(file));
    return URL_STATE_CONTROLS.some((control) => source.includes(control)) && !source.includes("<ResultsRegion");
  });
  check(
    "Every page with URL-state controls wraps its results in ResultsRegion",
    missingRegion.length === 0,
    missingRegion.join(", "),
  );
}

// ── 13. Whole Management is analytics-only (T6) ─────────────────────────────

/**
 * `"use server"` files under `(center)` that may skip the branch-scope guard,
 * each with its reason. Empty: every centre action reads or writes one
 * branch. (selectCenterAction, sign-out and Account actions are not centre
 * data and live outside `(center)`.)
 */
const BRANCH_GUARD_ACTION_ALLOWLIST: Record<string, string> = {};

/** Centre pages that may render under a roll-up, each with its reason. */
const BRANCH_GUARD_PAGE_ALLOWLIST: Record<string, string> = {
  "app/[locale]/(center)/analytics/page.tsx":
    "sums the organization — a union of per-branch scoped queries (docs/02 §4)",
  "app/[locale]/(center)/dashboard/page.tsx":
    "redirects to Analytics under a roll-up (asserted on its own below)",
  // Z5 (D-Z05 item 2): Analytics' Discounts page sums the roll-up the same way.
  "app/[locale]/(center)/analytics/discounts/page.tsx":
    "sums the organization — a union of per-branch scoped queries, like Analytics (docs/02 §4)",
  // BUG1B (D-BUG1B-8): the list behind one line of Analytics, over the same branches.
  "app/[locale]/(center)/analytics/method-corrections/page.tsx":
    "lists the organization's corrections — a union of per-branch scoped queries, like Analytics (docs/02 §4)",
};

/** Indexes of every line of `source` that calls `getTenantContext(`. */
function contextLines(lines: string[]): number[] {
  return lines.flatMap((line, index) => (/\bgetTenantContext\(/.test(line) ? [index] : []));
}

/** The guard follows within `window` non-blank lines of the context call. */
function guardedAfter(lines: string[], index: number, pattern: RegExp, window = 3): boolean {
  const following = lines.slice(index + 1).filter((line) => line.trim() !== "").slice(0, window);
  return following.some((line) => pattern.test(line));
}

function checkBranchScopeGuard() {
  const rollup = { rollupOrganizationId: "00000000-0000-4000-8000-000000000001" };
  const branch = { rollupOrganizationId: null };
  check(
    "requireBranchScope refuses a roll-up context with pickBranch, passes a branch context",
    requireBranchScope(rollup) === PICK_BRANCH &&
      PICK_BRANCH.error === "pickBranch" &&
      requireBranchScope(branch) === null &&
      isPickBranch(requireBranchScope(rollup)) &&
      !isPickBranch({ error: "pickBranch" }),
  );

  const actionFiles = FILES.filter(
    (file) =>
      file.startsWith("app/[locale]/(center)/") &&
      /\.tsx?$/.test(file) &&
      /^\s*["']use server["']/.test(read(file)),
  );
  const unguarded: string[] = [];
  for (const file of actionFiles) {
    if (file in BRANCH_GUARD_ACTION_ALLOWLIST) continue;
    const lines = stripComments(read(file)).split(/\r?\n/);
    const calls = contextLines(lines);
    if (calls.length === 0) unguarded.push(`${file} (no getTenantContext — allowlist it with a reason)`);
    for (const index of calls) {
      if (!guardedAfter(lines, index, /\brequireBranchScope\(/)) unguarded.push(`${file}:${index + 1}`);
    }
  }
  check(
    `Every centre Server Action calls requireBranchScope after getTenantContext (${actionFiles.length} files)`,
    actionFiles.length > 0 && unguarded.length === 0,
    unguarded.join(", "),
  );
  const staleActions = Object.keys(BRANCH_GUARD_ACTION_ALLOWLIST).filter((file) => !actionFiles.includes(file));
  check("The action-guard allowlist names only real centre action files", staleActions.length === 0, staleActions.join(", "));

  // Centre pages, and the print pages that resolve a centre context.
  const pages = FILES.filter(
    (file) =>
      /\/page\.tsx$/.test(file) &&
      (file.startsWith("app/[locale]/(center)/") ||
        (file.startsWith("app/[locale]/(print)/") && /getTenantContext\("center"\)/.test(read(file)))),
  );
  const unscreened: string[] = [];
  for (const file of pages) {
    if (file in BRANCH_GUARD_PAGE_ALLOWLIST) continue;
    const lines = stripComments(read(file)).split(/\r?\n/);
    const first = contextLines(lines)[0];
    if (
      first === undefined ||
      !guardedAfter(lines, first, /if \(requireBranchScope\(ctx\)\) return [^;]*<PickBranchScreen ctx=\{ctx\} \/>/, 1)
    ) {
      unscreened.push(file);
    }
  }
  check(
    `Every centre page but Analytics returns PickBranchScreen straight after its context (${pages.length} pages)`,
    pages.length > 0 && unscreened.length === 0,
    unscreened.join(", "),
  );
  const stalePages = Object.keys(BRANCH_GUARD_PAGE_ALLOWLIST).filter((file) => !pages.includes(file));
  check("The page-guard allowlist names only real centre pages", stalePages.length === 0, stalePages.join(", "));

  const dashboard = stripComments(read("app/[locale]/(center)/dashboard/page.tsx")).split(/\r?\n/);
  const dashboardCtx = contextLines(dashboard)[0];
  check(
    "The Dashboard redirects to Analytics under a roll-up, before any read",
    dashboardCtx !== undefined &&
      guardedAfter(
        dashboard,
        dashboardCtx,
        /if \(requireBranchScope\(ctx\)\) redirect\(\{ href: ROUTES\.centerAnalytics\b/,
        1,
      ),
  );

  const settingsLayout = stripComments(read("app/[locale]/(center)/settings/layout.tsx")).split(/\r?\n/);
  const settingsCtx = contextLines(settingsLayout)[0];
  check(
    "The settings layout renders only the page under a roll-up (no branch's settings chrome)",
    settingsCtx !== undefined &&
      guardedAfter(settingsLayout, settingsCtx, /if \(requireBranchScope\(ctx\)\) return <AreaMessages area="centerSettings">\{children\}<\/AreaMessages>;/, 1),
  );

  const shell = stripComments(read("app/[locale]/(center)/center-shell.tsx"));
  check(
    "The T1 RollupNotice is gone (component, shell use and message)",
    !existsSync(join(ROOT, "components/shell/rollup-notice.tsx")) &&
      !/RollupNotice/.test(shell) &&
      !/rollupShowingBranch/.test(read("messages/en.json")) &&
      !/rollupShowingBranch/.test(read("messages/ar.json")),
  );
  check(
    "Under a roll-up every centre nav item except Analytics is disabled",
    /disabledHrefs:\s*rollupGroup\s*\?\s*nav\.filter\(\(item\) => item\.href !== ROUTES\.centerAnalytics\)/.test(shell),
  );
}

// ── 14. A "use server" file exports only async functions ───────────────────

/**
 * What a `"use server"` module exports that is not an async function (types
 * and interfaces are erased and are fine). Parsed with the TypeScript compiler
 * so `export { x }`, `export *`, `export default`, enums and classes are seen
 * as well as `export const`. Returns one description per offending export, or
 * `null` when the file is not a `"use server"` module.
 */
export function nonFunctionServerExports(source: string): string[] | null {
  const file = ts.createSourceFile("action.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const first = file.statements[0];
  const isServerFile =
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server";
  if (!isServerFile) return null;

  const offenders: string[] = [];
  const exported = (node: ts.Node) =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const isAsync = (node: ts.Node) =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);

  for (const node of file.statements) {
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) continue;
    if (ts.isFunctionDeclaration(node)) {
      if (exported(node) && !isAsync(node)) offenders.push(`function ${node.name?.text ?? "default"} is not async`);
    } else if (ts.isVariableStatement(node)) {
      if (!exported(node)) continue;
      for (const decl of node.declarationList.declarations) {
        const init = decl.initializer;
        const asyncFn =
          init !== undefined && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && isAsync(init);
        if (!asyncFn) offenders.push(`const ${decl.name.getText(file)}`);
      }
    } else if (ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) {
      if (exported(node)) offenders.push(`${ts.isClassDeclaration(node) ? "class" : "enum"} ${node.name?.text ?? "default"}`);
    } else if (ts.isExportAssignment(node)) {
      offenders.push("export default <expression>");
    } else if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue;
      if (!node.exportClause) offenders.push("export * from");
      else if (ts.isNamedExports(node.exportClause)) {
        for (const spec of node.exportClause.elements) {
          if (!spec.isTypeOnly) offenders.push(`export { ${spec.name.text} }`);
        }
      } else offenders.push("export * as");
    }
  }
  return offenders;
}

function checkUseServerExports() {
  const files = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components")), ...walk(join(ROOT, "lib"))]
    .filter((file) => /\.(tsx|ts)$/.test(file))
    .map((file) => norm(relative(ROOT, file)));
  const offenders: string[] = [];
  let serverFiles = 0;
  for (const file of files) {
    const source = readSource(join(ROOT, file));
    if (!/["']use server["']/.test(source)) continue;
    const found = nonFunctionServerExports(source);
    if (found === null) continue;
    serverFiles += 1;
    for (const item of found) offenders.push(`${file}: ${item}`);
  }
  check(
    `Every "use server" file exports only async functions and types (${serverFiles} files)`,
    serverFiles > 0 && offenders.length === 0,
    offenders.join("; "),
  );
  // The detector is asserted by running it, so it cannot go quiet.
  const bad = [
    'export const IDLE = {};',
    'export function plain() { return 1; }',
    'export class Box {}',
    'export enum Kind { A }',
    'const x = 1; export { x };',
    'export * from "./other";',
    'export default {};',
  ];
  const serverModule = (...lines: string[]) => ['"use server";', ...lines, ""].join("\n");
  const missed = bad.filter((body) => (nonFunctionServerExports(serverModule(body)) ?? []).length === 0);
  const fine = nonFunctionServerExports(
    serverModule(
      "export type S = {}; export interface I {}",
      "export async function a() {}",
      "export const b = async () => {};",
      "export type { S as T };",
      "const k = 1; void k;",
    ),
  );
  const clientFile = nonFunctionServerExports(['"use client";', "export const IDLE = {};", ""].join("\n"));
  check(
    'The "use server" export check flags constants/classes/enums/re-exports and passes async functions and types',
    missed.length === 0 && fine?.length === 0 && clientFile === null,
    `missed: ${missed.join(" | ")}; false positives: ${(fine ?? []).join(", ")}`,
  );
}

/** Every `<input …>` opening tag with `type="radio"`, comments blanked. */
function nativeRadios(source: string): string[] {
  return [...stripComments(source).matchAll(/<input\b(?:=>|[^>])*>/g)].map((match) => match[0]).filter((tag) => /type=(?:"radio"|\{\s*["']radio["']\s*\})/.test(tag));
}

/** The raw named radios left, and why each is in no form that posts it. */
const RAW_RADIO_ALLOWLIST: Record<string, string> = {
  "components/ui/radio.tsx": "the shared Radio itself",
  "app/[locale]/(student)/student/assessments/taker.tsx": "each choice is saved by its own call as it is made; there is no form action, so React never resets it",
  "components/teacher/assessments/assessment-preview-body.tsx": "a preview: nothing is posted",
};

/**
 * AA13 (D-AA13-2, docs/02 §7): React 19 resets a `<form action>` after every
 * answer, so a named native radio posts its first choice after a refused save
 * unless its `defaultChecked` is kept equal to what is shown. A field rarely
 * sits in the file that holds its `<form>`, so the rule is on the field: a
 * named radio is the shared `Radio`, or is listed above with its reason.
 */
function checkNativeRadios() {
  const raw = FILES.filter((file) => file.endsWith(".tsx") && nativeRadios(read(file)).some((tag) => /\bname=/.test(tag) || /\{\.\.\./.test(tag)));
  const offenders = raw.filter((file) => !(file in RAW_RADIO_ALLOWLIST));
  check(
    'A named type="radio" input in a form with an action is the shared Radio (useSyncNativeChecked), never a raw input',
    offenders.length === 0,
    offenders.join(", "),
  );
  const gone = Object.keys(RAW_RADIO_ALLOWLIST).filter((file) => !raw.includes(file));
  const posting = Object.keys(RAW_RADIO_ALLOWLIST).filter((file) => file !== "components/ui/radio.tsx" && /<form\b(?:[^>]|=>)*\baction=|formProps=\{\{\s*action:/.test(stripComments(read(file))));
  check("Every raw radio on the list still exists and is in no form with an action", gone.length === 0 && posting.length === 0, [...gone, ...posting].join(", "));
  const hook = stripComments(read("lib/ui/use-sync-native-checked.ts"));
  check(
    "Radio and Checkbox keep the native input's defaultChecked and checked equal to what they show, in a layout effect, through the one hook",
    /useLayoutEffect\(/.test(hook) && /\.defaultChecked = shown;/.test(hook) && /\.checked = shown;/.test(hook) &&
      /const input = useSyncNativeChecked\(checked\);/.test(read("components/ui/radio.tsx")) &&
      /const nativeInput = useSyncNativeChecked\(shown\);/.test(read("components/ui/checkbox.tsx")) &&
      FILES.filter((file) => /\.defaultChecked = /.test(stripComments(read(file)))).length === 0,
  );
  check(
    "The radio detector finds a raw named radio, arrow functions in its props included",
    nativeRadios('<input onChange={() => set(1)} type="radio" name="x" />').length === 1 && nativeRadios('<input type="text" name="x" />').length === 0,
  );
}

checkLocaleToggle();
checkNav();
checkNativeSelect();
checkMoneyFields();
checkNativeRadios();
console.log("\nTokens");
checkTokens();
checkNoDecorativeAccents();
checkTheme();
checkDrafts();
checkSpelling();
checkPages();
checkShellBrandName();
checkInitials();
checkPersonNames();
checkBranchNames();
checkDetailPages();
checkAddDialogs();
console.log("\nDensity (Y4)");
checkDensity();
checkLayoutZ15();
checkMotion();
checkPageSweepZ17();
checkAA2Layouts();
checkBrand();
checkRtlCentring();
console.log("\nFeedback (DES)");
checkRouteGroupBoundaries();
checkActionsReport();
checkEveryAnswerIsSeen();
checkActionsReturnResults();
checkNoSilentCatches();
console.log("\nSoft URL state (T4)");
checkSoftUrlState();
console.log("\nWhole Management is analytics-only (T6)");
checkBranchScopeGuard();
console.log("\nServer actions export only functions (E1)");
checkUseServerExports();

if (failures > 0) {
  console.error(`\n${failures} design check(s) failed.`);
  process.exit(1);
}
console.log("\nAll design checks passed.");
