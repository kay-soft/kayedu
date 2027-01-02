/**
 * UP1's second process (`up1-feedback-cases.ts`): the real hooks of
 * `lib/ui/action-feedback.ts`, run by React's own browser build on a page that
 * draws nothing. It presses each kind of button and writes, as JSON, what was
 * said and how often an action ran. What is replaced is only the toast (kept in a
 * list), the texts and the form draft. No database, no browser.
 */
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..", "..");
const require = nodeModule.createRequire(join(ROOT, "package.json"));
const ts = require("typescript");
const url = (path) => pathToFileURL(join(ROOT, path)).href;

const said = (globalThis.__said = []);
const STAND_INS = {
  "@/components/ui/toast": "export const notify = (kind, words, options) => void globalThis.__said.push({ kind, words, retry: options?.action?.onClick });",
  "@/lib/client/form-draft": "export const useDraftForm = () => null;",
  "@/lib/client/unsaved-forms": "export const markFormsSaved = () => {};",
  "next-intl": "const t = (key) => key; export const useTranslations = () => t;",
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (STAND_INS[specifier]) return { url: `data:text/javascript,${encodeURIComponent(STAND_INS[specifier])}`, shortCircuit: true };
    const parent = context.parentURL ?? "";
    const base = specifier.startsWith("@/") ? join(ROOT, specifier.slice(2)) : /^\.\.?\//.test(specifier) && parent.startsWith("file:") && !parent.includes("node_modules") ? join(fileURLToPath(parent), "..", specifier) : null;
    const file = base && [base, `${base}.ts`, `${base}.tsx`].find((path) => /\.\w+$/.test(path) && existsSync(path));
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
  load(address, context, next) {
    if (!address.startsWith("file:") || address.includes("node_modules") || !/\.tsx?$/.test(address)) return next(address, context);
    const path = fileURLToPath(address);
    const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.ReactJSX }, fileName: path }).outputText;
    return { format: "module", shortCircuit: true, source: js };
  },
});

// A page with nothing on it: the components below all draw null.
const node = (nodeType, nodeName) => ({ nodeType, nodeName, tagName: nodeName, namespaceURI: "http://www.w3.org/1999/xhtml", childNodes: [], firstChild: null, lastChild: null, addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, textContent: "", querySelector: () => null });
const document = Object.assign(node(9, "#document"), { documentElement: node(1, "HTML"), body: node(1, "BODY"), defaultView: null, activeElement: null });
document.body.ownerDocument = document.documentElement.ownerDocument = document;
globalThis.document = document;
globalThis.window = Object.assign(globalThis, { document, getSelection: () => null, HTMLIFrameElement: class {}, HTMLFormElement: class {} });
globalThis.requestAnimationFrame = (run) => setTimeout(run, 1);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const React = require("react");
const { createRoot } = require("react-dom/client");
const { useActionFeedback, useDepartingActionState, useGuardedActionState } = await import(url("lib/ui/action-feedback.ts"));
const h = React.createElement;
const rest = (ms = 60) => new Promise((done) => setTimeout(done, ms));
const IDLE = { status: null, error: null };
const form = (fields = {}) => Object.entries(fields).reduce((data, [name, value]) => (data.append(name, value), data), new FormData());
const WORDS = { success: (status) => `done:${status}`, error: (key) => `refused:${key}` };

class Boundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Draws `Part` while `shown`; the action can take it away in the same step as its answer, as a redrawn page does. */
async function scene(Part, press) {
  said.length = 0;
  let setShown;
  const page = {};
  function Page() {
    const [shown, set] = React.useState(true);
    setShown = set;
    return shown ? h(Part, { page }) : null;
  }
  const root = createRoot(document.body, { onCaughtError() {}, onUncaughtError() {}, onRecoverableError() {} });
  root.render(h(React.StrictMode, null, h(Boundary, null, h(Page))));
  await rest();
  page.leave = () => setShown(false);
  await press(page);
  await rest(120);
  const heard = said.map(({ kind, words }) => `${kind} ${words}`);
  root.unmount();
  await rest(5);
  return heard;
}

const send = (page, data = form()) => React.startTransition(() => page.send(data));
const answering = (page, answer, { leaves = false } = {}) => async () => {
  page.ran = (page.ran ?? 0) + 1;
  await rest(10);
  if (leaves) React.startTransition(() => page.leave());
  return answer();
};
/** A button of one of the two kinds the app has, around the same answer. */
const button = (kind, answer, options) => {
  function Guarded({ page }) {
    const [action] = React.useState(() => answering(page, answer, options));
    const [state, dispatch] = useGuardedActionState(action, IDLE);
    useActionFeedback(state, options?.words ?? WORDS);
    React.useEffect(() => void Object.assign(page, { send: dispatch }));
    return null;
  }
  function Departing({ page }) {
    const [action] = React.useState(() => answering(page, answer, options));
    const [, dispatch] = useDepartingActionState(action, IDLE, WORDS);
    React.useEffect(() => void Object.assign(page, { send: dispatch }));
    return null;
  }
  return kind === "departing" ? Departing : Guarded;
};

const saved = () => ({ ...IDLE, status: "removed" });
const refused = () => ({ ...IDLE, error: "sessionClosed" });
const report = {};
for (const kind of ["guarded", "departing"]) {
  report[`${kind}: the row goes with the answer`] = await scene(button(kind, saved, { leaves: true }), send);
  report[`${kind}: the row goes before the answer`] = await scene(button(kind, saved), async (page) => (send(page), await rest(4), page.leave()));
  report[`${kind}: the row stays`] = await scene(button(kind, saved), send);
  report[`${kind}: refused, and the row goes`] = await scene(button(kind, refused, { leaves: true }), send);
  report[`${kind}: refused`] = await scene(button(kind, refused), send);
}
report["nobody has words for the refusal"] = await scene(button("guarded", refused, { words: { success: "done" } }), send);
report["a question is not a refusal"] = await scene(button("guarded", () => ({ ...IDLE, error: "x", gradeWarning: { a: 1 } }), { words: { success: "done" } }), send);
report["it ends on another page"] = await scene(
  button("guarded", () => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/en/classes;307;" }); }, { words: { redirected: (href) => `gone to ${href}` } }),
  send,
);
report["pressed twice"] = await scene(button("guarded", saved), async (page) => {
  send(page, form({ id: "1" }));
  send(page, form({ id: "1" }));
  await rest(80);
  said.push({ kind: "ran", words: page.ran });
});
report["two different forms"] = await scene(button("guarded", saved), async (page) => {
  send(page, form({ id: "1" }));
  send(page, form({ id: "2" }));
  await rest(80);
  said.push({ kind: "ran", words: page.ran });
});
report["saved twice, one after the other"] = await scene(button("guarded", saved), async (page) => {
  send(page);
  await rest(80);
  send(page);
});
let tries = 0;
report["no internet, then Retry"] = await scene(
  button("guarded", () => { if ((tries += 1) === 1) throw new TypeError("fetch failed"); return saved(); }),
  async (page) => {
    send(page);
    await rest(80);
    said[0]?.retry?.();
  },
);

process.stdout.write(`\n${JSON.stringify(report)}`);
process.exit(0);
