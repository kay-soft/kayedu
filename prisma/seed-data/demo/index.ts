/** The door of the demo center's seed: `seedDemoCenter`, called by `prisma/seed.ts` before the announcements. */
import type { PrismaClient } from "@prisma/client";

import { todayInTimezone, addDays, dateKey } from "../../../lib/scheduling.ts";
import { seedAhead } from "./ahead.ts";
import { DAY, TZ, demoId, type Demo, type DemoDeps } from "./context.ts";
import { seedKayEdu } from "./kayedu.ts";
import { seedLearning } from "./learning.ts";
import { seedMoney } from "./money.ts";
import { seedPast } from "./past.ts";
import { seedEvents } from "./events.ts";
import { assertTimetable, seedBranch, seedSecondRecord } from "./people.ts";
import { seedPremiumAndPrivate } from "./premium.ts";
import { seedRequests } from "./requests.ts";
import { seedStories } from "./stories.ts";
import { seedWorkspace } from "./workspace.ts";
import { DEMO_BRANCHES, DEMO_HISTORY_DAYS, DEMO_ORG } from "./plan.ts";

/** The organization is written as if it had joined this long before the first seed: its date is where every other one is counted from. */
const FOUNDED_DAYS = 150;

/** On a throwaway database nobody can sign in, but the pages still ask "does this person have an account?": they are given a made-up id. */
const localSignIn = ({ prisma }: DemoDeps): DemoDeps["linkAuth"] => (user, def) =>
  !def.email || user.authId
    ? Promise.resolve(user)
    : prisma.user.update({ where: { id: user.id }, data: { authId: demoId("auth", def.email), emailVerifiedAt: new Date(), phoneConfirmedAt: user.phone ? new Date() : null } });

export async function seedDemoCenter(given: DemoDeps): Promise<void> {
  const deps = given.local ? { ...given, linkAuth: localSignIn(given) } : given;
  const { prisma, line } = deps;
  assertTimetable();
  line("\n══ Bright Path Center — the demo (SEED) ══");
  const organization =
    (await prisma.organization.findFirst({ where: { name: DEMO_ORG.name } })) ??
    (await prisma.organization.create({ data: { ...DEMO_ORG, createdAt: new Date(Date.now() - FOUNDED_DAYS * DAY) } }));
  const anchor = new Date(organization.createdAt.getTime() + FOUNDED_DAYS * DAY);
  const today = todayInTimezone(TZ, anchor);
  const historyStart = addDays(today, -DEMO_HISTORY_DAYS);
  line(`  its day: ${dateKey(today)}; history from ${dateKey(historyStart)}`);
  const base = { ...deps, anchor, today, historyStart, organizationId: organization.id, people: {} };
  const maadi = await seedBranch(base, DEMO_BRANCHES[0]);
  const heliopolis = await seedBranch(base, DEMO_BRANCHES[1]);
  const demo: Demo = { ...base, maadi, heliopolis };
  await seedSecondRecord(demo);
  await seedPremiumAndPrivate(demo);

  line("\n■ Bright Path — three months of history");
  await seedPast(demo, maadi);
  await seedPast(demo, heliopolis);
  await refreshStatistics(deps.prisma);
  await seedEvents(demo);
  await seedMoney(demo);
  await seedAhead(demo);
  await seedLearning(demo);
  await seedRequests(demo);
  await seedStories(demo);
  await seedWorkspace(demo);
  await seedKayEdu(demo);
  await refreshStatistics(deps.prisma);
}

/**
 * Tells Postgres how big its tables are now. Without it the first minutes after so
 * many new rows are planned as if the tables were empty, and one page (Settlements)
 * took over two minutes. It reads; no row changes.
 */
async function refreshStatistics(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<{ name: string }[]>`SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname = 'public'`;
  await prisma.$executeRawUnsafe(`ANALYZE ${tables.map((table) => table.name).join(", ")}`);
}
