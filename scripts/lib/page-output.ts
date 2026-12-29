import { spawnSync } from "node:child_process";
import { join } from "node:path";

/**
 * **What a page sends to the browser**, for a gate: the page's own file, run
 * with its real data readers and real texts, and rendered by React's own server
 * renderer — so `output` is the payload itself: every word on the page and every
 * prop handed to a client component. A value the page merely hides is still in it.
 *
 * It runs in a second process (`page-output-render.mjs`), because a server
 * component needs React's server build. What is replaced is only what Next gives
 * a request: who is signed in, the language, cookies, `redirect` and `notFound`.
 * The database is the gate's own (`DATABASE_URL`), so `gatePrisma` must have
 * accepted it first.
 */
export type PageRequest = {
  /** The page's file, by its repo path. */
  file: string;
  /** Who is signed in. */
  userId: string;
  locale?: "en" | "ar";
  params?: Record<string, string>;
  search?: Record<string, string>;
};
export type PageOutput = {
  output: string;
  /** What the page answered instead: "notFound", "redirect …", or an error. Empty for a page that opened. */
  stopped: string[];
  /** How many questions the page asked the database. */
  queries: number;
};

export function pageOutputs(pages: PageRequest[]): PageOutput[] {
  const run = spawnSync(process.execPath, ["--no-warnings", "--conditions=react-server", join(import.meta.dirname, "page-output-render.mjs")], {
    input: JSON.stringify(pages),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (run.status !== 0) throw new Error(`page-output: ${(run.stderr || run.stdout || String(run.error)).slice(-2000)}`);
  return JSON.parse(run.stdout.slice(run.stdout.lastIndexOf("\n[") + 1)) as PageOutput[];
}
