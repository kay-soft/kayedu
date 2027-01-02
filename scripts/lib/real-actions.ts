/**
 * The app's own Server Actions, run by a gate (D-BUG3-13): "by direct call"
 * means the function the page posts to, not a copy of what it does.
 *
 * What is replaced is only what Next gives a request: who is signed in, which
 * branch the cookie names, the client's address, the language, and `revalidatePath`. Everything else
 * is real — `getTenantContext`, the stored permissions, zod, the transactions.
 *
 * Load this **before** the first action, and only inside a gate: the client the
 * actions use is the app's own, on the gate's `DATABASE_URL`, so `gatePrisma`
 * must have accepted that database first.
 */
import { existsSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { PrismaClient } from "@prisma/client";

import { giveLineBudget } from "./gate-db.ts";

const ROOT = join(import.meta.dirname, "..", "..");

type Resolved = { url: string; shortCircuit?: boolean };
type Resolve = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => Resolved) => Resolved;
/** Node 24 has it (package.json "engines"); the installed @types/node is older. */
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };

type Signed = { userId: string | null; centerId: string | null };
const signed: Signed = { userId: null, centerId: null };
const shared = globalThis as unknown as { __gateSigned?: Signed };

const STAND_INS: Record<string, string> = {
  "next/cache": "export const revalidatePath = () => {}; export const revalidateTag = () => {};",
  "next-intl/server": "export const getLocale = async () => 'en'; export const getTranslations = async () => Object.assign((key) => key, { has: () => true });",
  "@/lib/auth/request-ip": "export const clientIp = async () => `gate-${globalThis.__gateSigned.userId ?? 'guest'}`;",
  "@/lib/i18n/navigation": "export const redirect = () => { throw new Error('gate: the action redirected'); };",
  "@/lib/auth/active-center":
    "export const getActiveCenterId = async () => globalThis.__gateSigned.centerId; export const getTeacherBranchId = async () => null; export const getLastExperienceCookie = async () => null; export const setActiveCenterId = async () => {}; export const clearActiveCenterId = async () => {};",
  "@/lib/auth/session":
    `import { prisma } from ${JSON.stringify(pathToFileURL(join(ROOT, "lib/db/client.ts")).href)}; export const getCurrentUser = async () => prisma.user.findUnique({ where: { id: globalThis.__gateSigned.userId ?? '' } });`,
};

let ready = false;
function prepare(): void {
  if (ready) return;
  ready = true;
  shared.__gateSigned = signed;
  registerHooks({
    resolve(specifier, context, next) {
      const standIn = STAND_INS[specifier];
      if (standIn) return { url: `data:text/javascript,${encodeURIComponent(standIn)}`, shortCircuit: true };
      // A route handler's own classes (ADD6): the real ones, by the file name Node needs. What runs after the answer (stored files) does not run here (ADD7).
      if (specifier === "next/server") {
        const real = JSON.stringify(pathToFileURL(join(ROOT, "node_modules/next/server.js")).href);
        return { url: `data:text/javascript,${encodeURIComponent(`export * from ${real}; export const after = () => {};`)}`, shortCircuit: true };
      }
      if (specifier.startsWith("@/")) {
        const base = join(ROOT, specifier.slice(2));
        const file = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((path) => /\.\w+$/.test(path) && existsSync(path));
        if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
      }
      // A sibling named without its extension, as Next allows ("./auth").
      const parent = (context as { parentURL?: string }).parentURL;
      if (/^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier) && parent?.startsWith("file:") && !parent.includes("node_modules")) {
        const file = new URL(`${specifier}.ts`, parent);
        if (existsSync(file)) return { url: file.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
}

/** The app's own client, once: with longer budgets when this gate runs far from its database. */
let appClient: Promise<void> | null = null;
async function prepareClient(): Promise<void> {
  const { prisma } = (await import(pathToFileURL(join(ROOT, "lib/db/client.ts")).href)) as { prisma: PrismaClient };
  await giveLineBudget(prisma);
}

/** The actions of one file, by its repo path. */
export async function realActions<T>(path: string): Promise<T> {
  prepare();
  await (appClient ??= prepareClient());
  return (await import(pathToFileURL(join(ROOT, path)).href)) as T;
}

/** The person whose request the next actions are, and the branch their browser is on. */
export function signIn(userId: string, centerId: string): void {
  signed.userId = userId;
  signed.centerId = centerId;
}

/** Closes the app's own client; the gate closes its own. */
export async function closeRealActions(): Promise<void> {
  const { prisma } = (await import(pathToFileURL(join(ROOT, "lib/db/client.ts")).href)) as { prisma: { $disconnect(): Promise<void> } };
  await prisma.$disconnect();
}

/** A posted form. */
export function form(fields: Record<string, string | null | undefined>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value !== null && value !== undefined) data.set(name, value);
  return data;
}
