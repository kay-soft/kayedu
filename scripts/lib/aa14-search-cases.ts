/**
 * AA14's search cases (U1, D-AA14-1…5), run by `check:people`:
 * `personSearchPureCases` — the rule in memory (what a query means, the
 * ranking, the pickers) and the static rule that there is one implementation;
 * `personSearchCases` — the same rule in the database, on a throwaway branch
 * with the student who was wrongly found ("696" matched Laila Moussa through
 * her parent's phone), and the SQL trigger that folds names against
 * `foldSearchText`.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { studentMatches, teacherMatches } from "../../lib/db/people-search.ts";
import { scopedData, scopedWhere } from "../../lib/db/tenant-scope.ts";
import { matchesPersonOption } from "../../lib/picker-search.ts";
import {
  PHONE_SEARCH_MIN_DIGITS,
  accountSearchWhere,
  foldSearchText,
  matchesPerson,
  parseSearch,
  rankPeople,
  searchRank,
  studentSearchWhere,
  type SearchablePerson,
} from "../../lib/search.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** The student of the report: "696" is inside the parent's phone, never in the code or their own. */
const LAILA = { code: "1077", phone: "+201051354946", parentPhone: "+201069612345" };

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = join(dir, entry);
    if (statSync(join(ROOT, path)).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(entry)) out.push(path.replaceAll("\\", "/"));
  }
  return out;
}

const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Anything that would be a second answer to "does this person match what was typed". */
const SECOND_SEARCH: { why: string; pattern: RegExp; allowed: string[] }[] = [
  {
    why: "a text match on a person's column",
    pattern: /\b(?:firstName|lastName|firstNameAr|lastNameAr|nameSearch|studentCode|phone|altPhone|parentPhone|contactPhone|email)\s*:\s*\{\s*(?:contains|startsWith|endsWith|search)\b/,
    allowed: ["lib/search.ts"],
  },
  { why: "a person search helper of its own", pattern: /function\s+(?:\w*SearchWhere|parseSearch|searchRank|matchesPerson|rankPeople|foldSearchText)\b/, allowed: ["lib/search.ts"] },
  { why: "a phone match of its own", pattern: /\b(?:phoneMatchesQuery|phoneSearchDigits)\(/, allowed: ["lib/search.ts", "lib/phone.ts"] },
  { why: "a similarity search", pattern: /\b(?:word_)?similarity\(|pg_trgm|levenshtein/i, allowed: [] },
  { why: "a hand-made text filter", pattern: /\.toLowerCase\(\)\s*\.(?:includes|startsWith|indexOf)\(/, allowed: ["lib/search.ts"] },
];

export function personSearchPureCases(check: Check): void {
  console.log("\nAA14 (U1): search finds real matches only — the rule");
  const laila: SearchablePerson = { names: ["Laila Moussa", "ليلى موسى"], codes: [LAILA.code], phones: [LAILA.phone, null, LAILA.parentPhone], email: "laila@kayedu.test" };
  const finds = (query: string, person = laila) => matchesPerson(query, person);

  check("U1: \"696\" does not find Laila Moussa — 1 to 3 digits look at codes only", !finds("696") && !finds("٦٩٦"));
  check("U1: \"4946\" finds her by her phone", finds("4946") && finds("٤٩٤٦"));
  check(
    "U1: 4 digits or more must be one run inside a phone, never scattered digits",
    finds("5135") && !finds("4649") && !finds("1059") && PHONE_SEARCH_MIN_DIGITS === 4,
  );
  check(
    "U1: a whole phone in any spelling is the same phone (0…, +20…, 0020…, spaces, dashes, Arabic digits)",
    ["01051354946", "+201051354946", "00201051354946", "0105 135 4946", "+20 105-135-4946", "٠١٠٥١٣٥٤٩٤٦"].every((query) => searchRank(query, laila) === 2),
  );
  check("U1: a code is matched from its start, never from its middle", finds("10") && finds("107") && finds("1077") && !finds("077") && !finds("77"));
  check("U1: a number typed with + is a phone, never a code", !finds("+1077"));
  check(
    "U1: digits never match a name, and letters never match a code or a phone",
    !matchesPerson("12", { names: ["Room 12"] }) && !finds("l1077"),
  );
  check(
    "U1: letters match the start of a word, in either name, in any order",
    finds("lai") && finds("mou lai") && finds("LAILA moussa") && finds("موسى ليلى") && !finds("aila") && !finds("oussa") && !finds("laila adel"),
  );
  check(
    "U1: Arabic letter forms and marks are the same letter (alef, taa marbuta / haa, yaa / alef maqsura, harakat)",
    matchesPerson("احمد", { names: ["أحمد"] }) &&
      matchesPerson("إحسان", { names: ["احسان"] }) &&
      matchesPerson("فاطمه", { names: ["فاطمة"] }) &&
      matchesPerson("مصطفي", { names: ["مصطفى"] }) &&
      matchesPerson("مُنَى", { names: ["منى"] }) &&
      matchesPerson("منى", { names: ["مُنَى"] }),
  );
  check(
    "U1: a hyphenated or dotted name is found by each of its parts; an apostrophe is not typed",
    matchesPerson("ann", { names: ["Mary-Ann O'Neil"] }) && matchesPerson("oneil", { names: ["Mary-Ann O'Neil"] }) && matchesPerson("zoe", { names: ["Zoë"] }),
  );
  check(
    "U1: a name and a code together must both match",
    finds("laila 1077") && finds("1077 moussa") && finds("laila 4946") && !finds("laila 1001") && !finds("omar 1077") && !finds("laila 696"),
  );
  check("U1: an email matches only with an \"@\"", finds("laila@kay") && !finds("kayedu") && parseSearch("a@").kind === "email");
  check(
    "U1: what cannot be searched finds nobody, and nothing typed finds everybody (SEC-61)",
    !finds("%") && !finds("-") && !finds("@") && finds("") && finds("   "),
  );
  check(
    "U1: the ranking — exact code, code prefix, exact phone, phone contains, name",
    searchRank("1077", laila) === 0 &&
      searchRank("10", laila) === 1 &&
      searchRank("01051354946", laila) === 2 &&
      searchRank("4946", laila) === 3 &&
      searchRank("laila", laila) === 4 &&
      searchRank("zed", laila) === null,
  );
  const people = [
    { name: "Zaki", person: { names: ["Zaki"], phones: ["+201210010000"] } },
    { name: "Bassel", person: { names: ["Bassel"], codes: ["10012"] } },
    { name: "Yara", person: { names: ["Yara"], codes: ["1001"] } },
    { name: "Adel", person: { names: ["Adel"], codes: ["10011"] } },
  ];
  check(
    "U1: results come in that order, then by the shown name",
    rankPeople("1001", people, (row) => row, "en").map((row) => row.name).join() === "Yara,Adel,Bassel,Zaki",
  );
  check(
    "U1: the people pickers ask the same rule",
    matchesPersonOption("lai", { label: "Laila Moussa", altLabel: "ليلى موسى", phone: LAILA.phone }) &&
      matchesPersonOption("4946", { label: "Laila Moussa", phone: LAILA.phone }) &&
      !matchesPersonOption("494", { label: "Laila Moussa", phone: LAILA.phone }),
  );

  const offenders: string[] = [];
  for (const file of ["lib", "app", "components"].flatMap((dir) => sourceFiles(dir))) {
    const source = withoutComments(readSource(join(ROOT, file)));
    for (const rule of SECOND_SEARCH) {
      if (!rule.allowed.includes(file) && rule.pattern.test(source)) offenders.push(`${file} (${rule.why})`);
    }
  }
  check("U1: lib/search.ts is the only person search — no second implementation anywhere", offenders.length === 0, offenders.join(", "));
}

/** Names the database and the browser must fold to the same text. */
const FOLD_SAMPLES: [string, string, string, string][] = [
  ["Laila", "Moussa", "ليلى", "موسى"],
  ["Zoë", "O'Neil-Smith", "زُوِي", "أونيل-سميث"],
  ["Mary.Ann", "St. John", "ماري آن", "سانت جون"],
  ["AHMED", "El  Sayed", "أَحْمَد", "السَّيِّد"],
  ["Fatma", "Mostafa", "فاطمة", "مصطفى"],
  ["Karim", "-", "کریم", "ٱلرحمن"],
  ["Heba", "Raouf", "هـبـة", "رؤوف"],
  ["José", "D’Arc", "خوسيه", "ئيلاف"],
];

export async function personSearchCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nAA14 (U1): search finds real matches only — in the database");
  const run = randomUUID().slice(0, 8);
  const slug = `aa14-search-${run}`;
  const emailPrefix = `aa14-search-${run}-`;
  const organization = await prisma.organization.create({ data: { name: `AA14 Search ${run}` } });
  const [center, other] = await Promise.all(
    ["a", "b"].map((tag) => prisma.center.create({ data: { slug: `${slug}-${tag}`, name: `AA14 Search ${run} ${tag}`, organizationId: organization.id } })),
  );
  try {
    const student = async (centerId: string, code: string, names: [string, string, string, string], more: { phone?: string; altPhone?: string; parentPhone?: string; email?: string } = {}) => {
      const [firstName, lastName, firstNameAr, lastNameAr] = names;
      const user = await prisma.user.create({
        data: { firstName, lastName, firstNameAr, lastNameAr, locale: "en", email: `${emailPrefix}${centerId.slice(-4)}-${code}@kayedu.test` },
      });
      return prisma.studentProfile.create({
        data: scopedData(centerId, { userId: user.id, studentCode: code, firstName, lastName, firstNameAr, lastNameAr, ...more }),
      });
    };
    await student(center.id, LAILA.code, ["Laila", "Moussa", "ليلى", "موسى"], { phone: LAILA.phone, parentPhone: LAILA.parentPhone, email: `zq-${run}@kayedu.test` });
    await student(center.id, "1001", ["Yara", "Fouad", "يارا", "فؤاد"], { phone: "+201111111111" });
    await student(center.id, "10011", ["Adel", "Ramzy", "عادل", "رمزي"]);
    await student(center.id, "1100", ["Fatma", "Mostafa", "فاطمة", "مصطفى"], { phone: "+201210010000", altPhone: "+201522223333" });
    await student(other.id, "1001", ["Laila", "Moussa", "ليلى", "موسى"], { phone: LAILA.phone });

    const codes = async (query: string) =>
      (await studentMatches(prisma, center.id, { query, locale: "en" })).map((row) => row.studentCode).join(",");
    check("U1: \"696\" finds nobody (the reported case: it matched her parent's phone)", (await codes("696")) === "", await codes("696"));
    check("U1: \"4946\" finds Laila Moussa — here, not the namesake at another branch", (await codes("4946")) === LAILA.code, await codes("4946"));
    check("U1: 4 digits or more also find a parent's and a second phone", (await codes("6961")) === LAILA.code && (await codes("22223333")) === "1100");
    check(
      "U1: \"1001\" lists code 1001 first, then codes that start with it, then a phone that contains it",
      (await codes("1001")) === "1001,10011,1100",
      await codes("1001"),
    );
    check("U1: \"10\" finds codes 10… only, though every phone contains \"10\"", (await codes("10")).split(",").sort().join() === "1001,10011,1077", await codes("10"));
    check("U1: names — an English partial word, either language, Arabic letter forms", (await codes("lai")) === "1077" && (await codes("موسي")) === "1077" && (await codes("فاطمه مصطفي")) === "1100" && (await codes("aila")) === "");
    check("U1: a name with a code — both must match", (await codes("laila 1077")) === "1077" && (await codes("laila 1001")) === "");
    check("U1: an email only with an \"@\"", (await codes(`zq-${run}@`)) === "1077" && (await codes(`zq-${run}`)) === "");
    check(
      "U1: where the reader is not shown phones, digits look at codes only",
      (await prisma.studentProfile.count({ where: scopedWhere(center.id, { AND: [studentSearchWhere("4946", { phones: false }) ?? {}] }) })) === 0 &&
        (await prisma.studentProfile.count({ where: scopedWhere(center.id, { AND: [studentSearchWhere("1077", { phones: false }) ?? {}] }) })) === 1,
    );

    // Teachers: the branch's own name and phones; no code.
    const teacherUser = await prisma.user.create({ data: { firstName: "Tarek", lastName: "Nour", firstNameAr: "طارق", lastNameAr: "نور", locale: "en", email: `${emailPrefix}teacher@kayedu.test` } });
    const teacher = await prisma.membership.create({
      data: scopedData(center.id, { userId: teacherUser.id, role: "TEACHER" as const, joinedAt: new Date(), phone: "+201069600000" }),
    });
    const teachers = async (query: string) => (await teacherMatches(prisma, center.id, { query, locale: "en" })).map((row) => row.id);
    check(
      "U1: a teacher with no local name is found by the account's; a phone from 4 digits; never by 3",
      sameJson(await teachers("tar"), [teacher.id]) && sameJson(await teachers("نور طارق"), [teacher.id]) && sameJson(await teachers("6960"), [teacher.id]) && (await teachers("696")).length === 0,
    );
    await prisma.membership.update({ where: { id: teacher.id }, data: { firstName: "Teko", lastName: "Local", firstNameAr: "تيكو", lastNameAr: "محلي" } });
    check("U1: …and once the branch typed its own name, by that one", sameJson(await teachers("teko"), [teacher.id]) && (await teachers("tarek")).length === 0);

    // The admin's Users.
    const accounts = async (query: string) =>
      prisma.user.count({ where: { AND: [accountSearchWhere(query) ?? {}, { email: { startsWith: emailPrefix } }] } });
    check(
      "U1: the admin's Users search — a name, a branch's phone, a student code; never 3 digits of a phone",
      (await accounts("laila")) === 2 && (await accounts("4946")) === 2 && (await accounts("10011")) === 1 && (await accounts("696")) === 0,
    );

    // The folded column is the trigger's, and it folds as the browser does.
    const folded = await Promise.all(
      FOLD_SAMPLES.map(([firstName, lastName, firstNameAr, lastNameAr], index) =>
        prisma.user.create({
          data: { firstName, lastName, firstNameAr, lastNameAr, locale: "en", email: `${emailPrefix}fold-${index}@kayedu.test`, nameSearch: "typed by a writer" },
          select: { nameSearch: true },
        }),
      ),
    );
    const wrong = FOLD_SAMPLES.filter((names, index) => folded[index].nameSearch !== ` ${foldSearchText(names.join(" "))}`);
    check("U1: the SQL trigger folds a name exactly as foldSearchText does, whatever a writer sends", wrong.length === 0, wrong.map((names) => names.join(" ")).join(" | "));
  } finally {
    await prisma.center.deleteMany({ where: { slug: { startsWith: slug } } });
    await prisma.organization.deleteMany({ where: { id: organization.id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: emailPrefix } } });
  }
}
