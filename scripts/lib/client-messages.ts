/**
 * Which message groups each area of the app needs **in the browser** (GO4,
 * D-GO4-7), worked out from the code: from every page, layout and error screen
 * of an area, through its imports, to the modules that run in the browser — and
 * the namespaces those ask for. A server component reads the whole file on the
 * server and needs nothing sent.
 *
 * `npm run check:messages` compares the answer with `lib/i18n/client-messages.ts`,
 * the list the app uses, and `npm run messages:write` writes it.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

import { readSource } from "./source.ts";

export const ROOT = resolve(import.meta.dirname, "..", "..");
const LOCALE_DIR = join(ROOT, "app", "[locale]");

/** A namespace built at run time: the file, and every group it can ask for. A new one must be added here by hand. */
export const BUILT_NAMESPACES: Record<string, readonly string[]> = {
  "app/[locale]/(admin)/admin/users/user-support.tsx": ["AdminUsers"],
  "app/[locale]/(teacher)/teacher/assessments/delete-assessment.tsx": ["TeacherAssessments.published.delete", "TeacherAssessments.builder.delete"],
  "components/shared/image-upload-form.tsx": ["Media"],
  "components/workbooks/product-text.ts": ["Workbooks", "Codes"],
};

type Module = { client: boolean; action: boolean; imports: string[]; namespaces: string[]; unknown: number };
const cache = new Map<string, Module>();
const slashes = (path: string) => relative(ROOT, path).replace(/\\/g, "/");

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (/\.tsx?$/.test(path) && existsSync(path)) return path;
  }
  return null;
}

function readModule(path: string): Module {
  const known = cache.get(path);
  if (known) return known;
  const source = ts.createSourceFile(path, readSource(path), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Module = { client: false, action: false, imports: [], namespaces: [], unknown: 0 };
  cache.set(path, found);
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    if (statement.expression.text === "use client") found.client = true;
    if (statement.expression.text === "use server") found.action = true;
  }
  const add = (spec: ts.Expression | undefined) => {
    const target = spec && ts.isStringLiteralLike(spec) ? resolveImport(path, spec.text) : null;
    if (target) found.imports.push(target);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const names = node.importClause?.namedBindings;
      const typesOnly = node.importClause?.isTypeOnly || (!node.importClause?.name && names && ts.isNamedImports(names) && names.elements.length > 0 && names.elements.every((element) => element.isTypeOnly));
      if (!typesOnly) add(node.moduleSpecifier);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier);
      return;
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
      if (ts.isIdentifier(node.expression) && node.expression.text === "useTranslations") {
        const [argument] = node.arguments;
        if (argument && ts.isStringLiteralLike(argument)) found.namespaces.push(argument.text);
        else found.unknown += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Next's own files: where a tree of the app begins. */
const ENTRY = /^(page|layout|error|not-found|loading|template|default)\.tsx$/;

function entriesUnder(dir: string, skip: ReadonlySet<string>): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return skip.has(slashes(path)) ? [] : entriesUnder(path, skip);
    return ENTRY.test(entry.name) ? [path] : [];
  });
}

export type AreaDirs = Record<string, string>;

/** Drops `A.b` when `A` is there, sorts, and leaves out what a parent already sent. */
function compact(namespaces: Iterable<string>, sent: readonly string[]): string[] {
  const all = [...new Set(namespaces)].sort();
  const covers = (list: readonly string[], name: string) => list.some((other) => name === other || name.startsWith(`${other}.`));
  return all.filter((name) => !covers(sent, name) && !covers(all.filter((other) => other !== name), name));
}

export type Computed = { areas: Record<string, string[]>; unknown: string[]; uncovered: string[] };

/**
 * `dirs` maps an area to its folder (from the repository's root); the area
 * `root` is the root layout and whatever no other area holds. An area inside
 * another adds to it.
 */
export function computeClientMessages(dirs: AreaDirs): Computed {
  const unknown = new Set<string>();
  const needs = new Map<string, Set<string>>();
  const all = new Set(Object.values(dirs));
  for (const [area, dir] of Object.entries(dirs)) {
    const skip = new Set([...all].filter((other) => other !== dir));
    const wanted = new Set<string>();
    const seen = new Set<string>();
    const walk = (path: string, inBrowser: boolean): void => {
      const found = readModule(path);
      if (found.action) return;
      const browser = inBrowser || found.client;
      const key = `${browser ? "b" : "s"}:${path}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (browser) {
        for (const name of found.namespaces) wanted.add(name);
        if (found.unknown > 0) {
          const built = BUILT_NAMESPACES[slashes(path)];
          if (built) for (const name of built) wanted.add(name);
          else unknown.add(slashes(path));
        }
      }
      for (const next of found.imports) walk(next, browser);
    };
    for (const entry of entriesUnder(join(ROOT, dir), skip)) walk(entry, false);
    needs.set(area, wanted);
  }
  const areas: Record<string, string[]> = {};
  const rootNeeds = compact(needs.get("root") ?? [], []);
  for (const [area, wanted] of needs) {
    const parents = Object.entries(dirs).filter(([other, dir]) => other !== area && dirs[area].startsWith(`${dir}/`)).map(([other]) => other);
    const sent = area === "root" ? [] : [...rootNeeds, ...parents.filter((other) => other !== "root").flatMap((other) => compact(needs.get(other) ?? [], rootNeeds))];
    areas[area] = compact(wanted, sent);
  }
  const uncovered = readdirSync(LOCALE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\(/.test(entry.name))
    .map((entry) => `app/[locale]/${entry.name}`)
    .filter((dir) => !all.has(dir));
  return { areas, unknown: [...unknown].sort(), uncovered };
}
