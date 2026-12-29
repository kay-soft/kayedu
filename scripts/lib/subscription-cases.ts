import type { PrismaClient } from "@prisma/client";

import { isYearlyPremium, premiumEndDay } from "../../lib/auth/premium.ts";
import { addMonthsToDay, billingToday, organizationSubscription, owedThrough, periodAmount, planMonthlyValue, shiftDay, type BillingPlan } from "../../lib/billing.ts";
import { billingOverview, givePremiumSubscription, giveOrganizationSubscription, organizationBillingDetail, setOrganizationBillingPlan } from "../../lib/db/billing.ts";
import { PLAN_PRICE_AUDIT_ACTION, loadPlans, setPlanPrices } from "../../lib/db/plan-prices.ts";
import { PLAN_PACKAGES, planByKey, type PlanKey } from "../../lib/plans.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

/**
 * **Subscriptions (D-SUB-1 … -4)**, run by `check:admin`: the prices the admin
 * sets, a period price on a center's plan, and Give a subscription. Prices are
 * one shared table, so the ones found are put back at the end.
 *
 * `organizationId` is a center with no plan and one branch; the caller's
 * cleanup removes its plan, its payments and their audit rows.
 */
export async function subscriptionCases(
  prisma: PrismaClient,
  check: Check,
  input: { adminId: string; teacherId: string; organizationId: string; organizationName: string; now: Date },
): Promise<void> {
  console.log("\nSUB — prices the admin sets, and giving a subscription (D-SUB-1 … -4)");
  const { adminId, teacherId, organizationId, now } = input;
  const today = billingToday(now);
  const found = await prisma.planPrice.findMany();
  const defaults = Object.fromEntries(PLAN_PACKAGES.map((plan) => [plan.key, plan.price])) as Record<PlanKey, number>;
  const set = (over: Partial<Record<PlanKey, number>>, actorUserId: string | null = adminId) => setPlanPrices(prisma, { actorUserId, prices: { ...defaults, ...over } });
  const priceRows = () => prisma.auditLog.findMany({ where: { action: PLAN_PRICE_AUDIT_ACTION, actorUserId: adminId }, orderBy: { createdAt: "asc" } });
  const paid = { method: "INSTAPAY" as const, reference: "SUB-SECRET", paidAt: today };
  const centerPlan = async () => {
    const detail = await organizationBillingDetail(prisma, { actorUserId: adminId, organizationId, now });
    return detail.ok ? detail.detail : null;
  };

  try {
    await prisma.planPrice.deleteMany();

    // ── The prices ──────────────────────────────────────────────────────────
    check("SUB: with no price saved, the packages cost what lib/plans.ts says", sameJson(await loadPlans(prisma), PLAN_PACKAGES));
    const strangers = [await set({ "center-1": 120_000 }, null), await set({ "center-1": 120_000 }, teacherId)];
    check("SUB: only a platform admin changes a price", strangers.every((result) => !result.ok && result.error === "forbidden") && (await prisma.planPrice.count()) === 0);
    const wrong = await set({ "center-1": 120_000, "premium-6": 108_001 });
    check("SUB: a longer package can not cost more than its months one by one, and then no price is saved",
      !wrong.ok && wrong.error === "invalidPrices" && sameJson(wrong.prices, { "premium-6": "aboveMonthly" }) && (await prisma.planPrice.count()) === 0, JSON.stringify(wrong));
    const zero = await set({ "premium-1": 0 });
    check("SUB: nor can a price be nothing", !zero.ok && zero.error === "invalidPrices" && zero.prices["premium-1"] === "invalidAmount");
    const saved = await set({ "center-1": 120_000, "center-6": 600_000 });
    const plans = await loadPlans(prisma);
    check("SUB: the new prices are in force, the others as they were",
      saved.ok && sameJson(saved.changed, ["center-1", "center-6"]) && sameJson(plans.map((plan) => plan.price), [120_000, 600_000, 18_000, 80_000, 150_000]), JSON.stringify(plans.map((plan) => plan.price)));
    const rows = await priceRows();
    check("SUB: each changed price is on the audit trail, with the package and the two amounts",
      rows.length === 2 && rows.every((row) => row.centerId === null && row.entityType === "PlanPrice") && sameJson(rows.find((row) => row.entityId === "center-1")?.before, { price: 100_000 }) && sameJson(rows.find((row) => row.entityId === "center-1")?.after, { price: 120_000 }));
    await set({ "center-1": 120_000, "center-6": 600_000 });
    check("SUB: saving the same prices again writes nothing", (await priceRows()).length === 2);
    const back = await set({ "center-6": 600_000 });
    check("SUB: a price put back to its default leaves no row", back.ok && sameJson((await prisma.planPrice.findMany()).map((row) => row.key), ["center-6"]) === true, JSON.stringify(back));

    // ── The period price, pure ──────────────────────────────────────────────
    const six = organizationSubscription({ months: 6, price: 500_000, monthPrice: 100_000, startDay: "2027-01-31", current: null });
    check("SUB: a new center on 6 months for EGP 5,000 starts on its day, is covered to the day before six months later, and is due then",
      six.from === "2027-01-31" && six.to === "2027-07-30" && six.plan.periodPrice === 500_000 && six.plan.monthlyPrice === 100_000 && six.plan.customMonths === 6 && six.plan.billingDay === 28, JSON.stringify(six));
    check("SUB: its period costs EGP 5,000 and not six months one by one; a month of it is worth a sixth", periodAmount(six.plan) === 500_000 && planMonthlyValue(six.plan) === Math.round(500_000 / 6));
    const single = organizationSubscription({ months: 1, price: 90_000, monthPrice: 100_000, startDay: "2027-02-05", current: null });
    check("SUB: one month is a monthly plan at the agreed price, with no period price", single.plan.cycle === "MONTHLY" && single.plan.monthlyPrice === 90_000 && single.plan.periodPrice === null && single.to === "2027-03-04");
    const running: BillingPlan = { ...single.plan, billingDay: 5, graceDays: 14 };
    const renewed = organizationSubscription({ months: 6, price: 500_000, monthPrice: 100_000, startDay: "2030-01-01", current: { plan: running, latestPeriodTo: "2027-04-04" } });
    check("SUB: a center that has a plan goes on from the day after it is paid through, and keeps its start and grace days",
      renewed.from === "2027-04-05" && renewed.to === "2027-10-04" && renewed.plan.startDate === "2027-02-05" && renewed.plan.graceDays === 14);
    check("SUB: what is owed counts the period price", owedThrough(six.plan, { paidThrough: null, nextDue: "2027-01-31" }, "2027-02-01").amount === 500_000);

    // ── Give: a center ──────────────────────────────────────────────────────
    const give = (over: Partial<Parameters<typeof giveOrganizationSubscription>[1]> = {}) =>
      giveOrganizationSubscription(prisma, { actorUserId: adminId, organizationId, package: "center-6", price: 500_000, startDay: today, payment: paid, now, ...over });
    const refusals = [await give({ actorUserId: teacherId }), await give({ package: "premium-6" }), await give({ package: "center-7" }), await give({ price: 0 }), await give({ startDay: "soon" }), await give({ organizationId: "nobody" })];
    check("SUB: giving is the platform admin's, for a center's package, with a price and a day",
      sameJson(refusals.map((result) => (result.ok ? "ok" : result.error)), ["forbidden", "invalidPackage", "invalidPackage", "invalidAmount", "invalidDate", "organizationNotFound"]), JSON.stringify(refusals));
    const failed = await give({ payment: { ...paid, paidAt: shiftDay(today, 1) } });
    check("SUB: a refused payment leaves no plan behind", !failed.ok && failed.error === "paidInFuture" && (await prisma.organizationBilling.count({ where: { organizationId } })) === 0);
    const given = await give();
    const after = await centerPlan();
    const end = shiftDay(addMonthsToDay(today, 6), -1);
    check("SUB: 6 months paid now: the plan and one payment of what was really paid, for the six months",
      given.ok && given.periodTo === end && after?.row.plan?.periodPrice === 500_000 && after.row.due?.paidThrough === end && after.row.standing?.status === "PAID_UP" && after.payments.length === 1 && after.payments[0].amount === 500_000, JSON.stringify(given));
    const more = await give({ package: "center-1", price: 100_000 });
    const afterMore = await centerPlan();
    check("SUB: a month given on top starts where the six end",
      more.ok && more.periodTo === shiftDay(addMonthsToDay(shiftDay(end, 1), 1), -1) && afterMore?.payments.length === 2 && afterMore.row.plan?.cycle === "MONTHLY" && afterMore.row.plan.periodPrice === null, JSON.stringify(more));
    const unpaid = await give({ package: "center-6", price: 450_000, payment: null });
    const waiting = await centerPlan();
    check("SUB: not paid yet: the plan changes at the special price, and no payment is recorded",
      unpaid.ok && unpaid.periodTo === null && waiting?.payments.length === 2 && waiting.row.plan?.periodPrice === 450_000 && waiting.row.next?.amount === 450_000, JSON.stringify(waiting?.row.next));
    let refused = false;
    try { await prisma.organizationBilling.update({ where: { organizationId }, data: { cycle: "MONTHLY", customMonths: null } }); } catch { refused = true; }
    check("SUB: the database refuses a period price on a monthly plan", refused);
    const wrongPlan = await setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: { ...single.plan, periodPrice: 500_000, notes: null } });
    check("SUB: …and so does the writer", !wrongPlan.ok && wrongPlan.error === "invalidPlan");

    // ── Give: a teacher ─────────────────────────────────────────────────────
    const premium = () => prisma.user.findUniqueOrThrow({ where: { id: teacherId }, select: { premiumFrom: true, premiumUntil: true, premiumYearlyUntil: true } });
    await prisma.user.update({ where: { id: teacherId }, data: { premiumFrom: null, premiumUntil: null, premiumYearlyUntil: null } });
    const payments = () => prisma.platformPayment.count({ where: { teacherUserId: teacherId } });
    const count = await payments();
    const teach = (key: string, payment: typeof paid | null, actorUserId = adminId) => givePremiumSubscription(prisma, { actorUserId, userId: teacherId, package: key, price: planByKey(PLAN_PACKAGES, "premium-6").price, payment, now });
    const no = [await teach("premium-6", null, teacherId), await teach("center-6", null)];
    check("SUB: a teacher's is the platform admin's too, and a teacher's package only", sameJson(no.map((result) => (result.ok ? "ok" : result.error)), ["forbidden", "invalidPackage"]) && (await premium()).premiumUntil === null);
    const free = await teach("premium-1", null);
    const freeEnd = shiftDay(addMonthsToDay(today, 1), -1);
    check("SUB: free of charge gives the month and records no payment", free.ok && free.periodTo === freeEnd && premiumEndDay((await premium()).premiumUntil!) === freeEnd && (await payments()) === count);
    const bought = await teach("premium-6", paid);
    check("SUB: a paid one goes on from there, with its payment", bought.ok && bought.periodTo === shiftDay(addMonthsToDay(shiftDay(freeEnd, 1), 6), -1) && (await payments()) === count + 1);
    const year = await teach("premium-12", null);
    check("SUB: a free year is a yearly plan", year.ok && isYearlyPremium(await premium(), now), JSON.stringify(year));

    // ── The list ────────────────────────────────────────────────────────────
    const month = today.slice(0, 7);
    const byName = await billingOverview(prisma, { actorUserId: adminId, status: null, month, query: input.organizationName.toLowerCase(), now });
    check("SUB: the page finds a center by its name, and counts every status of what it found",
      byName.ok && byName.overview.organizations.map((row) => row.organizationId).join() === organizationId && byName.overview.teachers.length === 0 && byName.overview.counts.PAID_UP === 1 && Object.values(byName.overview.counts).reduce((a, b) => a + b, 0) === 1,
      byName.ok ? JSON.stringify(byName.overview.counts) : byName.error);
    const other = await billingOverview(prisma, { actorUserId: adminId, status: "NO_PLAN", month, query: input.organizationName, now });
    check("SUB: a status tab narrows the rows and keeps the counts of the others", other.ok && other.overview.organizations.length === 0 && other.overview.counts.PAID_UP === 1);
  } finally {
    await prisma.planPrice.deleteMany();
    if (found.length > 0) await prisma.planPrice.createMany({ data: found });
    await deleteAuditRows(prisma, { action: PLAN_PRICE_AUDIT_ACTION, actorUserId: adminId });
  }
}
