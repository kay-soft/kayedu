import { spawn, spawnSync } from "node:child_process";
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
  /** Which branch they are at, as the switcher keeps it (`kayedu_center`, `kayedu_teacher_branch`). */
  cookies?: Record<string, string>;
};
export type PageOutput = {
  output: string;
  /** What the page answered instead: "notFound", "redirect …", or an error. Empty for a page that opened. */
  stopped: string[];
  /** How many questions the page asked the database. */
  queries: number;
};

const RENDER = ["--no-warnings", "--conditions=react-server", join(import.meta.dirname, "page-output-render.mjs")];
const answersOf = (stdout: string) => JSON.parse(stdout.slice(stdout.lastIndexOf("\n[") + 1)) as PageOutput[];

export function pageOutputs(pages: PageRequest[]): PageOutput[] {
  const run = spawnSync(process.execPath, RENDER, {
    input: JSON.stringify(pages),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (run.status !== 0) throw new Error(`page-output: ${(run.stderr || run.stdout || String(run.error)).slice(-2000)}`);
  return answersOf(run.stdout);
}

/** The same for many pages: shared out over a few processes at once, the answers in the order asked. */
export async function pageOutputsAtOnce(pages: PageRequest[], processes = 3): Promise<PageOutput[]> {
  const shares = Array.from({ length: Math.min(processes, pages.length) }, (_, share) => pages.map((_, index) => index).filter((index) => index % processes === share));
  const answers: PageOutput[] = [];
  await Promise.all(
    shares.map(async (indexes) => {
      const run = spawn(process.execPath, RENDER, { env: { ...process.env, NODE_ENV: "production" } });
      let stdout = "";
      let stderr = "";
      run.stdout.setEncoding("utf8").on("data", (text: string) => void (stdout += text));
      run.stderr.setEncoding("utf8").on("data", (text: string) => void (stderr += text));
      run.stdin.end(JSON.stringify(indexes.map((index) => pages[index])));
      const status = await new Promise((done) => run.on("close", done));
      if (status !== 0) throw new Error(`page-output: ${(stderr || stdout).slice(-2000)}`);
      answersOf(stdout).forEach((answer, order) => void (answers[indexes[order]] = answer));
    }),
  );
  return answers;
}
