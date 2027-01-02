import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

/**
 * UP1 (D-UP1-1) — reads every client file and finds **what sends a Server Action**:
 * the action hooks, and the actions called straight from a press. For each it says
 * what the person is told. `check:design` fails on one that says nothing, and
 * prints how many there are. It reads files only.
 */
export type Sender = {
  file: string;
  line: number;
  /** The hook, or the action called by itself. */
  by: string;
  /** What the hook is given: the action's name, or the function around it. */
  action: string;
  state: string;
  success: boolean;
  error: boolean;
};

const HOOKS = new Set(["useGuardedActionState", "useDepartingActionState", "useOneTimeAction"]);

/** The hooks' own files: what they send is their callers'. */
const OWN_FILES = new Set(["lib/ui/action-feedback.ts", "lib/ui/one-time-window.tsx"]);

/** Called by a hook's own action, or by a function handed to one: that hook says its answer. */
function insideHook(node: ts.Node): boolean {
  for (let at: ts.Node = node.parent; at; at = at.parent) {
    if (ts.isCallExpression(at) && ts.isIdentifier(at.expression) && HOOKS.has(at.expression.text)) return true;
  }
  return false;
}

/** The component or hook a call stands in. */
function componentOf(node: ts.Node, sf: ts.SourceFile): ts.Node {
  let found: ts.Node = sf;
  for (let at: ts.Node = node.parent; at; at = at.parent) if (ts.isFunctionDeclaration(at)) found = at;
  return found;
}

function filesUnder(root: string, dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) filesUnder(root, path, found);
    else if (/\.tsx?$/.test(entry.name)) found.push(path);
  }
  return found;
}

const isServerFile = (source: string) => /^\s*["']use server["']/.test(source);

/** Every exported name of the "use server" files. */
function serverActions(sources: Map<string, string>): Set<string> {
  const names = new Set<string>();
  for (const source of sources.values()) {
    if (!isServerFile(source)) continue;
    for (const match of source.matchAll(/export\s+async\s+function\s+(\w+)/g)) names.add(match[1]);
  }
  return names;
}

/** A state and every name the same answer goes by in its file. */
function namesOf(source: string, state: string): string[] {
  const names = new Set([state]);
  // A name found is looked for in its turn: `state` may be one of three, and `answer` comes from it.
  for (const name of names) {
    const word = `\\b${name}\\b`;
    // Two modes of one form merged into one (`const state = a ? x : y`), and the newest of several.
    for (const match of source.matchAll(new RegExp(`const\\s+(\\w+)\\s*(?::[^=;]+)?=(?!>)[^;{]*${word}`, "g"))) names.add(match[1]);
    // BUG2: the answer while it is still about what the form asks.
    for (const match of source.matchAll(new RegExp(`const\\s*\\{[^}]*\\banswer(?::\\s*(\\w+))?[^}]*\\}\\s*=\\s*use\\w+\\([^;]*${word}`, "g"))) names.add(match[1] ?? "answer");
  }
  return [...names];
}

/** The second argument of each `useActionFeedback(<state>, …)`. */
function feedbackOf(sf: ts.SourceFile, within: ts.Node, names: readonly string[]): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === "useActionFeedback" && names.includes(node.arguments[0]?.getText(sf) ?? "")) {
      const words = node.arguments[1];
      if (words && ts.isObjectLiteralExpression(words)) {
        for (const property of words.properties) if (property.name) found.push(property.name.getText(sf));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(within);
  return found;
}

export function findSenders(root: string): { senders: Sender[]; direct: Sender[]; forms: Sender[] } {
  const sources = new Map<string, string>();
  for (const dir of ["app", "components", "lib/ui"]) for (const file of filesUnder(root, dir)) sources.set(file, readFileSync(join(root, file), "utf8"));
  const actions = serverActions(sources);
  const senders: Sender[] = [];
  const direct: Sender[] = [];
  const forms: Sender[] = [];

  for (const [file, source] of sources) {
    for (const match of source.matchAll(/<form\b[^>]*?\baction=\{(\w+)\}/g)) {
      // A hook's own dispatch may have an action's name.
      if (!actions.has(match[1]) || new RegExp(`const \\[\\w*, ${match[1]}\\b`).test(source)) continue;
      forms.push({ file, line: source.slice(0, match.index).split("\n").length, by: match[1], action: match[1], state: "", success: false, error: false });
    }
    if (isServerFile(source) || !/^\s*(?:\/\*[\s\S]*?\*\/\s*)?["']use client["']/.test(source) || OWN_FILES.has(file)) continue;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        const target = node.parent;
        if (HOOKS.has(name)) {
          const state =
            ts.isVariableDeclaration(target) && ts.isArrayBindingPattern(target.name) && ts.isBindingElement(target.name.elements[0])
              ? target.name.elements[0].name.getText(sf)
              : ts.isVariableDeclaration(target) && ts.isIdentifier(target.name)
                ? `${target.name.text}[0]`
                : "";
          const own = componentOf(node, sf);
          const text = own.getText(sf);
          const names = /^\w+$/.test(state) ? namesOf(text, state) : [state];
          const told = feedbackOf(sf, own, names);
          const any = names.filter((one) => /^\w+$/.test(one)).join("|") || "\\b\\B";
          // Said beside the button, here or in a part of this file that is given the answer.
          const line =
            new RegExp(`answer=\\{[^}]*\\b(?:${any})\\b`).test(text) ||
            (new RegExp(`\\b\\w+=\\{(?:${any})\\}`).test(text) && /answer=\{\w+\}/.test(source));
          senders.push({
            file,
            line: lineOf(node),
            by: name,
            action: node.arguments[0]?.getText(sf) ?? "",
            state,
            success: name !== "useGuardedActionState" || told.includes("success") || told.includes("redirected"),
            error: name === "useDepartingActionState" || told.includes("error") || line,
          });
        } else if (actions.has(name) && !insideHook(node)) {
          const says = /\bnotify\(/.test(source);
          direct.push({ file, line: lineOf(node), by: name, action: name, state: "", success: says, error: says });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { senders, direct, forms };
}
