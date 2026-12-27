/**
 * Is a restored database the same as the one it was copied from (GO4, D-GO4-8)?
 *
 *   npm run backup:compare                         source ↔ copy
 *   npm run backup:compare -- --save counts.json   keep the source's figures, at backup time
 *   npm run backup:compare -- --with counts.json   copy ↔ those figures
 *
 * The two databases come from the environment and from nowhere else, so an
 * address never lands in the shell's history: `BACKUP_SOURCE_URL` and
 * `BACKUP_COPY_URL` (session pooler or direct, port 5432).
 *
 * **It only reads.** Each database is read in one READ ONLY transaction, on one
 * moment in time; the server itself refuses a write there. It prints counts and
 * totals: never a row, a name, a phone or an address.
 *
 * What it compares: the rows of every table, the sum of every whole-number
 * column (all money is one), KayEdu's own money totals by name, the logins, and
 * the names of the migrations, constraints, indexes, triggers and tables with
 * row-level security, so that a copy without its guards does not pass.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { Prisma, PrismaClient } from "@prisma/client";

import { sameDatabase } from "./lib/env.ts";

type Figures = Record<string, string>;

const MONEY: [string, string][] = [
  ["payments counted", `SELECT count(*) FROM public."Payment" WHERE NOT "voided"`],
  ["money collected, before refunds", `SELECT coalesce(sum("amount"), 0) FROM public."Payment" WHERE NOT "voided"`],
  ["branch shares of it", `SELECT coalesce(sum("centerShareSnapshot"), 0) FROM public."Payment" WHERE NOT "voided"`],
  ["teacher shares of it", `SELECT coalesce(sum("teacherShareSnapshot"), 0) FROM public."Payment" WHERE NOT "voided"`],
  ["money voided", `SELECT coalesce(sum("amount"), 0) FROM public."Payment" WHERE "voided"`],
  ["money refunded", `SELECT coalesce(sum(r."amount"), 0) FROM public."Refund" r JOIN public."Payment" p ON p."id" = r."paymentId" WHERE NOT p."voided"`],
  ["settlements paid", `SELECT coalesce(sum("totalAmount"), 0) FROM public."Settlement" WHERE "status" = 'PAID'`],
  ["expenses", `SELECT coalesce(sum("amount"), 0) FROM public."Expense" WHERE NOT "voided"`],
  ["workbook sales", `SELECT coalesce(sum("amount"), 0) FROM public."WorkbookSale" WHERE NOT "voided"`],
];

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function figuresOf(url: string): Promise<Figures> {
  const db = new PrismaClient({ datasourceUrl: url, log: [], errorFormat: "minimal" });
  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        const list = (sql: string) => tx.$queryRawUnsafe<{ name: string }[]>(sql).then((rows) => rows.map((row) => row.name));
        const value = (sql: string) => tx.$queryRawUnsafe<{ value: string }[]>(`SELECT (${sql})::text AS value`).then((rows) => rows[0].value);
        const figures: Figures = {};

        const columns = await tx.$queryRawUnsafe<{ table: string; column: string | null }[]>(`
          SELECT t.table_name AS "table", c.column_name AS "column"
          FROM information_schema.tables t
          LEFT JOIN information_schema.columns c
            ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.data_type IN ('integer', 'bigint')
          WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' ORDER BY 1, 2`);
        const tables = new Map<string, string[]>();
        for (const { table, column } of columns) tables.set(table, [...(tables.get(table) ?? []), ...(column ? [column] : [])]);
        for (const [table, sums] of tables) {
          const parts = ["count(*)::text", ...sums.map((column) => `coalesce(sum(${quote(column)}), 0)::text`)];
          const [row] = await tx.$queryRawUnsafe<{ values: string[] }[]>(`SELECT ARRAY[${parts.join(", ")}] AS values FROM public.${quote(table)}`);
          figures[`rows of ${table}`] = row.values[0];
          sums.forEach((column, index) => (figures[`sum of ${table}.${column}`] = row.values[index + 1]));
        }
        for (const [name, sql] of MONEY) figures[`money: ${name}`] = await value(sql);

        for (const table of ["users", "identities"]) {
          const readable = await value(`SELECT to_regclass('auth.${table}') IS NOT NULL AND has_table_privilege('auth.${table}', 'SELECT')`).catch(() => "false");
          figures[`logins: auth.${table}`] = readable === "true" ? await value(`SELECT count(*) FROM auth.${table}`) : "not readable";
        }
        const signedOut = figures["logins: auth.users"] === "not readable" ? "not readable" : await value(`SELECT count(*) FROM public."User" u WHERE u."authId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id::text = u."authId"::text)`);
        figures["people whose login is missing"] = signedOut;

        const names: [string, string][] = [
          ["migration", `SELECT migration_name AS name FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`],
          ["constraint", `SELECT conrelid::regclass::text || ' ' || conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'`],
          ["index", `SELECT indexname::text AS name FROM pg_indexes WHERE schemaname = 'public'`],
          ["trigger", `SELECT tgrelid::regclass::text || ' ' || tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT tgisinternal AND tgenabled <> 'D' AND c.relnamespace = 'public'::regnamespace`],
          ["row-level security", `SELECT relname::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity`],
        ];
        for (const [kind, sql] of names) for (const name of await list(sql)) figures[`${kind}: ${name}`] = "there";
        return figures;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 20_000, timeout: 600_000 },
    );
  } finally {
    await db.$disconnect();
  }
}

/** Stops without ever printing the address or the driver's message, which can hold it. */
function stop(message: string): never {
  console.error(`[backup:compare] ${message}`);
  process.exit(2);
}

async function read(what: string, url: string): Promise<Figures> {
  try {
    return await figuresOf(url);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "errorCode" in error ? ` (${String(error.errorCode)})` : "";
    return stop(`${what} could not be read${code}. Check its address, its password and that the copy is finished.`);
  }
}

const option = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : (process.argv[at + 1] ?? stop(`${name} needs a file name.`));
};
const saveTo = option("--save");
const savedIn = option("--with");
const source = process.env.BACKUP_SOURCE_URL;
const copy = process.env.BACKUP_COPY_URL;

if (saveTo) {
  if (!source) stop("BACKUP_SOURCE_URL is not set.");
  const figures = await read("The source", source);
  writeFileSync(saveTo, `${JSON.stringify(figures, null, 2)}\n`);
  console.log(`[backup:compare] ${Object.keys(figures).length} figures saved. Keep the file with the backup.`);
  process.exit(0);
}

if (!copy) stop("BACKUP_COPY_URL is not set.");
if (!savedIn && !source) stop("BACKUP_SOURCE_URL is not set (or pass --with <file>).");
if (!savedIn && sameDatabase(source, copy)) stop("The source and the copy are the same database.");
const [expected, actual] = await Promise.all([
  savedIn ? (JSON.parse(readFileSync(savedIn, "utf8")) as Figures) : read("The source", source as string),
  read("The copy", copy),
]);

const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
const different = keys.filter((key) => expected[key] !== actual[key]);
console.log("Money and people (piastres; source → copy)");
for (const key of keys.filter((name) => /^(money:|logins:|people |rows of (User|Center|StudentProfile|Membership|Payment|AuditLog)$)/.test(name))) {
  console.log(`  ${expected[key] === actual[key] ? "same" : "DIFFERENT"}  ${key}: ${expected[key] ?? "missing"} → ${actual[key] ?? "missing"}`);
}
if (different.length > 0) {
  console.error(`\n${different.length} of ${keys.length} figures differ:`);
  for (const key of different.slice(0, 60)) console.error(`  ${key}: ${expected[key] ?? "missing"} → ${actual[key] ?? "missing"}`);
  if (different.length > 60) console.error(`  … and ${different.length - 60} more`);
  process.exit(1);
}
if (actual["people whose login is missing"] === "not readable") console.log("\nThe logins could not be read: check them by signing in (docs/15-backup-and-restore.md).");
console.log(`\nThe copy holds the same ${keys.length} figures as the source.`);
