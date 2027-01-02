import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";

import { readSource } from "./source.ts";

/**
 * **Every audit action the code writes, read from the source** — each
 * `writeAuditLog` / `writeAuditRow` call in app/, lib/ and prisma/ (the seed),
 * its `action` followed to what it can be: a literal, a template's fixed start
 * ("platform.catalog.*"), a constant or a constant object's member, a ternary's
 * two sides, a `for … of` over a literal list, or a wrapper's parameter at the
 * wrapper's own callers. `check:audit-retention` proves each one is classified;
 * the audit-sentence cases (BUG4) prove each one says what happened.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/** Every `.ts`/`.tsx` file under a folder of the repo, as absolute paths. */
export function walk(dir: string): string[] {
  const absolute = join(ROOT, dir);
  if (!existsSync(absolute)) return [];
  const out: string[] = [];
  for (const name of readdirSync(absolute)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) out.push(...walk(relative(ROOT, path)));
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

export const rel = (path: string) => relative(ROOT, path).replace(/\\/g, "/");

const WRITERS = new Set(["writeAuditLog", "writeAuditRow", "auditRowData"]);
/** The writers themselves (their `action` is the caller's). */
const WRITER_FILES = new Set(["lib/db/audit-row.ts", "lib/db/audit.ts"]);

const sources = [...walk("app"), ...walk("lib"), ...walk("prisma")].map((file) =>
  ts.createSourceFile(file, readSource(file), ts.ScriptTarget.Latest, true),
);

/** Top-level `const NAME = "x"` and `const NAME = { key: "x" }`, across files (names are unique enough). */
const constStrings = new Map<string, string[]>();
const constObjects = new Map<string, Map<string, string>>();
function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}
for (const sf of sources) {
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const init = unwrap(decl.initializer);
      if (ts.isStringLiteralLike(init)) constStrings.set(decl.name.text, [init.text]);
      if (ts.isObjectLiteralExpression(init)) {
        const members = new Map<string, string>();
        for (const prop of init.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
          const value = unwrap(prop.initializer);
          if (key && ts.isStringLiteralLike(value)) members.set(key, value.text);
        }
        if (members.size > 0) constObjects.set(decl.name.text, members);
      }
    }
  }
}

export type Site = { where: string; text: string };
export const written = new Map<string, Site[]>();
export const unresolved: Site[] = [];

function siteOf(node: ts.Node): Site {
  const sf = node.getSourceFile();
  return { where: `${rel(sf.fileName)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, text: node.getText().slice(0, 80) };
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | null {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current) || ts.isArrowFunction(current) || ts.isFunctionExpression(current) || ts.isMethodDeclaration(current)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

function functionName(fn: ts.FunctionLikeDeclaration): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
  return null;
}

function isExported(fn: ts.FunctionLikeDeclaration): boolean {
  const exportKeyword = (node: ts.Node) =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword);
  if (exportKeyword(fn)) return true;
  // `export const name = (…) => …`
  const statement = fn.parent?.parent?.parent;
  return Boolean(statement && ts.isVariableStatement(statement) && exportKeyword(statement));
}

/**
 * Every call of a function named `name`: in its own file, and in every file
 * only when it is exported (two private `audit` helpers in two files are two
 * functions).
 */
function callsOf(name: string, home: ts.SourceFile, exported: boolean): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  for (const sf of exported ? sources : [home]) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = ts.isIdentifier(node.expression)
          ? node.expression.text
          : ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name.text
            : null;
        if (callee === name) found.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return found;
}

function actionProperty(obj: ts.ObjectLiteralExpression): ts.Expression | null {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === "action") return prop.initializer;
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === "action") return prop.name;
  }
  return null;
}

/** The values an action expression can take; `null` when it cannot be read. Template starts end in "*". */
function resolveAction(expression: ts.Expression, depth = 0): string[] | null {
  if (depth > 4) return null;
  const e = unwrap(expression);
  if (ts.isStringLiteralLike(e)) return [e.text];
  if (ts.isTemplateExpression(e)) return [`${e.head.text}*`];
  if (ts.isConditionalExpression(e)) {
    const a = resolveAction(e.whenTrue, depth);
    const b = resolveAction(e.whenFalse, depth);
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
    const member = constObjects.get(e.expression.text)?.get(e.name.text);
    if (member) return [member];
    // `input.action` where `input` is a parameter of a named function: follow its callers.
    return fromParameter(e, e.expression.text, depth, "action");
  }
  if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression)) {
    const members = constObjects.get(e.expression.text);
    return members ? [...members.values()] : null;
  }
  if (ts.isIdentifier(e)) {
    const constant = constStrings.get(e.text);
    if (constant) return constant;
    const fromLoop = fromForOf(e);
    if (fromLoop) return fromLoop;
    return fromParameter(e, e.text, depth, null);
  }
  return null;
}

/** `for (const [action, …] of [["a", …], ["b", …]] as const)` → ["a", "b"]. */
function fromForOf(identifier: ts.Identifier): string[] | null {
  let current: ts.Node | undefined = identifier.parent;
  while (current) {
    if (ts.isForOfStatement(current) && ts.isVariableDeclarationList(current.initializer)) {
      const binding = current.initializer.declarations[0]?.name;
      const list = unwrap(current.expression);
      if (binding && ts.isArrayBindingPattern(binding) && ts.isArrayLiteralExpression(list)) {
        const index = binding.elements.findIndex((el) => ts.isBindingElement(el) && ts.isIdentifier(el.name) && el.name.text === identifier.text);
        if (index >= 0) {
          const values: string[] = [];
          for (const row of list.elements) {
            const tuple = unwrap(row);
            const item = ts.isArrayLiteralExpression(tuple) ? tuple.elements[index] : undefined;
            const value = item ? unwrap(item) : undefined;
            if (!value || !ts.isStringLiteralLike(value)) return null;
            values.push(value.text);
          }
          return values;
        }
      }
    }
    current = current.parent;
  }
  return null;
}

/**
 * `name` (or `name.member`) is a parameter of the enclosing named function:
 * read the matching argument at each of that function's calls.
 */
function fromParameter(node: ts.Node, name: string, depth: number, member: string | null): string[] | null {
  const fn = enclosingFunction(node);
  if (!fn) return null;
  const index = fn.parameters.findIndex((param) => ts.isIdentifier(param.name) && param.name.text === name);
  const fnName = functionName(fn);
  if (index < 0 || !fnName) return null;
  const calls = callsOf(fnName, fn.getSourceFile(), isExported(fn)).filter((call) => call.arguments.length > index);
  if (calls.length === 0) return null;
  const values: string[] = [];
  for (const call of calls) {
    const arg = unwrap(call.arguments[index]);
    let resolved: string[] | null = null;
    if (member === null) resolved = resolveAction(arg, depth + 1);
    else if (ts.isObjectLiteralExpression(arg)) {
      const prop = actionProperty(arg);
      resolved = prop ? resolveAction(prop, depth + 1) : null;
    }
    if (!resolved) return null;
    values.push(...resolved);
  }
  return values;
}

/**
 * Which keys each action's stored `before`/`after` can hold, with where it is
 * written: the payload's literal keys, through its conditional spreads and
 * through a helper or a constant of the same file. A key this cannot follow is
 * only missing here, never guessed.
 */
export const payloadKeys = new Map<string, Map<string, string>>();

function keysOf(expr: ts.Expression, sf: ts.SourceFile, depth = 0): string[] {
  const e = unwrap(expr);
  if (depth > 6) return [];
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.flatMap((prop) =>
      ts.isSpreadAssignment(prop)
        ? keysOf(prop.expression, sf, depth + 1)
        : prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name))
          ? [prop.name.text]
          : [],
    );
  }
  if (ts.isConditionalExpression(e)) return [...keysOf(e.whenTrue, sf, depth + 1), ...keysOf(e.whenFalse, sf, depth + 1)];
  const name = ts.isIdentifier(e) ? e.text : ts.isCallExpression(e) && ts.isIdentifier(e.expression) ? e.expression.text : null;
  if (!name) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name && node.body) {
      const returns = (inner: ts.Node) => {
        if (ts.isReturnStatement(inner) && inner.expression) found.push(...keysOf(inner.expression, sf, depth + 1));
        else if (!ts.isFunctionLike(inner)) ts.forEachChild(inner, returns);
      };
      returns(node.body);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      const init = unwrap(node.initializer);
      if (ts.isArrowFunction(init) && !ts.isBlock(init.body)) found.push(...keysOf(init.body, sf, depth + 1));
      else if (!ts.isIdentifier(init) || init.text !== name) found.push(...keysOf(init, sf, depth + 1));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

for (const sf of sources) {
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const prop = actionProperty(node);
      const actions = prop ? resolveAction(prop) : null;
      const payloads = node.properties.filter(
        (item): item is ts.PropertyAssignment =>
          ts.isPropertyAssignment(item) && ts.isIdentifier(item.name) && (item.name.text === "before" || item.name.text === "after"),
      );
      if (actions && payloads.length > 0) {
        const keys = payloads.flatMap((item) => keysOf(item.initializer, sf));
        for (const action of actions) {
          const held = payloadKeys.get(action) ?? new Map<string, string>();
          for (const key of keys) held.set(key, siteOf(node).where);
          payloadKeys.set(action, held);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

export let writerCalls = 0;
for (const sf of sources) {
  if (WRITER_FILES.has(rel(sf.fileName))) continue;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression)
        ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text
          : null;
      if (callee && WRITERS.has(callee)) {
        writerCalls += 1;
        const obj = node.arguments.map(unwrap).find(ts.isObjectLiteralExpression);
        const prop = obj ? actionProperty(obj) : null;
        // A wrapper that hands its whole `input` on (the demo seed's `pastAudit`): read what each of its callers passes.
        const handedOn = obj ? undefined : node.arguments.map(unwrap).find(ts.isIdentifier);
        const values = prop ? resolveAction(prop) : handedOn ? fromParameter(handedOn, handedOn.text, 0, "action") : null;
        if (!values) unresolved.push(siteOf(node));
        else for (const value of values) written.set(value, [...(written.get(value) ?? []), siteOf(node)]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
