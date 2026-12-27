/**
 * Message groups check (GO4, D-GO4-7) — static, no database:
 *
 *   npm run check:messages     fails when a browser component can ask for a text its page was not sent
 *   npm run messages:write     works the list out again and saves it
 *
 * Each area of the app sends the browser only the groups its own components
 * use (`lib/i18n/client-messages.ts`). This works the list out from the code,
 * compares, and checks that every area's layout really sends its groups and
 * that every key those components name exists in both languages.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AbstractIntlMessages } from "next-intl";

import { AREA_DIRS, CLIENT_MESSAGES, type MessageArea } from "../lib/i18n/client-messages.ts";
import { mergeMessages, pickMessages } from "../lib/i18n/pick-messages.ts";
import ar from "../messages/ar.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import globalError from "../messages/global-error.json" with { type: "json" };
import { BUILT_NAMESPACES, ROOT, computeClientMessages } from "./lib/client-messages.ts";
import { readSource } from "./lib/source.ts";

const LIST = join(ROOT, "lib", "i18n", "client-messages.ts");
const MARK = "// ── written by messages:write ──\n";
const { areas, unknown, uncovered } = computeClientMessages(AREA_DIRS);

if (process.argv.includes("--write")) {
  const source = readSource(LIST);
  const lists = Object.entries(areas).map(([area, names]) => `  ${area}: [${names.length === 0 ? "" : `\n${names.map((name) => `    ${JSON.stringify(name)},`).join("\n")}\n  `}],`);
  writeFileSync(LIST, `${source.slice(0, source.indexOf(MARK) + MARK.length)}export const CLIENT_MESSAGES: Record<MessageArea, readonly string[]> = {\n${lists.join("\n")}\n};\n`);
  console.log(`Written: ${Object.values(areas).flat().length} groups in ${lists.length} areas.`);
}

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

if (!process.argv.includes("--write")) {
  console.log("What each area sends to the browser");
  for (const area of Object.keys(AREA_DIRS) as MessageArea[]) {
    const listed = new Set(CLIENT_MESSAGES[area]);
    const missing = areas[area].filter((name) => !listed.has(name));
    const extra = [...listed].filter((name) => !areas[area].includes(name));
    check(`${area}: its ${areas[area].length} groups are exactly what its browser components use`, missing.length === 0 && extra.length === 0, `missing: ${missing.join(", ") || "none"}; not used: ${extra.join(", ") || "none"} — run npm run messages:write`);
  }
  check("every route group is an area of its own", uncovered.length === 0, uncovered.join(", "));
  check("a group's name built at run time is on the list in scripts/lib/client-messages.ts", unknown.length === 0, unknown.join(", "));
  check("that list names files that still exist", Object.keys(BUILT_NAMESPACES).every((file) => existsSync(join(ROOT, file))));

  for (const [area, dir] of Object.entries(AREA_DIRS)) {
    const layout = join(ROOT, dir, "layout.tsx");
    const source = existsSync(layout) ? readSource(layout) : "";
    const sends = area === "root" ? /<RootMessages locale=\{locale\} [^>]*messages=\{messages\}>/.test(source) && /CLIENT_MESSAGES\.root/.test(source) : source.includes(`<AreaMessages area="${area}">`);
    check(`${area}: its layout sends them, around everything it renders`, sends && !/return children;/.test(source), layout);
  }
  for (const [language, file] of [["en", en], ["ar", ar]] as const) {
    const broken = Object.values(CLIENT_MESSAGES).flat().filter((name) => {
      try {
        pickMessages(file as unknown as AbstractIntlMessages, [name]);
        return false;
      } catch {
        return true;
      }
    });
    check(`every group exists (${language})`, broken.length === 0, broken.join(", "));
  }
  const whole = Object.values(CLIENT_MESSAGES).flat().join(" ");
  check("the legal texts and the export file's wording stay on the server", !/LegalPages|DataExportFile/.test(whole));
  check("two trees join without changing either", JSON.stringify(mergeMessages({ a: { b: "1" } }, { a: { c: "2" } })) === '{"a":{"b":"1","c":"2"}}');
  const fallback = readSource(join(ROOT, "lib", "i18n", "missing-message.ts"));
  const users = ["components/shell/message-scope.tsx", "lib/i18n/request.ts"].map((file) => readSource(join(ROOT, file)));
  check(
    "a missing text shows nothing in production, never its key, in browser and server components alike",
    /NODE_ENV === "development" \? [^:]+ : ""/.test(fallback) && users.every((source) => /messageFallback/.test(source) && /reportMessageError/.test(source)),
  );
  check(
    "the last-resort screen's own words are every error screen's (messages/global-error.json = Shared.error)",
    JSON.stringify(globalError.en) === JSON.stringify(en.Shared.error) && JSON.stringify(globalError.ar) === JSON.stringify(ar.Shared.error),
  );
  console.log(failures === 0 ? "\nAll message checks passed." : `\n${failures} message check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}
