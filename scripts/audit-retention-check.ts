/**
 * Audit retention gate (Z10, D-Z10 item 2) — static, no database:
 *
 *   npm run check:audit-retention
 *
 * Proves the retention list in `lib/audit-retention.ts` covers what the code
 * writes, and that the prune can only delete what the list allows:
 *   1. every audit action the code writes — each `writeAuditLog` /
 *      `writeAuditRow` call in app/, lib/ and prisma/ (the seed), its
 *      `action` read from the source: a literal, a template's fixed start, a
 *      constant (or a constant object's member, or every member when indexed),
 *      a ternary's two sides, a `for … of` over a literal list, or a wrapper's
 *      parameter followed to the wrapper's own callers — is classified, kept
 *      5 years or kept 30 days. A call whose action cannot be read fails: an
 *      unreadable action could be an unclassified one;
 *   2. no pattern sits in both lists, and none carries a SQL wildcard;
 *   3. the tier rules: money, permission, security and support-mode rows are
 *      5 years; routine rows 30 days; an unlisted action 5 years;
 *   4. the prune deletes only through the maintenance path
 *      (`kayedu.audit_maintenance`, transaction-local) — nothing else in the
 *      app sets it or deletes an audit row — and the append-only trigger was
 *      not touched by Z10's migration;
 *   5. it runs lazily (rule 12): from the admin layout and the branch Audit
 *      trail page, after the response, and no cron is configured.
 *
 * Patterns that match nothing written today are listed as a note, not a
 * failure (the list may name an action ahead of its writer).
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import ts from "typescript";

import {
  FIVE_YEAR_AUDIT_ACTIONS,
  THIRTY_DAY_AUDIT_ACTIONS,
  auditActionMatches,
  auditRetentionConflicts,
  auditRetentionTier,
  isClassifiedAuditAction,
  thirtyDaySqlPatterns,
} from "../lib/audit-retention.ts";
import { readSource } from "./lib/source.ts";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

let failures = 0;
function check(name: string, passed: boolean, detail = "") {
  if (passed) console.log(`  PASS  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function walk(dir: string): string[] {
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

const rel = (path: string) => relative(ROOT, path).replace(/\\/g, "/");
const read = (path: string) => readSource(join(ROOT, path));

// ── 1. Every written action ────────────────────────────────────────────────

const WRITERS = new Set(["writeAuditLog", "writeAuditRow"]);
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

type Site = { where: string; text: string };
const written = new Map<string, Site[]>();
const unresolved: Site[] = [];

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

let writerCalls = 0;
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
        const values = prop ? resolveAction(prop) : null;
        if (!values) unresolved.push(siteOf(node));
        else for (const value of values) written.set(value, [...(written.get(value) ?? []), siteOf(node)]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

console.log("\ncheck:audit-retention — every written action is classified\n");
check(`the source has audit writes to read (${writerCalls} calls, ${written.size} actions)`, writerCalls > 100 && written.size > 100);
check(
  "every writeAuditLog / writeAuditRow call's action can be read from the source",
  unresolved.length === 0,
  unresolved.map((site) => `${site.where} (${site.text})`).join("; "),
);

/** A template's fixed start ("platform.catalog.*") is classified when a prefix pattern covers it. */
function classified(action: string): boolean {
  if (!action.endsWith("*")) return isClassifiedAuditAction(action);
  const start = action.slice(0, -1);
  return [...FIVE_YEAR_AUDIT_ACTIONS, ...THIRTY_DAY_AUDIT_ACTIONS].some((pattern) => pattern.endsWith(".") && start.startsWith(pattern));
}
const unclassified = [...written.keys()].filter((action) => !classified(action)).sort();
check(
  "every written action is in lib/audit-retention.ts (kept 5 years or kept 30 days)",
  unclassified.length === 0,
  unclassified.map((action) => `${action} (${written.get(action)?.[0]?.where})`).join("; "),
);

// ── 2. The lists themselves ────────────────────────────────────────────────

console.log("\ncheck:audit-retention — the two lists\n");
const conflicts = auditRetentionConflicts();
check("no pattern is in both lists, and none carries a SQL wildcard", conflicts.length === 0, conflicts.join("; "));
check("both lists are non-empty", FIVE_YEAR_AUDIT_ACTIONS.length > 0 && THIRTY_DAY_AUDIT_ACTIONS.length > 0);

// ── 3. The tiers ───────────────────────────────────────────────────────────

console.log("\ncheck:audit-retention — the tiers (D-Z10 item 2)\n");
const fiveYear = [
  "payment.record", "payment.void", "payment.refund", "payment.discount",
  "session.discount.set", "session.discount.clear",
  "settlement.create", "settlement.pay", "settlement.adjust",
  "expense.create", "expense.void",
  "workbook.sale", "workbook.sale.void", "workbook.teacher.pay", "workbook.delete", "workbook.stock.received",
  "permission.matrix.update", "membership.role.change", "membership.branch.grant", "membership.create",
  "membership.signature.update", "membership.signature.remove",
  "attendance.correct",
  "user.sessions.cutoff", "platform.user.ban", "platform.user.unban", "platform.support.start", "platform.support.access",
  "platform.billing.plan.set", "platform.payment.record", "platform.payment.void", "platform.premium.grant",
  "audit.prune",
];
const thirtyDay = [
  "classGroup.create", "classGroup.update", "session.create", "session.cancel", "session.close", "room.update",
  "center.settings.update", "catalog.selection.update", "platform.catalog.reorder", "platform.announcement.publish",
  "changeRequest.approve", "student.create", "workbook.create", "enrollment.create", "catalog.scope.update",
];
const wrong5 = fiveYear.filter((action) => auditRetentionTier(action) !== "FIVE_YEARS");
const wrong30 = thirtyDay.filter((action) => auditRetentionTier(action) !== "THIRTY_DAYS");
check("money, permission, security, billing and attendance-correction actions are kept 5 years", wrong5.length === 0, wrong5.join(", "));
check("routine actions (class, session, room, settings, catalog, notices, requests) are kept 30 days", wrong30.length === 0, wrong30.join(", "));
check(
  "AA6: a session's cut change is money (5 years); its hours are routine (30 days)",
  auditRetentionTier("session.cut.change") === "FIVE_YEARS" && auditRetentionTier("session.hours.change") === "THIRTY_DAYS",
);
// AA13 (B4, D-AA13-5), OLD -> NEW (given): attempt.grade is kept 30 days -> kept 5 years.
check(
  "AA13: attempt.grade is kept 5 years, a correction like attendance.correct; attempt.start and attempt.submit stay 30 days",
  auditRetentionTier("attempt.grade") === "FIVE_YEARS" && auditRetentionTier("attempt.start") === "THIRTY_DAYS" &&
    auditRetentionTier("attempt.submit") === "THIRTY_DAYS",
);
check(
  "AA13: no 30-day SQL pattern of the prune can take an attempt.grade row (no \"attempt.\" prefix)",
  !thirtyDaySqlPatterns().exact.includes("attempt.grade") &&
    thirtyDaySqlPatterns().like.every((pattern) => !"attempt.grade".startsWith(pattern.slice(0, -1))),
);
check("an action in neither list is kept 5 years (the safe default)", auditRetentionTier("someday.new.action") === "FIVE_YEARS");
check("a support-mode row is kept 5 years whatever its action", auditRetentionTier("room.update", "PLATFORM_SUPPORT") === "FIVE_YEARS");

const stale = [...FIVE_YEAR_AUDIT_ACTIONS, ...THIRTY_DAY_AUDIT_ACTIONS].filter(
  (pattern) => ![...written.keys()].some((action) => auditActionMatches(action.replace(/\*$/, ""), pattern) || (action.endsWith("*") && action.slice(0, -1) === pattern)),
);
if (stale.length > 0) console.log(`  NOTE  patterns that match nothing written today: ${stale.join(", ")}`);

// ── 4. Deleting only through the maintenance path ──────────────────────────

console.log("\ncheck:audit-retention — the prune deletes only through the maintenance path\n");
const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const prune = strip(read("lib/db/audit-prune.ts"));
check(
  "the prune's DELETE runs in one transaction with set_config('kayedu.audit_maintenance', 'on', true)",
  /\$transaction\(\[\s*db\.\$executeRaw`SELECT set_config\('kayedu\.audit_maintenance', 'on', true\)`,\s*db\.\$executeRaw`DELETE FROM "AuditLog"/.test(prune),
);
check("the prune deletes in batches of AUDIT_PRUNE_BATCH_SIZE", /LIMIT \$\{AUDIT_PRUNE_BATCH_SIZE\}/.test(prune));
check(
  "the 30-day tier needs a USER row whose action is on the 30-day list, older than 30 days",
  /"actorKind" = 'USER' AND \("action" = ANY\(\$\{exact\}::text\[\]\) OR "action" LIKE ANY\(\$\{like\}::text\[\]\)\)/.test(prune) &&
    /\$\{routineCondition\(\)\} AND "createdAt" < \$\{routine\}/.test(prune),
);
check("the 5-year tier is every other row older than 5 years", /NOT \$\{routineCondition\(\)\} AND "createdAt" < \$\{kept\}/.test(prune));
check(
  "the claim takes a transaction-level advisory lock and the marker row FOR UPDATE",
  /pg_try_advisory_xact_lock\(hashtext\(/.test(prune) && /FROM "AuditPruneMarker" WHERE "id" = 1 FOR UPDATE/.test(prune),
);
check("each run writes one audit.prune row", /action: AUDIT_PRUNE_ACTION/.test(prune));
check("a failed prune is caught (never breaks a page)", /catch \(error\)[\s\S]*?return null;/.test(prune));
const elsewhere = [...walk("app"), ...walk("lib")]
  .map(rel)
  .filter((file) => file !== "lib/db/audit-prune.ts")
  .filter((file) => {
    const source = strip(read(file));
    return /audit_maintenance/.test(source) || /auditLog\.delete(Many)?\(/.test(source) || /DELETE FROM "AuditLog"/.test(source);
  });
check("nothing else in app/ or lib/ sets the maintenance flag or deletes an audit row", elsewhere.length === 0, elsewhere.join(", "));
const migration = read("prisma/migrations/20261210090000_z10_audit_retention/migration.sql");
check(
  "Z10's migration does not touch the append-only trigger",
  !/kayedu_audit_log_append_only|AuditLog_append_only|DROP TRIGGER|CREATE (OR REPLACE )?FUNCTION/.test(strip(migration).replace(/--.*$/gm, "")),
);
check("the marker table has RLS on and one row only", /ALTER TABLE "AuditPruneMarker" ENABLE ROW LEVEL SECURITY/.test(migration) && /CHECK \("id" = 1\)/.test(migration));

// ── 5. Lazy, no cron ───────────────────────────────────────────────────────

console.log("\ncheck:audit-retention — lazy, no cron (rule 12)\n");
const after = strip(read("lib/db/audit-prune-after.ts"));
check("the prune is asked for after the response (next/server `after`)", /from "next\/server"/.test(after) && /after\(async \(\) => \{\s*await maybePruneAuditLog\(prisma\)/.test(after));
check("the admin console's layout asks for it", /schedulePruneAfterResponse\(\)/.test(strip(read("app/[locale]/(admin)/layout.tsx"))));
const auditPage = strip(read("app/[locale]/(center)/audit/page.tsx"));
check(
  "the branch Audit trail asks for it, after its permission check",
  /requirePermission\(ctx, "audit\.view"\);\s*schedulePruneAfterResponse\(\)/.test(auditPage),
);
const vercel = existsSync(join(ROOT, "vercel.json")) ? read("vercel.json") : "{}";
check("no cron is configured (vercel.json has no crons)", !/"crons"/.test(vercel));

console.log(failures === 0 ? "\ncheck:audit-retention: all pass\n" : `\ncheck:audit-retention: ${failures} failing\n`);
process.exit(failures === 0 ? 0 : 1);
