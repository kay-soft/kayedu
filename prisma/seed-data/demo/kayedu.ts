/** Bright Path in KayEdu's own console: what it paid, a proof, a center on its trial, and thirty days of code counts. */
import { WRITE_TRANSACTION_OPTIONS } from "../../../lib/db/session-lifecycle.ts";
import { addPaymentProof } from "../../../lib/db/payment-proofs.ts";
import { giveOrganizationSubscription } from "../../../lib/db/billing.ts";
import { CODE_REFUSALS } from "../../../lib/db/phone-code-gate.ts";
import { addAdminNote } from "../../../lib/db/admin-notes.ts";
import { startOwnerChange } from "../../../lib/db/owner-change.ts";
import { provisionCenterBaseline } from "../../../lib/db/provision.ts";
import { PLAN_PACKAGES } from "../../../lib/plans.ts";
import { addDays, addMonthsToDay, dateKey, dayMarker } from "../../../lib/scheduling.ts";
import { mail } from "../domain.ts";
import { hashString, makeRng } from "../helpers.ts";
import { bilingualName } from "../names.ts";
import { DAY, HOUR, daysAgo, demoId, must, type Demo } from "./context.ts";
import { DEMO_TRIAL, demoPhone } from "./plan.ts";

const PACKAGE = "center-1";
const priceOf = (key: string) => PLAN_PACKAGES.find((plan) => plan.key === key)!.price;

/** Month after month since they joined; the last one came with a proof that KayEdu has to look at. */
async function paidMonths(demo: Demo): Promise<number> {
  const { prisma, organizationId } = demo;
  // Four whole months that end today, so the fifth is paid today: KayEdu has an income this month on the 1st too.
  const start = dayMarker(addMonthsToDay(dateKey(addDays(demo.today, 1)), -4));
  const methods = ["BANK_TRANSFER", "INSTAPAY", "INSTAPAY", "MOBILE_WALLET", "INSTAPAY"] as const;
  let count = await prisma.platformPayment.count({ where: { organizationId } });
  for (;;) {
    const latest = await prisma.platformPayment.findFirst({ where: { organizationId, voidedAt: null }, orderBy: { periodTo: "desc" }, select: { periodTo: true } });
    // Paid the day before each month begins.
    const day = latest ? latest.periodTo : start;
    if (latest && day > demo.today) break;
    must(
      "a month of KayEdu",
      await giveOrganizationSubscription(prisma, {
        actorUserId: demo.adminId, organizationId, package: PACKAGE, price: priceOf(PACKAGE), startDay: dateKey(start),
        payment: { method: methods[count % methods.length], reference: `BP-${1040 + count * 7}`, paidAt: dateKey(day) }, now: new Date(Math.min(day.getTime() + 12 * HOUR, demo.anchor.getTime())),
      }),
    );
    count += 1;
  }
  const last = await prisma.platformPayment.findFirstOrThrow({ where: { organizationId }, orderBy: { periodTo: "desc" }, select: { id: true, _count: { select: { proofs: true } } } });
  if (last._count.proofs === 0) must("proof", await addPaymentProof(prisma, { actorUserId: demo.adminId, paymentId: last.id, imageKey: null, note: "Sent on WhatsApp by the owner: InstaPay, 1,000 EGP, waiting for the bank statement." }));
  return count;
}

/** A small center that has just joined, on its free days. */
async function trial(demo: Demo): Promise<void> {
  const { prisma } = demo;
  const since = daysAgo(demo, 5);
  const known = await prisma.organization.findFirst({ where: { name: DEMO_TRIAL.org.name }, select: { id: true } });
  const organizationId = known?.id ?? (await prisma.organization.create({ data: { ...DEMO_TRIAL.org, createdAt: since } })).id;
  const { branch, owner } = DEMO_TRIAL;
  const center =
    (await prisma.center.findUnique({ where: { slug: branch.slug }, select: { id: true } })) ??
    (await prisma.center.create({ data: { ...branch, organizationId, lifecycleState: "ONBOARDING", createdAt: since }, select: { id: true } }));
  await prisma.$transaction((tx) => provisionCenterBaseline(tx, center.id), WRITE_TRANSACTION_OPTIONS);
  // Not on Explore: it is not open yet.
  await prisma.centerSettings.updateMany({ where: { centerId: center.id, publicListing: true }, data: { publicListing: false } });
  const userId = demoId("user", "trial-owner");
  const person = { ...bilingualName(owner.first, owner.last), phone: demoPhone("staff", owner.phoneIndex) };
  await prisma.user.createMany({ data: [{ id: userId, ...person, locale: "en", createdAt: since }], skipDuplicates: true });
  await prisma.membership.createMany({ data: [{ id: demoId("membership", "trial-owner"), userId, centerId: center.id, role: "OWNER", ...person, joinedAt: since, invitedAt: since, createdAt: since }], skipDuplicates: true });
  if (!(await prisma.organizationBilling.findUnique({ where: { organizationId }, select: { id: true } }))) {
    must("trial", await giveOrganizationSubscription(prisma, { actorUserId: demo.adminId, organizationId, package: PACKAGE, price: priceOf(PACKAGE), startDay: dateKey(since), trialDays: 14, payment: null, now: new Date(since.getTime() + 12 * HOUR) }));
  }
}

/** The trial's Owner hands it to somebody else (BUG4): nothing moves until the new one accepts. */
async function newOwner(demo: Demo): Promise<void> {
  const { id: organizationId } = await demo.prisma.organization.findFirstOrThrow({ where: { name: DEMO_TRIAL.org.name }, select: { id: true } });
  if ((await demo.prisma.ownerChange.count({ where: { organizationId } })) > 0) return;
  must("a change of Owner", await startOwnerChange(demo.prisma, { organizationId, actorUserId: demo.adminId, email: mail("owner.next.demo"), reason: "The owner sold the center to a partner.", outcome: "REMOVED", now: new Date(demo.anchor.getTime() - 20 * HOUR) }));
}

/** What KayEdu's own people wrote about the center, for themselves. */
async function note(demo: Demo): Promise<void> {
  if ((await demo.prisma.adminNote.count({ where: { organizationId: demo.organizationId } })) > 0) return;
  must("note", await addAdminNote(demo.prisma, { actorUserId: demo.adminId, subject: { organizationId: demo.organizationId }, body: "They want a third branch in Nasr City after the exams. Call the owner in February." }));
}

/** Counts only: the seed sends no code to anybody (FIX2). */
async function codeCounts(demo: Demo): Promise<void> {
  const rng = makeRng(hashString("bright-path:codes"));
  const utc = new Date(Date.UTC(demo.anchor.getUTCFullYear(), demo.anchor.getUTCMonth(), demo.anchor.getUTCDate()));
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(utc.getTime() - index * DAY);
    const confirm = 9 + rng.int(22) + (index === 0 ? 4 : 0);
    const reset = 2 + rng.int(7);
    const failed = rng.int(4);
    return { row: { day, confirm, reset, failed, sent: confirm + reset - failed }, refused: CODE_REFUSALS.filter((reason) => reason !== "paused" && reason !== "total").map((reason) => ({ day, reason, count: rng.int(reason === "wait" ? 9 : 4) + (index === 0 ? 1 : 0) })) };
  });
  await demo.prisma.phoneCodeDay.createMany({ data: days.map((item) => item.row), skipDuplicates: true });
  await demo.prisma.phoneCodeRefusal.createMany({ data: days.flatMap((item) => item.refused).filter((item) => item.count > 0), skipDuplicates: true });
}

export async function seedKayEdu(demo: Demo): Promise<void> {
  demo.line("\n■ Bright Path — in KayEdu's own console");
  const months = await paidMonths(demo);
  await trial(demo);
  await newOwner(demo);
  await note(demo);
  await codeCounts(demo);
  demo.line(`  ${months} months paid, a proof to look at, "${DEMO_TRIAL.org.nameEn}" on its trial, 30 days of code counts`);
}
