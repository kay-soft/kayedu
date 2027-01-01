/**
 * The gate scripts' database client (SEC-2c). Every `check:*` gate builds its
 * client here — `const prisma = await gatePrisma();` — instead of a bare
 * `new PrismaClient()`. Three things come with it:
 *
 * 1. **Timeouts on every gate transaction.** A connection-level
 *    `lock_timeout`/`statement_timeout` is impossible on this stack: Supavisor
 *    (both the transaction pooler and the session pooler) drops a startup
 *    `options=-c …` parameter — probed at SEC-2c, the server reported
 *    `lock_timeout = 0` either way. So the timeouts are set
 *    **transaction-locally** (`set_config(…, true)`) as the first statement
 *    of every `$transaction`, interactive or batch, together with an
 *    `application_name` naming the gate, which `pg_stat_activity` then shows.
 *    A lock wait inside a gate transaction fails after `GATE_LOCK_TIMEOUT`
 *    with Postgres's own "canceling statement due to lock timeout".
 * 2. **A stall watchdog** for everything else (a statement outside a
 *    transaction, where only the server's 2-minute `statement_timeout`
 *    applies). Each query is tracked while it is in flight; one pending
 *    longer than `GATE_STALL_MS` makes the gate print who blocks whom
 *    (`pg_blocking_pids`, the blocker's state, transaction age and last
 *    query) and exit 1 — a fast, explained failure instead of an 11-minute
 *    hang. The next run's pre-clean removes whatever fixtures it left.
 * 3. **User cleanup.** On `$disconnect` it deletes the `User` rows this run
 *    created and left orphaned: created after the client was built (database
 *    clock) or created through this client (by id — a fixture may backdate
 *    `createdAt`), no auth login, not a platform admin, and no relation of any kind
 *    left (the gate's own cleanup has already deleted its centres, which
 *    cascades their memberships and profiles). A person the app creates
 *    always carries a relation or a login, so a concurrent real user is never
 *    swept. This closes the "no email, no phone, never deleted" leak.
 *
 * 4. **The app's transaction budget (G1).** Every interactive transaction a
 *    gate opens without options gets `WRITE_TRANSACTION_OPTIONS` (maxWait
 *    10 s, timeout 20 s) — the budget the app's own enrolment, booking and
 *    money writes run under (`runInTransaction`) — not Prisma's 2 s / 5 s
 *    default, which no real caller of those functions uses. A gate runs from a
 *    developer machine to Frankfurt at ~150–320 ms per statement (measured,
 *    G1), so a 20-statement enrolment takes 3–6 s there, where production
 *    (co-located) takes well under a second. Lock waits stay bounded by
 *    `GATE_LOCK_TIMEOUT` either way.
 *
 *    **A far line (FINAL).** The budgets in `lib/db` are for a database next door
 *    (1 to 2 ms a trip). Twenty requests that wait for one lock need 0.3 s there
 *    and 28 s from Cairo, and a hundred names paid in one go 4 minutes instead of
 *    7 s. So when the gate itself measures a question of more than `FAR_LINE_MS`,
 *    every transaction gets `FAR_LINE_TIMES` its own budget and a lock wait
 *    `GATE_FAR_LOCK_TIMEOUT`. Near the database — a local run — the app's own
 *    budgets hold exactly, and prove them. No answer is compared with a clock here.
 *
 * 5. **The write fence (S1).** Before it connects, `gatePrisma` refuses unless
 *    the run is `KAYEDU_ENV=staging` or on a local database, and never against
 *    the dev project of `.env` (`scripts/lib/env.ts`, `docs/staging.md`).
 *
 * 6. **Pool size of a race's other desk (G2).** A second client
 *    (`sweepUsers: false`) is capped at `GATE_DESK_CONNECTION_LIMIT`
 *    connections; the main client keeps `DATABASE_URL`'s `connection_limit`.
 *
 * 7. **A gate never reads a developer's phone or bot-check settings (GO2).** An
 *    `.env` with test mode or WhatsApp keys would turn phone verification on
 *    under every gate, and could send a real, paid message. They are blanked
 *    here; a gate that proves verification passes its own environment.
 *
 * Shared dev database rules still hold (CLAUDE.md rule 7): nothing here
 * resets, truncates or touches a row the run did not create.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { basename } from "node:path";

import { Prisma, PrismaClient } from "@prisma/client";

import { WRITE_TRANSACTION_OPTIONS } from "../../lib/db/session-lifecycle.ts";
import { GATE_DESK_CONNECTION_LIMIT, lowerConnectionLimit } from "./connection-limit.ts";
import { assertSafeToWrite } from "./env.ts";
import { otherGateEmailPrefixes } from "./gate-fixtures.ts";

/** A gate transaction never waits longer than this for a lock. */
export const GATE_LOCK_TIMEOUT = "15s";
/** …and this long over a far line: under `GATE_STALL_MS`, which would end the gate. */
export const GATE_FAR_LOCK_TIMEOUT = "40s";
/** One question alone (about five trips through the pooler) that takes longer than this: the database is far away. */
const FAR_LINE_MS = 100;
const FAR_LINE_TIMES = 4;
/** …nor runs a single statement longer than this. */
export const GATE_STATEMENT_TIMEOUT = "60s";
/** An in-flight query older than this fails the gate (outside a transaction). */
export const GATE_STALL_MS = 45_000;
const POLL_MS = 5_000;
/**
 * `GATE_TX_TRACE=1` prints, for every interactive gate transaction that
 * failed or ran ≥ `GATE_TX_TRACE_MS` (default 1000), its statement count and
 * elapsed time — how G1 measured the P2028 "Transaction not found" in
 * check:student-portal. Off by default.
 */
const TX_TRACE = process.env.GATE_TX_TRACE === "1";
const TX_TRACE_MS = Number(process.env.GATE_TX_TRACE_MS ?? 1000);
type TxTrace = { statements: number; labels: string[] };
const txTrace = new AsyncLocalStorage<TxTrace>();

const gateName = basename(process.argv[1] ?? "gate").replace(/\.[cm]?ts$/, "");

function transactionSettings(far: boolean) {
  return Prisma.sql`SELECT
    set_config('lock_timeout', ${far ? GATE_FAR_LOCK_TIMEOUT : GATE_LOCK_TIMEOUT}, true),
    set_config('statement_timeout', ${GATE_STATEMENT_TIMEOUT}, true),
    set_config('application_name', ${`kayedu-gate:${gateName}`.slice(0, 63)}, true)`;
}

type GateOptions = {
  /** Sweep this run's orphaned users on `$disconnect` (default true). A second client in the same gate (a race's "other desk") passes false. */
  sweepUsers?: boolean;
  log?: Prisma.PrismaClientOptions["log"];
  /** A gate that only reads catalogs (check:rls) may run against any database; every other gate is refused off staging/local (S1). */
  readOnly?: boolean;
};

/**
 * Users this run created — after `since`, or by id when a fixture backdated
 * `createdAt` (check:analytics does) — with no login and no relation left.
 */
export function orphanedUsersSince(
  since: Date,
  createdIds: readonly string[] = [],
  otherGatePrefixes: readonly string[] = [],
): Prisma.UserWhereInput {
  // The time window alone cannot tell this run's users from a concurrent gate's:
  // another gate's actor user (no relation yet) would be swept out from under it
  // and its audit row would hit the actor FK. Users of other registered gates are
  // left out of the window; this run's own are still found by id.
  const notAnotherGates: Prisma.UserWhereInput =
    otherGatePrefixes.length === 0
      ? {}
      : { OR: [{ email: null }, { NOT: { OR: otherGatePrefixes.map((prefix) => ({ email: { startsWith: prefix } })) } }] };
  return {
    OR: [
      { createdAt: { gte: since }, ...notAnotherGates },
      ...(createdIds.length > 0 ? [{ id: { in: [...createdIds] } }] : []),
    ],
    authId: null,
    isPlatformAdmin: false,
    memberships: { none: {} },
    studentProfiles: { none: {} },
    taughtClasses: { none: {} },
    taughtSessions: { none: {} },
    settlements: { none: {} },
    reservations: { none: {} },
    parentLinks: { none: {} },
    familyLinksAsParent: { none: {} },
    familyLinksAsStudent: { none: {} },
    familyInvitations: { none: {} },
    sessionRatings: { none: {} },
    sessionRatingSkips: { none: {} },
    accountClaims: { none: {} },
  };
}

/** Who is waiting on a lock right now, and who holds it — printed when a gate stalls. */
export async function describeLockWaits(db: PrismaClient): Promise<string> {
  const rows = await db.$queryRaw<
    {
      pid: number;
      app: string | null;
      waiting: string | null;
      query: string | null;
      blocker: number;
      blockerApp: string | null;
      blockerState: string | null;
      blockerXactAge: string | null;
      blockerQuery: string | null;
    }[]
  >`
    SELECT w.pid, w.application_name AS app, (now() - w.query_start)::text AS waiting,
           left(regexp_replace(w.query, '\\s+', ' ', 'g'), 200) AS query,
           b.pid AS blocker, b.application_name AS "blockerApp", b.state AS "blockerState",
           (now() - b.xact_start)::text AS "blockerXactAge",
           left(regexp_replace(b.query, '\\s+', ' ', 'g'), 200) AS "blockerQuery"
    FROM pg_stat_activity w
    CROSS JOIN LATERAL unnest(pg_blocking_pids(w.pid)) AS bp(pid)
    JOIN pg_stat_activity b ON b.pid = bp.pid
    WHERE w.datname = current_database()`;
  if (rows.length === 0) return "  no backend is waiting on a lock (the stall is not a lock wait)";
  return rows
    .map(
      (row) =>
        `  pid ${row.pid} (${row.app ?? "?"}) waiting ${row.waiting} on: ${row.query}\n` +
        `    blocked by pid ${row.blocker} (${row.blockerApp ?? "?"}), state "${row.blockerState}", ` +
        `transaction open ${row.blockerXactAge ?? "-"}, last query: ${row.blockerQuery}`,
    )
    .join("\n");
}

/** Remembers the ids of `User` rows a gate creates through this client. */
function recordCreatedUsers(operation: string, args: unknown, result: unknown, into: Set<string>): void {
  const idOf = (row: unknown) =>
    row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" ? (row as { id: string }).id : null;
  if (operation === "create") {
    const id = idOf(result);
    if (id) into.add(id);
  } else if (operation === "createManyAndReturn" && Array.isArray(result)) {
    for (const row of result) if (idOf(row)) into.add(idOf(row)!);
  } else if (operation === "createMany") {
    const data = (args as { data?: unknown }).data;
    for (const row of Array.isArray(data) ? data : [data]) if (idOf(row)) into.add(idOf(row)!);
  }
}

/** GO2: what decides whether phones are verified and whether a message is sent (point 7). */
const OUTSIDE_SERVICE_KEYS = [
  "PHONE_CODE_ON_SCREEN",
  "PHONE_CODE_CONSOLE",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET_KEY",
] as const;

type Budget = { maxWait: number; timeout: number };
const farBudget = (own: Budget): Budget => ({ ...own, maxWait: own.maxWait * FAR_LINE_TIMES, timeout: own.timeout * FAR_LINE_TIMES });

/** The quickest of three questions on a connection that is open already. */
async function isFarLine(client: PrismaClient): Promise<boolean> {
  await client.$queryRaw`SELECT 1`;
  let trip = Infinity;
  for (let run = 0; run < 3; run++) {
    const asked = performance.now();
    await client.$queryRaw`SELECT 1`;
    trip = Math.min(trip, performance.now() - asked);
  }
  return trip > FAR_LINE_MS;
}

/**
 * For the Server Actions a gate runs, which use the app's own client
 * (`lib/db/client.ts`): over a far line it gets the longer budgets of point 4,
 * in place, because the gate's imports may hold it already. Near the database
 * nothing is touched. Without options an interactive transaction has Prisma's
 * own 2 s and 5 s.
 */
export async function giveLineBudget(client: PrismaClient): Promise<void> {
  if (!(await isFarLine(client))) return;
  const run = (client.$transaction as (...args: unknown[]) => Promise<unknown>).bind(client);
  const longer = (arg: unknown, own?: Partial<Budget>) => run(arg, typeof arg === "function" ? farBudget({ maxWait: 2_000, timeout: 5_000, ...own }) : own);
  (client as unknown as { $transaction: typeof longer }).$transaction = longer;
}

export async function gatePrisma(options: GateOptions = {}): Promise<PrismaClient> {
  // Blank, not deleted: Prisma would read a missing one back from `.env`.
  for (const key of OUTSIDE_SERVICE_KEYS) process.env[key] = "";
  if (!options.readOnly) assertSafeToWrite(`npm run check:${gateName.replace(/-check$/, "")}`);
  // G2: a race's other desk (`sweepUsers: false`) never runs more than three
  // operations at once, so it gets GATE_DESK_CONNECTION_LIMIT connections, not
  // DATABASE_URL's 10 — one gate with two desks asks the pooler for at most
  // 10 + 3 + 3 = 16 connections instead of 30. The main client and the app keep
  // DATABASE_URL's limit.
  const deskUrl = options.sweepUsers === false ? lowerConnectionLimit(process.env.DATABASE_URL, GATE_DESK_CONNECTION_LIMIT) : null;
  const base = new PrismaClient({
    ...(deskUrl ? { datasources: { db: { url: deskUrl } } } : {}),
    transactionOptions: WRITE_TRANSACTION_OPTIONS,
    ...(options.log ? { log: options.log } : {}),
  });
  const [{ now: startedAt }] = await base.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
  const far = await isFarLine(base);
  const budget = (own?: Partial<Budget>) => (far ? farBudget({ ...WRITE_TRANSACTION_OPTIONS, ...own }) : own);

  const inFlight = new Map<number, { label: string; at: number }>();
  const createdUserIds = new Set<string>();
  let sequence = 0;
  const extended = base.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        const id = ++sequence;
        inFlight.set(id, { label: `${model ?? "raw"}.${operation}`, at: Date.now() });
        const trace = txTrace.getStore();
        if (trace) {
          trace.statements += 1;
          trace.labels.push(`${model ?? "raw"}.${operation}`);
        }
        try {
          const result = await query(args);
          if (model === "User") recordCreatedUsers(operation, args, result, createdUserIds);
          return result;
        } finally {
          inFlight.delete(id);
        }
      },
    },
  });

  let stalled = false;
  const watchdog = setInterval(() => {
    if (stalled) return;
    const oldest = [...inFlight.values()].sort((a, b) => a.at - b.at)[0];
    if (!oldest || Date.now() - oldest.at < GATE_STALL_MS) return;
    stalled = true;
    const probe = new PrismaClient();
    void describeLockWaits(probe)
      .catch((error: unknown) => `  (could not read pg_stat_activity: ${(error as Error).message})`)
      .then((report) => {
        console.error(
          `\n[gate-db] ${gateName} STALLED: ${oldest.label} pending ${Math.round((Date.now() - oldest.at) / 1000)}s ` +
            `(limit ${GATE_STALL_MS / 1000}s) — failing fast instead of hanging.\n${report}\n`,
        );
      })
      .finally(() => process.exit(1));
  }, POLL_MS);
  watchdog.unref();

  const sweep = async () => {
    if (options.sweepUsers === false) return;
    const where = orphanedUsersSince(startedAt, [...createdUserIds], otherGateEmailPrefixes(gateName));
    const orphans = await base.user.findMany({ where, select: { id: true } });
    if (orphans.length === 0) return;
    const { count } = await base.user.deleteMany({
      where: { AND: [{ id: { in: orphans.map((user) => user.id) } }, where] },
    });
    console.log(`[gate-db] removed ${count} user row(s) this run created and left without a relation`);
  };

  const client = new Proxy(extended, {
    get(target, property, receiver) {
      if (property === "$transaction") {
        return (arg: unknown, transactionOptions?: unknown) => {
          const run = target.$transaction as (...args: unknown[]) => Promise<unknown>;
          if (typeof arg === "function") {
            const body = () =>
              run.call(
                target,
                async (tx: Prisma.TransactionClient) => {
                  await tx.$executeRaw(transactionSettings(far));
                  return (arg as (tx: Prisma.TransactionClient) => Promise<unknown>)(tx);
                },
                budget(transactionOptions as Partial<Budget> | undefined),
              );
            if (!TX_TRACE) return body();
            const trace: TxTrace = { statements: 0, labels: [] };
            const startedAt = Date.now();
            const report = (outcome: string) => {
              const ms = Date.now() - startedAt;
              if (outcome === "ok" && ms < TX_TRACE_MS) return;
              console.log(
                `[gate-db] tx ${outcome}: ${trace.statements} statements (settings included) in ${ms}ms` +
                  ` (~${Math.round(ms / Math.max(trace.statements, 1))}ms each): ${trace.labels.join(", ")}`,
              );
            };
            return txTrace.run(trace, body).then(
              (result) => (report("ok"), result),
              (error: unknown) => {
                report("FAILED");
                throw error;
              },
            );
          }
          return run
            .call(target, [target.$executeRaw(transactionSettings(far)), ...(arg as unknown[])], transactionOptions)
            .then((results) => (results as unknown[]).slice(1));
        };
      }
      if (property === "$disconnect") {
        return async () => {
          clearInterval(watchdog);
          try {
            await sweep();
          } finally {
            await base.$disconnect();
          }
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return client as unknown as PrismaClient;
}
