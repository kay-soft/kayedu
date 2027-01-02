/** The second process of `page-output.ts`: pages as JSON on stdin, what each one sends to the browser as JSON on stdout. */
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isQuestion } from "./counted-query.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const require = nodeModule.createRequire(join(ROOT, "package.json"));
const ts = require("typescript");
const flight = require("next/dist/compiled/react-server-dom-webpack/server.node");
const { PrismaClient } = require("@prisma/client");
const { createTranslator } = await import("use-intl/core");

const pages = JSON.parse(readFileSync(0, "utf8"));
const messages = Object.fromEntries(["en", "ar"].map((locale) => [locale, JSON.parse(readFileSync(join(ROOT, "messages", `${locale}.json`), "utf8"))]));
const gate = (globalThis.__gatePage = { page: pages[0], flight, prisma: new PrismaClient({ log: [{ emit: "event", level: "query" }] }) });
let queries = 0;
gate.prisma.$on("query", (event) => void (queries += isQuestion(event.query) ? 1 : 0));
// The app's client (lib/db/client.ts) takes the one already on globalThis.
globalThis.prisma = gate.prisma;

const url = (path) => pathToFileURL(join(ROOT, path)).href;
const { FORMATS } = await import(url("lib/i18n/formats.ts"));
gate.messages = messages;
gate.translator = (namespace) => {
  // A page may ask for texts in a language of its own (the report for the parent, ADD4).
  const locale = namespace?.locale ?? gate.locale;
  return createTranslator({ locale, messages: messages[locale], namespace: typeof namespace === "string" ? namespace : namespace?.namespace, formats: FORMATS, timeZone: "UTC" });
};

const G = "const g = globalThis.__gatePage;";
const NAVIGATION =
  "class Stopped extends Error {} export const redirect = (to) => { throw new Stopped('redirect ' + JSON.stringify(to)); }; export const permanentRedirect = redirect; export const notFound = () => { throw new Stopped('notFound'); };";
const CLIENT = (id, names) => `${G} const make = (name) => g.flight.registerClientReference(() => null, ${JSON.stringify(id)}, name);`
  + names.map((name) => (name === "default" ? "export default make('default');" : `export const ${name} = make(${JSON.stringify(name)});`)).join("\n");
/** The icons: drawn in the browser's half of React, so each is a client component here. */
const icons = [...readFileSync(join(ROOT, "node_modules/lucide-react/dist/esm/lucide-react.mjs"), "utf8").matchAll(/default as (\w+)/g)].map((match) => match[1]);
const FILES = { "stand-in:icons": CLIENT("lucide-react", [...new Set(icons)]) };
const STAND_INS = {
  "server-only": "export {}",
  "next/cache": "export const revalidatePath = () => {}; export const revalidateTag = () => {}; export const unstable_cache = (f) => f; export const unstable_noStore = () => {};",
  "next/headers": `${G} const kept = () => g.page.cookies ?? {}; export const cookies = async () => ({ get: (name) => (name in kept() ? { name, value: kept()[name] } : undefined), getAll: () => Object.entries(kept()).map(([name, value]) => ({ name, value })), has: (name) => name in kept() }); export const headers = async () => new Headers();`,
  "next/server": "export const after = () => {}; export const connection = async () => {};",
  "next/navigation": NAVIGATION,
  "next/link": CLIENT("next/link", ["default"]),
  "next/image": CLIENT("next/image", ["default"]),
  "next-intl": `${G} export const useTranslations = (n) => g.translator(n); export const useLocale = () => g.locale; export const hasLocale = (all, one) => all.includes(one);`,
  "next-intl/server": `${G} export const getTranslations = async (n) => g.translator(n); export const getLocale = async () => g.locale; export const getMessages = async () => g.messages[g.locale]; export const setRequestLocale = () => {};`,
  "@/lib/i18n/navigation": NAVIGATION + CLIENT("navigation", ["Link"]),
  "@/lib/auth/session": `import { cache } from "react"; ${G} export const getCurrentUser = cache(async () => g.prisma.user.findUnique({ where: { id: g.page.userId } })); export const getAuthUser = async () => null; export const getSessionClaims = async () => ({ sessionId: null, signedInAt: null });`,
};

/** The names a module exports, from its own source. */
function exportsOf(source, path) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const names = new Set();
  for (const node of file.statements) {
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) for (const item of node.exportClause.elements) names.add(item.name.text);
    const flags = ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []).map((item) => item.kind) : [];
    if (!flags.includes(ts.SyntaxKind.ExportKeyword)) continue;
    if (flags.includes(ts.SyntaxKind.DefaultKeyword)) names.add("default");
    else if (ts.isVariableStatement(node)) for (const item of node.declarationList.declarations) names.add(item.name.getText(file));
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) names.add(node.name.text);
  }
  const first = file.statements[0];
  const directive = first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) ? first.expression.text : null;
  return { names: [...names], directive };
}

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL ?? "";
    if (STAND_INS[specifier] && !parent.includes("node_modules")) return { url: `data:text/javascript,${encodeURIComponent(STAND_INS[specifier])}`, shortCircuit: true };
    if (specifier === "lucide-react") return { url: "stand-in:icons", shortCircuit: true };
    // "react" from a stand-in, which has no folder of its own.
    if (parent.startsWith("data:")) return next(specifier, { ...context, parentURL: url("package.json") });
    const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : /^\.\.?\//.test(specifier) && parent.startsWith("file:") && !parent.includes("node_modules") ? join(fileURLToPath(parent), "..", specifier) : null;
    const file = base && [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((path) => /\.\w+$/.test(path) && existsSync(path));
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
  load(address, context, next) {
    if (FILES[address]) return { format: "module", shortCircuit: true, source: FILES[address] };
    const inPackage = address.includes("node_modules");
    if (!address.startsWith("file:") || !(inPackage ? /\.mjs$/ : /\.tsx?$/).test(address)) return next(address, context);
    const path = fileURLToPath(address);
    const source = readFileSync(path, "utf8");
    // A package's own file is replaced only when it says "use client", as Next does.
    if (inPackage && !/^\s*["']use client["']/.test(source)) return next(address, context);
    const { names, directive } = exportsOf(source, path);
    // As Next does: a client component and a Server Action are references; the props given to one are sent.
    if (directive === "use client") return { format: "module", shortCircuit: true, source: CLIENT(address, names) };
    if (directive === "use server") {
      return { format: "module", shortCircuit: true, source: G + names.map((name) => `export const ${name} = g.flight.registerServerReference(async () => {}, ${JSON.stringify(address)}, "${name}");`).join("\n") };
    }
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.ReactJSX }, fileName: path }).outputText;
    return { format: "module", shortCircuit: true, source: js };
  },
});

const React = require("react");
/** Every client component is one this map knows. */
const clientMap = new Proxy({}, { get: (_, id) => ({ id: String(id), chunks: [], name: "*" }) });

/** A page that has not finished after this long is reported as stopped: one stuck page never holds the rest. */
const PAGE_LIMIT_MS = 60_000;

/** Everything the page sends, or null when it did not finish in time. */
async function readAll(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  let timer;
  const late = new Promise((done) => (timer = setTimeout(done, PAGE_LIMIT_MS, null)));
  try {
    for (;;) {
      const part = await Promise.race([reader.read(), late]);
      if (part === null) return null;
      if (part.done) return output + decoder.decode();
      output += decoder.decode(part.value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
  }
}

async function render(page) {
  const { default: Page } = await import(url(page.file));
  const stopped = [];
  queries = 0;
  const element = React.createElement(Page, { params: Promise.resolve({ locale: gate.locale, ...page.params }), searchParams: Promise.resolve(page.search ?? {}) });
  const stream = flight.renderToReadableStream(element, clientMap, { onError: (error) => void stopped.push(String(error?.message ?? error)) });
  const output = await readAll(stream);
  return output === null ? { output: "", stopped: [`did not finish in ${PAGE_LIMIT_MS / 1000} seconds`], queries } : { output, stopped, queries };
}

const results = [];
for (const page of pages) {
  gate.page = page;
  gate.locale = page.locale ?? "en";
  results.push(await render(page));
}
process.stdout.write(`\n${JSON.stringify(results)}`);
await gate.prisma.$disconnect();
