import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { ACCOUNT_SECTIONS, ACCOUNT_TABS, EVERYONES_TABS, accountTabPath, openAccountTab, tabOfSection, type AccountTab } from "../../lib/account-tabs.ts";
import { guardBack } from "../../lib/client/leave-guard.ts";
import { contentSecurityPolicy } from "../../lib/csp.ts";
import { homeScreenWay, type BrowserFacts, type HomeScreenWay } from "../../lib/home-screen.ts";
import { notificationHref } from "../../lib/notifications/kinds.ts";
import { MANIFEST_LANGUAGES, manifestPath, webManifest } from "../../lib/web-manifest.ts";
import { withFamilyWorld } from "./go3b-world.ts";
import { pageOutputs, type PageRequest } from "./page-output.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG9 — the home screen and Account's tabs.** Which gate runs what:
 * `check:account` `accountTabRuleCases` and `homeScreenCases` (no database);
 * `check:public` `manifestCases`; `check:permissions` `accountTabPageCases`, which
 * opens the real page as each kind of person. The logo's own checks are
 * `check:design`'s "Brand assets".
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const code = (path: string) => readSource(join(process.cwd(), path)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sources = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(`${dir}/${entry.name}`) : /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [`${dir}/${entry.name}`] : []));

/** The anchors that existed before the tabs: in notifications, messages and bookmarks. Never shorten this list. */
const OLD_ANCHORS: Record<string, AccountTab> = {
  security: "security",
  "study-details": "study",
  premium: "premium",
  "phone-records": "profile",
  "my-subject": "teacher",
  signature: "signature",
};

const ANY_ID = "00000000-0000-4000-8000-000000000001";

export function accountTabRuleCases(check: Check): void {
  console.log("\nBUG9 — Account's tabs (note 44)");
  const all = [...ACCOUNT_TABS];

  const lost = Object.entries(OLD_ANCHORS).filter(([anchor, tab]) => tabOfSection(anchor, all) !== tab).map(([anchor]) => anchor);
  check("BUG9: every old link to an Account section opens the right tab", lost.length === 0, lost.join(", "));
  const page = ["page", "extension-points"].map((file) => code(`app/[locale]/account/${file}.tsx`)).join("\n");
  const ids = [...page.matchAll(/<PageSection\s+id="([a-z-]+)"/g)].map((match) => match[1]).sort();
  check("BUG9: …and the page has every anchor the rule names, and no other", sameJson(ids, Object.keys(ACCOUNT_SECTIONS).sort()), ids.join(", "));
  check("BUG9: an anchor of a tab this person does not have, or an unknown one, opens nothing",
    tabOfSection("study-details", EVERYONES_TABS) === null && tabOfSection("signature", EVERYONES_TABS) === null && ["", "constructor", "toString", "account-phone", "app"].every((anchor) => tabOfSection(anchor, all) === null));
  check("BUG9: Join a private class stands beside a student's studies, and beside a parent's children",
    tabOfSection("private-classes", ["profile", "family", "study"]) === "study" && tabOfSection("private-classes", ["profile", "family"]) === "family" && tabOfSection("private-classes", ["profile"]) === null);

  check("BUG9: no ?tab= is Profile; one that is theirs opens; one that is not, or does not exist, opens nothing",
    openAccountTab(undefined, EVERYONES_TABS) === "profile" && all.every((tab) => openAccountTab(tab, all) === tab) &&
      all.filter((tab) => !EVERYONES_TABS.includes(tab)).every((tab) => openAccountTab(tab, EVERYONES_TABS) === null) &&
      ["", "Premium", "admin", "__proto__"].every((tab) => openAccountTab(tab, all) === null) && openAccountTab(["premium", "security"], all) === null);
  check("BUG9: a tab's address keeps the shell it was opened from, and Profile is the plain address",
    accountTabPath("profile") === "/account" && accountTabPath("family") === "/account?tab=family" && accountTabPath("profile", { from: "hub" }) === "/account?from=hub" &&
      accountTabPath("premium", { from: "teacher", section: "premium" }) === "/account?from=teacher&tab=premium#premium");

  // A notice names the tab itself, so it never shows another one first.
  const notices: [string, string][] = [
    [notificationHref("GRADE_YEAR_END", { systemId: ANY_ID, yearKey: "2026" }), "study"],
    [notificationHref("PREMIUM_ENDING_SOON", { day: "2026-12-29" }), "premium"],
    [notificationHref("PREMIUM_ENDED", { day: "2026-12-29" }), "premium"],
    [notificationHref("PASSWORD_RESET", {}), "security"],
    [notificationHref("FAMILY_AUTO_LINKED_STUDENT", { parentUserId: ANY_ID }), "family"],
    [notificationHref("FAMILY_BRANCH_OPENED_STUDENT", { parentUserId: ANY_ID }), "family"],
    [notificationHref("PHONE_REMOVED", {}), "profile"],
  ];
  const astray = notices.filter(([href, tab]) => {
    const url = new URL(href, "https://kayedu.test");
    const anchor = url.hash.slice(1);
    return url.pathname !== "/account" || (url.searchParams.get("tab") ?? "profile") !== tab || (anchor !== "" && tabOfSection(anchor, all) !== tab);
  });
  check("BUG9: every notice about the account opens its tab", astray.length === 0, astray.map(([href]) => href).join(", "));
  const byHand = [...sources("app"), ...sources("components"), ...sources("lib")].filter((file) => file !== "lib/account-tabs.ts" && /ROUTES\.account\}?[#?`]*#|\/account#|\baccount\?tab=/.test(code(file)));
  check("BUG9: no other file writes a tab's or a section's address by hand", byHand.length === 0, byHand.join(", "));

  const tabs = code("app/[locale]/account/account-tabs.tsx");
  check("BUG9: a pill, the menu and an old anchor all move by the one address rule, and typing is asked about first",
    (tabs.match(/accountTabPath\(tab, \{ from \}\)/g) ?? []).length === 3 && /if \(hasTypedData\(\)\) setLeave\(\(\) => go\);\s*else go\(\);/.test(tabs) && /guardBack\(window, \{ typed: hasTypedData/.test(tabs) && /<Select[\s\S]*onValueChange/.test(tabs));
  const drafts = code("lib/client/form-draft.tsx");
  check("BUG9: \"typed\" counts a kept draft, a password and a form with no draft alike",
    /holdsTyping\(\): boolean \{\s*return this\.unstored\.size > 0 \|\| Object\.keys\(changedFields\(this\.fields\)\)\.length > 0;/.test(drafts) && /some\(\(session\) => session\.holdsTyping\(\)\) \|\| hasUnsavedForm\(\)/.test(drafts));
  check("BUG9: the page asks who has which tab on the server, before it reads or draws one",
    /const tabs = await accountTabsFor\(prisma, user\);\s*const active = openAccountTab\(tab, tabs\);\s*if \(active === null\) return redirect\(/.test(code("app/[locale]/account/page.tsx")));

  for (const locale of ["en", "ar"]) {
    const words = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).Account.tabs as Record<string, string>;
    check(`BUG9: every tab has a name in ${locale}, and no two the same`, ACCOUNT_TABS.every((tab) => Boolean(words[tab])) && new Set(ACCOUNT_TABS.map((tab) => words[tab])).size === ACCOUNT_TABS.length);
  }
  backCases(check);
}

/** A browser tab's history: `back()` moves the address first and tells the listeners after, as a browser does. */
function fakeWindow(entries: string[]) {
  const stack = entries.map((address, index) => ({ address, state: { __NA: true, n: index } as unknown }));
  let at = stack.length - 1;
  const capture = new Map<string, Set<EventListener>>();
  let redrawn = 0;
  const go = (to: number) => {
    at = to;
    let stopped = false;
    const event = { stopImmediatePropagation: () => void (stopped = true) } as Event;
    for (const listener of capture.get("popstate") ?? []) listener(event);
    // Next's own listener comes after, and redraws the page.
    if (!stopped) redrawn += 1;
  };
  const parts = () => new URL(stack[at].address, "https://kayedu.test");
  return {
    win: {
      addEventListener: (type: string, listener: EventListener, useCapture?: boolean) => {
        if (useCapture !== true) throw new Error("not in the capture phase");
        capture.set(type, (capture.get(type) ?? new Set()).add(listener));
      },
      removeEventListener: (type: string, listener: EventListener) => void capture.get(type)?.delete(listener),
      history: {
        get state() {
          return stack[at].state;
        },
        pushState: (state: unknown, _unused: string, url: string) => {
          stack.splice(at + 1, stack.length, { address: url, state });
          at += 1;
        },
        back: () => go(at - 1),
      },
      location: {
        get pathname() {
          return parts().pathname;
        },
        get search() {
          return parts().search;
        },
        get hash() {
          return parts().hash;
        },
      },
    } as unknown as Parameters<typeof guardBack>[0],
    go,
    type: () => capture.get("focusin")?.forEach((listener) => listener({} as Event)),
    address: () => stack[at].address,
    state: () => stack[at].state,
    redrawn: () => redrawn,
    listeners: () => [...capture.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

function backCases(check: Check): void {
  const open = (entries: string[], typed: boolean) => {
    const browser = fakeWindow(entries);
    const asked: (() => void)[] = [];
    const state = { typed };
    const undo = guardBack(browser.win, { typed: () => state.typed, ask: (leave) => void asked.push(leave) });
    if (typed) browser.type();
    return { browser, asked, state, undo };
  };
  const pages = ["/en/student/schedule", "/en/account", "/en/account?tab=family"];

  const plain = open(pages, false);
  plain.browser.win.history.back();
  check("BUG9: Back goes to the tab before, and nothing is asked when nothing was typed", plain.browser.address() === "/en/account" && plain.asked.length === 0 && plain.browser.redrawn() === 1);

  const kept = open(pages, true);
  const before = kept.browser.state();
  kept.browser.win.history.back();
  check("BUG9: …with something typed it asks, and the page and its address stay", kept.asked.length === 1 && kept.browser.address() === pages[2] && kept.browser.redrawn() === 0 && sameJson(kept.browser.state(), before));
  kept.browser.win.history.back();
  check("BUG9: …\"Keep editing\" asks again the next time", kept.asked.length === 2 && kept.browser.address() === pages[2] && kept.browser.redrawn() === 0);
  kept.asked[1]();
  check("BUG9: …\"Leave without saving\" goes back where Back was going", kept.browser.address() === "/en/account" && kept.browser.redrawn() === 1 && kept.asked.length === 2);

  const forward = open(["/en/account", "/en/account?tab=family", "/en/account?tab=premium"], false);
  forward.browser.win.history.back();
  forward.state.typed = true;
  forward.browser.type();
  forward.browser.go(2);
  const stayed = forward.browser.address();
  forward.asked[0]?.();
  check("BUG9: …and Forward the same", forward.asked.length === 1 && stayed === "/en/account?tab=family" && forward.browser.address() === "/en/account?tab=premium");

  const anchor = open(["/en/account?tab=app", "/en/account?tab=app#legal"], true);
  anchor.browser.win.history.back();
  check("BUG9: another section of the same tab loses nothing, so nothing is asked", anchor.asked.length === 0);
  anchor.undo();
  check("BUG9: the guard goes with the page", anchor.browser.listeners() === 0);
}

const AGENTS = {
  chromeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
  androidInApp: "Mozilla/5.0 (Linux; Android 14; SM-A155F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A]",
  firefoxAndroid: "Mozilla/5.0 (Android 14; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  firefoxWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1",
  iphoneInApp: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS]",
  safariMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15",
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
} as const;

/** Note 43: what each browser is told. Static. */
export function homeScreenCases(check: Check): void {
  console.log("\nBUG9 — Add to home screen (note 43)");
  const way = (agent: keyof typeof AGENTS, facts: Partial<BrowserFacts> = {}) => homeScreenWay({ standalone: false, installed: false, offered: false, touchPoints: 0, ...facts, userAgent: AGENTS[agent] });
  const wrong = (Object.entries({
    chromeWindows: "menu", edge: "menu", chromeAndroid: "menu", samsung: "menu", androidInApp: "other", firefoxAndroid: "menu", firefoxWindows: "other",
    iphone: "iosSafari", iphoneChrome: "iosOther", iphoneInApp: "iosOther", safariMac: "macSafari", chromeMac: "menu",
  }) as [keyof typeof AGENTS, HomeScreenWay][]).filter(([agent, expected]) => way(agent) !== expected);
  check("BUG9: each browser gets its own way", wrong.length === 0, wrong.map(([agent]) => `${agent}: ${way(agent)}`).join(", "));
  check("BUG9: an iPad, which says it is a Mac, gets the iPad's steps", way("safariMac", { touchPoints: 5 }) === "iosSafari");
  check("BUG9: where the browser has its own install window, the button opens it", (["chromeWindows", "edge", "chromeAndroid", "samsung", "chromeMac"] as const).every((agent) => way(agent, { offered: true }) === "button"));
  check("BUG9: already installed says so, in its own window and in a browser that knows", (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).every((agent) => way(agent, { standalone: true, offered: true }) === "installed") && way("chromeAndroid", { installed: true }) === "installed");
  check("BUG9: …and a new offer from the browser means it was removed", way("chromeAndroid", { installed: true, offered: true }) === "button");

  const card = code("app/[locale]/account/home-screen-card.tsx");
  const steps = [...card.matchAll(/^ {2}(\w+): \[([^\]]*)\]/gm)].flatMap(([, name, list]) => [...list.matchAll(/"(\w+)"/g)].map(([, step]) => `${name}.${step}`));
  for (const locale of ["en", "ar"]) {
    const words = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).Account.homeScreen.steps as Record<string, Record<string, string>>;
    const named = Object.entries(words).flatMap(([name, list]) => Object.keys(list).map((step) => `${name}.${step}`));
    check(`BUG9: every step has its words in ${locale}, and none is left over`, steps.length > 0 && sameJson([...steps].sort(), named.sort()), named.join(", "));
  }
  const client = code("lib/client/home-screen.ts");
  check("BUG9: the browser's offer is listened for as soon as the root layout's code loads, not when Account opens",
    /<HomeScreenWatcher \/>/.test(code("app/[locale]/layout.tsx")) && /import "@\/lib\/client\/home-screen"/.test(code("components/shell/home-screen-watcher.tsx")) && /^if \(typeof window !== "undefined"\) \{\s*window\.addEventListener\("beforeinstallprompt"/m.test(client));
  check("BUG9: every role has it: it stands in a tab everyone has", EVERYONES_TABS.includes(ACCOUNT_SECTIONS["home-screen"][0]));
}

/** Note 43: the manifest, and that nothing on the way stops it. Static. */
export function manifestCases(check: Check): void {
  console.log("\nBUG9 — the web manifest (note 43)");
  const root = process.cwd();
  const all = MANIFEST_LANGUAGES.map((locale) => webManifest({ locale, name: `name-${locale}`, description: "d", origin: "https://kayedu.test" }));
  const locales = [...(/locales: \[([^\]]*)\]/.exec(code("lib/i18n/routing.ts"))?.[1] ?? "").matchAll(/"(\w+)"/g)].map((match) => match[1]);
  check("BUG9: there is a manifest for each language of the app", sameJson([...MANIFEST_LANGUAGES].sort(), locales.sort()) && existsSync(join(root, "app/[locale]/manifest.webmanifest/route.ts")));
  check("BUG9: it opens at the person's own home, in its own window, and both languages are one app",
    all.every((one) => one.start_url === "/" && one.scope === "/" && one.id === "/" && one.display === "standalone") && sameJson(all.map(({ lang, dir }) => [lang, dir]), [["ar", "rtl"], ["en", "ltr"]]));
  const icons = all[0].icons.map((icon) => ({ ...icon, file: join(root, "public", icon.src) }));
  const badIcons = icons.filter(({ file, sizes }) => {
    if (!existsSync(file)) return true;
    const bytes = readFileSync(file);
    return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` !== sizes;
  });
  check("BUG9: its icons are there, 192 and 512 and one that Android may cut, at the size it says",
    badIcons.length === 0 && icons.filter(({ purpose }) => purpose === "any").map(({ sizes }) => sizes).join() === "192x192,512x512" && icons.some(({ purpose, sizes }) => purpose === "maskable" && sizes === "512x512"), badIcons.map(({ src }) => src).join(", "));
  const words = Object.fromEntries(["en", "ar"].map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).Shell.productName as string]));
  check("BUG9: its name is KayEdu's in each language", words.en === "KayEdu" && words.ar === "كايإدو" && /t\("productName"\)/.test(code("app/[locale]/manifest.webmanifest/route.ts")));

  // The proxy holds the language redirect and the sign-in check: what its matcher leaves out, it never sees.
  const matcher = /matcher: \["([^"]+)"\]/.exec(code("proxy.ts"))?.[1].replace(/\\\\/g, "\\") ?? "";
  const seen = (path: string) => new RegExp(`^${matcher}$`).test(path);
  const files = [...MANIFEST_LANGUAGES.map(manifestPath), ...all[0].icons.map(({ src }) => src), "/favicon.ico", "/icon.png", "/apple-icon.png"];
  check("BUG9: no language redirect and no sign-in check stands before the manifest or an icon, for a guest too", matcher !== "" && files.every((path) => !seen(path)) && seen("/en/account") && seen("/"), files.filter(seen).join(", "));
  check("BUG9: the security policy lets the manifest and its icons through, from our own address only",
    [contentSecurityPolicy(null, {}), contentSecurityPolicy("n", {})].every((policy) => /(?:^|; )manifest-src 'self'(?:;|$)/.test(policy) && /(?:^|; )img-src 'self' /.test(policy)));
  const route = code("app/[locale]/manifest.webmanifest/route.ts");
  check("BUG9: the manifest reads no session, no cookie and no database, and every page names its language's",
    !/prisma|session|cookies|headers\(\)|getCurrentUser/i.test(route) && /dynamic = "force-static"/.test(route) && /manifest: manifestPath\(known\)/.test(code("app/[locale]/layout.tsx")));
  const workers = [...sources("app"), ...sources("components"), ...sources("lib"), "instrumentation-client.ts", ...readdirSync(join(root, "public")).filter((name) => name.endsWith(".js"))].filter((file) => file.endsWith(".js") || /serviceWorker|navigator\.storage|\bcaches\.open/.test(code(file)));
  check("BUG9: there is no service worker, and nothing is kept for offline use", workers.length === 0, workers.join(", "));
}

/** Who has which tab, on the real page: as each kind of person, every tab there is, theirs or not. */
export async function accountTabPageCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG9 — who has which tab of Account (note 44)");
  await withFamilyWorld(prisma, "tabs", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const student = await w.person("student", { intent: "STUDENT" });
    await w.studentAt(a, { userId: student.id });
    const unplaced = await w.person("young", { intent: "STUDENT" });
    const parent = await w.person("parent", { intent: "PARENT" });
    await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: student.id, source: "STUDENT_INVITE" } });
    const teacher = await w.staff(a, "TEACHER");
    const owner = await w.staff(a, "OWNER");
    const former = await w.staff(b, "MANAGER");
    await prisma.membership.updateMany({ where: { userId: former.id }, data: { active: false } });
    const both = await w.staff(b, "TEACHER");
    await w.studentAt(a, { userId: both.id });
    const admin = await w.person("admin");
    await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
    const fresh = await w.person("new");

    const E = ["profile", "security", "assistants", "premium", "app"] as const;
    const people: { who: string; id: string; tabs: AccountTab[]; from?: string }[] = [
      { who: "student", id: student.id, tabs: [...E, "family", "study"], from: "student" },
      { who: "student with no place yet", id: unplaced.id, tabs: [...E, "family", "study"] },
      { who: "parent", id: parent.id, tabs: [...E, "family"], from: "parent" },
      { who: "teacher", id: teacher.id, tabs: [...E, "family", "teacher"], from: "teacher" },
      { who: "owner", id: owner.id, tabs: [...E, "family", "signature"], from: "hub" },
      { who: "former manager", id: former.id, tabs: [...E, "family"] },
      { who: "teacher who studies", id: both.id, tabs: [...E, "family", "study", "teacher"], from: "hub" },
      { who: "KayEdu admin", id: admin.id, tabs: [...E], from: "admin" },
      { who: "new account", id: fresh.id, tabs: [...E, "family"], from: "hub" },
    ];
    /** An anchor each tab always has when it is open. */
    const MARK: Partial<Record<AccountTab, string>> = { security: "security", family: "family", study: "study-details", teacher: "my-subject", assistants: "assistant-roles", signature: "signature", premium: "premium", app: "home-screen" };
    const asked = people.flatMap((person) =>
      ACCOUNT_TABS.flatMap((tab) => (["en", "ar"] as const).filter((locale) => locale === "en" || person.tabs.includes(tab)).map((locale) => ({ person, tab, locale }))),
    );
    const outputs = pageOutputs(asked.map(({ person, tab, locale }): PageRequest => ({ file: "app/[locale]/account/page.tsx", userId: person.id, locale, search: { tab, ...(person.from ? { from: person.from } : {}) } })));

    const bad = { shown: [] as string[], refused: [] as string[], listed: [] as string[], leaked: [] as string[] };
    asked.forEach(({ person, tab, locale }, index) => {
      const { output, stopped } = outputs[index];
      const name = `${person.who}/${tab}/${locale}`;
      if (!person.tabs.includes(tab)) {
        const home = accountTabPath("profile", { from: person.from as "hub" | undefined });
        if (stopped.join() !== `redirect ${JSON.stringify({ href: home, locale })}`) bad.refused.push(`${name}: ${stopped.join() || "opened"}`);
        if (output.includes("Account") && output.includes('"id":"')) bad.leaked.push(name);
        return;
      }
      if (stopped.length > 0 || (MARK[tab] && !output.includes(`"id":"${MARK[tab]}"`)) || (tab === "profile" && !/AccountProfileForm/.test(output))) bad.shown.push(`${name}: ${stopped.join() || "empty"}`);
      const listed = /"tabs":(\[[^\]]*\]),"offers":\[[^\]]*\],"active":"(\w+)"/.exec(output);
      const expected = ACCOUNT_TABS.filter((each) => person.tabs.includes(each));
      if (!listed || !sameJson(JSON.parse(listed[1]), expected) || listed[2] !== tab) bad.listed.push(`${name}: ${listed?.[1]}`);
      const others = Object.entries(MARK).filter(([other, anchor]) => other !== tab && output.includes(`"id":"${anchor}"`)).map(([other]) => other);
      if (others.length > 0) bad.leaked.push(`${name} holds ${others.join("+")}`);
    });
    check("BUG9: each person is shown exactly their own tabs, in the one order", bad.listed.length === 0, bad.listed.slice(0, 6).join(" | "));
    check("BUG9: …each of theirs opens in both languages, with its section in it", bad.shown.length === 0, bad.shown.slice(0, 6).join(" | "));
    check("BUG9: …one that is not theirs, asked for in the address, goes to their Profile", bad.refused.length === 0, bad.refused.slice(0, 6).join(" | "));
    check("BUG9: …and a page holds the open tab alone, nothing of another", bad.leaked.length === 0, bad.leaked.slice(0, 6).join(" | "));

    const joins = asked.map(({ person, tab, locale }, index) => ({ person, tab, locale, has: outputs[index].output.includes('"id":"private-classes"') })).filter(({ has, locale }) => has && locale === "en").map(({ person, tab }) => `${person.who}/${tab}`);
    check("BUG9: Join a private class is a student's and a parent's still, each in one tab", sameJson(joins.sort(), ["parent/family", "student with no place yet/study", "student/study", "teacher who studies/study"]), joins.join(", "));
    check("BUG9: …no ?tab= and an unknown one", (() => {
      const [plain, unknown] = pageOutputs([undefined, { tab: "money" }].map((search): PageRequest => ({ file: "app/[locale]/account/page.tsx", userId: student.id, search })));
      return plain.stopped.length === 0 && plain.output.includes('"active":"profile"') && unknown.stopped.join().startsWith("redirect ");
    })());
  });
}
