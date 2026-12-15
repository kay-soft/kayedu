import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";

import { ACCOUNTS, SEED } from "./support/accounts";
import { expect, expectHealthy, test } from "./support/fixtures";

/**
 * Deleting a notice from the inbox (AA1, D-AA1; T10). The test inserts its own
 * notice for a seed receptionist and removes it when it ends, pass or fail;
 * "Delete all read" is proved by check:notifications, since here it would
 * clear notices the seed wrote.
 */
test("@write inbox: a notice is deleted from its menu and does not come back", async ({ as, appLocale, msg }) => {
  const db = new PrismaClient();
  const dedupeKey = `e2e-aa1:${randomUUID()}`;
  try {
    const [user, branch] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { email: ACCOUNTS.receptionist.email }, select: { id: true } }),
      db.center.findFirstOrThrow({ where: { name: SEED.downtown }, select: { id: true } }),
    ]);
    const notice = await db.notification.create({
      data: { userId: user.id, kind: "ACCOUNT_LINKED", centerId: branch.id, payload: {}, dedupeKey },
    });

    const page = await as("receptionist");
    await page.goto(`/${appLocale}/notifications`);
    await expectHealthy(page, appLocale);
    const row = page.getByRole("listitem").filter({ has: page.locator(`input[name="id"][value="${notice.id}"]`) });
    await expect(row).toBeVisible();
    await row.locator("[data-notification-menu]").click();
    await page.getByRole("button", { name: msg("Notifications.delete"), exact: true }).click();
    await expect(page.getByText(msg("Notifications.deleted"), { exact: true })).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.reload();
    await expect(page.locator(`input[name="id"][value="${notice.id}"]`)).toHaveCount(0);
    expect((await db.notification.findUniqueOrThrow({ where: { id: notice.id } })).dismissedAt, "dismissed, not removed").not.toBeNull();
  } finally {
    await db.notification.deleteMany({ where: { dedupeKey } });
    await db.$disconnect();
  }
});
