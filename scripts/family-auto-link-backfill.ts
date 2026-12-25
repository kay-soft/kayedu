/**
 * AA9 (T8, D-AA9) — the one-off backfill of parent-phone links.
 *
 *   node scripts/with-env.ts --staging scripts/family-auto-link-backfill.ts            dry run (the default)
 *   node scripts/with-env.ts scripts/family-auto-link-backfill.ts --apply              writes
 *
 * The AA9 migration links nobody: a link is made on the next staff save of a
 * parent phone, on a sign-up, or on an account's phone change. This script
 * does, for every account that already exists, what a phone change would do —
 * `linkChildrenOfAccount` (lib/db/family-auto-link.ts, the only place the rule
 * lives), one transaction per account, the account as the audit actor
 * (`via: "backfill"`).
 *
 * **Dry run** (no `--apply`): reads only. For each account with a login and a
 * phone, the records whose parent phone it is, and the decision for each
 * (`autoLinkDecision`; since GO3B a phone opens one branch's record at a time)
 * — printed as counts and ids, never a name or a phone. A dry run judges each
 * record on its own, so two parents racing for one record's last place both
 * read "would link"; `--apply` takes the slots in
 * order and the second is skipped `capReached`.
 *
 * `--apply` also needs `PARENT_PHONE_AUTOLINK` on (lib/auth/auth-config.ts):
 * with the flag off nothing is linked, as in the app. Run it only after the
 * user decides to (the AA9 prompt allowed `--dry-run` on staging only).
 */
import { PrismaClient } from "@prisma/client";

import { parentPhoneAutoLinkEnabled } from "../lib/auth/auth-config.ts";
import { autoLinkDecision, childrenMatchingAccount, linkChildrenOfAccount, type AutoLinkSkip } from "../lib/db/family-auto-link.ts";
import { WRITE_TRANSACTION_OPTIONS } from "../lib/db/session-lifecycle.ts";

const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();

async function main() {
  const flag = parentPhoneAutoLinkEnabled();
  console.log(`Family auto-link backfill — ${apply ? "APPLY" : "dry run"} (PARENT_PHONE_AUTOLINK ${flag ? "on" : "off"})`);
  if (apply && !flag) {
    console.log("The flag is off: nothing would be linked. Stopping.");
    return;
  }

  const accounts = await prisma.user.findMany({
    where: { authId: { not: null }, isPlatformAdmin: false, phone: { not: null } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  const wouldLink: { parent: string; record: string }[] = [];
  const skipped = new Map<AutoLinkSkip, number>();
  let matched = 0;
  let linked = 0;

  for (const account of accounts) {
    const { records } = await childrenMatchingAccount(prisma, account.id);
    if (records.length === 0) continue;
    matched += 1;
    if (apply) {
      const outcome = await prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: account.id, via: "backfill" }), WRITE_TRANSACTION_OPTIONS);
      linked += outcome.linked.length;
      for (const skip of outcome.skipped) skipped.set(skip.reason, (skipped.get(skip.reason) ?? 0) + 1);
      continue;
    }
    for (const record of records) {
      const decision = await autoLinkDecision(prisma, { ...record, parentUserId: account.id });
      if (decision.ok) wouldLink.push({ parent: account.id, record: record.studentProfileId });
      else skipped.set(decision.reason, (skipped.get(decision.reason) ?? 0) + 1);
    }
  }

  console.log(`Accounts with a login and a phone: ${accounts.length}`);
  console.log(`…whose phone is a child's parent phone: ${matched}`);
  if (apply) console.log(`Records opened: ${linked}`);
  else {
    console.log(`Records a backfill would open: ${wouldLink.length}`);
    for (const pair of wouldLink) console.log(`  parent ${pair.parent} → student record ${pair.record}`);
  }
  for (const [reason, count] of skipped) console.log(`Skipped (${reason}): ${count}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
