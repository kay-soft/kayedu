import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { TRIAL_DAYS, billingToday, organizationSubscription, receiptNumber, shiftDay, trialEndDay } from "../../lib/billing.ts";
import { receiptText, reminderText, type BillingWords, type MethodWords, type ReceiptFacts } from "../../lib/billing-messages.ts";
import {
  activePlansMonthly,
  billingAttention,
  billingContacts,
  giveOrganizationSubscription,
  givePremiumSubscription,
  organizationBillingDetail,
  platformPaymentDetail,
  recordOrganizationPayment,
  setOrganizationBillingPlan,
  voidPlatformPayment,
  type BillingAttentionRow,
} from "../../lib/db/billing.ts";
import { PROOF_AUDIT_ACTIONS, addPaymentProof, keepPaymentProof, paymentProofLink, removePaymentProof } from "../../lib/db/payment-proofs.ts";
import { whatsAppMessageUrl } from "../../lib/routes.ts";
import { paymentProofPath, isPathInCenter, isPaymentProofPath } from "../../lib/storage-paths.ts";
import { deleteAuditRows, deletePlatformPayments } from "./audit-maintenance.ts";
import { sameJson } from "./same-json.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const refused = async (act: () => Promise<unknown>) => {
  try {
    await act();
    return false;
  } catch {
    return true;
  }
};

/** The messages of one language, filled in the simple way these keys need ({name} only). */
function wordsOf(locale: "ar" | "en"): { words: BillingWords; method: MethodWords } {
  const all = JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}.json`), "utf8")).AdminBilling;
  const words: BillingWords = (key, values = {}) => {
    const text = all.messages[key];
    if (typeof text !== "string") throw new Error(`AdminBilling.messages.${key} is missing in ${locale}`);
    return text.replace(/\{(\w+)\}/g, (_: string, name: string) => String(values[name] ?? `?${name}?`));
  };
  return { words, method: (method) => all.methods[method] };
}

/**
 * **Receipts, proof, reminders, the ending-soon list and the free trial
 * (D-SUB-7 … -11)**, run by `check:admin` after `subscriptionCases`.
 * `organizationId` is that center: its plan and payments are cleared first, and
 * the caller's cleanup removes what is left. No file is ever stored: a proof's
 * picture is only a key here.
 */
export async function receiptCases(
  prisma: PrismaClient,
  check: Check,
  input: { adminId: string; teacherId: string; organizationId: string; now: Date },
): Promise<void> {
  console.log("\nSUB — receipts, proof, reminders, ending soon and the free trial (D-SUB-7 … -11)");
  const { adminId, teacherId, organizationId, now } = input;
  const today = billingToday(now);
  const paid = { method: "MOBILE_WALLET" as const, reference: "SUB-SECRET", paidAt: today };
  const give = (over: Partial<Parameters<typeof giveOrganizationSubscription>[1]> = {}) =>
    giveOrganizationSubscription(prisma, { actorUserId: adminId, organizationId, package: "center-1", price: 100_000, startDay: today, payment: null, now, ...over });
  const standing = async (at: Date = now) => {
    const found = await organizationBillingDetail(prisma, { actorUserId: adminId, organizationId, now: at });
    return found.ok ? found.detail!.row : null;
  };
  const clearCenter = async () => {
    const rows = await prisma.platformPayment.findMany({ where: { organizationId }, select: { id: true } });
    await deleteAuditRows(prisma, { entityType: "PlatformPayment", entityId: { in: rows.map((row) => row.id) } });
    await deletePlatformPayments(prisma, { organizationId });
    await prisma.organizationBilling.deleteMany({ where: { organizationId } });
  };
  const at = (day: string) => new Date(`${day}T10:00:00Z`);
  let ownerId: string | null = null;

  try {
    // ── The free trial ──────────────────────────────────────────────────────
    await clearCenter();
    const pure = organizationSubscription({ months: 6, price: 500_000, monthPrice: 100_000, startDay: "2027-02-20", trialDays: 14, current: null });
    check("SUB: a 14-day trial from 20 February is free to 5 March, and the first payment is due on 6 March",
      pure.plan.trialFrom === "2027-02-20" && pure.plan.startDate === "2027-03-06" && pure.firstDue === "2027-03-06" && trialEndDay(pure.plan, "2027-02-25") === "2027-03-05", JSON.stringify(pure));
    check("SUB: …it is on trial through its last free day, and not after", trialEndDay(pure.plan, "2027-03-05") === "2027-03-05" && trialEndDay(pure.plan, "2027-03-06") === null);
    const running = organizationSubscription({ months: 1, price: 100_000, monthPrice: 100_000, startDay: "2027-04-01", trialDays: 14, current: { plan: { ...pure.plan, trialFrom: null }, latestPeriodTo: null } });
    check("SUB: a center that has a plan is never put on trial", running.plan.trialFrom === null && running.plan.startDate === pure.plan.startDate);

    const withPayment = await give({ trialDays: 14, payment: paid });
    const oddLength = await give({ trialDays: 15 });
    check("SUB: a trial takes no payment, and is 7, 14 or 30 days",
      !withPayment.ok && withPayment.error === "trialOnlyNew" && !oddLength.ok && oddLength.error === "invalidPlan" && sameJson([...TRIAL_DAYS], [7, 14, 30]) && (await prisma.organizationBilling.count({ where: { organizationId } })) === 0);
    const monthlyBefore = await activePlansMonthly(prisma, now);
    const tried = await give({ trialDays: 14 });
    const onTrial = await standing();
    const firstDue = shiftDay(today, 14);
    check("SUB: a center given a trial owes nothing until it ends, and has no payment",
      tried.ok && onTrial?.plan?.trialFrom === today && onTrial.plan.startDate === firstDue && onTrial.due?.nextDue === firstDue && onTrial.standing?.status === "PAID_UP" && (await prisma.platformPayment.count({ where: { organizationId } })) === 0, JSON.stringify(onTrial?.plan));
    check("SUB: …it is not in the expected month while it is free", sameJson(await activePlansMonthly(prisma, now), monthlyBefore));
    check("SUB: …and is from the day it ends", (await activePlansMonthly(prisma, at(firstDue))).total >= monthlyBefore.total + 100_000);
    const twice = await give({ trialDays: 7 });
    check("SUB: a second trial is refused", !twice.ok && twice.error === "trialOnlyNew");

    const plan = onTrial!.plan!;
    const edit = (startDate: string) => {
      const { trialFrom, ...rest } = plan;
      void trialFrom;
      return setOrganizationBillingPlan(prisma, { actorUserId: adminId, organizationId, plan: { ...rest, startDate, notes: null } });
    };
    await edit(shiftDay(firstDue, 7));
    check("SUB: moving the plan's start a week later makes the trial a week longer", trialEndDay((await standing())!.plan!, today) === shiftDay(firstDue, 6));
    await edit(today);
    check("SUB: a start on the trial's first day ends the trial", (await standing())?.plan?.trialFrom === null);
    check("SUB: the database refuses a trial that starts after the first paid day",
      await refused(() => prisma.organizationBilling.update({ where: { organizationId }, data: { trialFrom: new Date(`${shiftDay(today, 5)}T00:00:00Z`) } })));

    // ── Ending soon ─────────────────────────────────────────────────────────
    await clearCenter();
    await give({ trialDays: 14 });
    const listed = async (day: string) => {
      const found = await billingAttention(prisma, { actorUserId: adminId, now: at(day) });
      return found.ok ? found.rows : [];
    };
    const dueDay = (row: BillingAttentionRow) => (row.kind === "center" ? row.due.nextDue : row.premium.nextDue);
    const centerIn = (rows: Awaited<ReturnType<typeof listed>>) => rows.find((row) => row.kind === "center" && row.organizationId === organizationId);
    check("SUB: a trial joins Ending soon 7 days before its first payment, and not 8",
      centerIn(await listed(shiftDay(firstDue, -7))) !== undefined && centerIn(await listed(shiftDay(firstDue, -8))) === undefined);
    const late = await listed(shiftDay(firstDue, 60));
    check("SUB: …and stays while it is overdue; the list goes by the day each one is due",
      centerIn(late) !== undefined && sameJson(late.map(dueDay), late.map(dueDay).sort()));
    const branch = await prisma.center.findFirstOrThrow({ where: { organizationId }, select: { id: true, lifecycleState: true } });
    await prisma.center.update({ where: { id: branch.id }, data: { lifecycleState: "ARCHIVED" } });
    check("SUB: …a center with every branch archived is left out", centerIn(await listed(firstDue)) === undefined);
    await prisma.center.update({ where: { id: branch.id }, data: { lifecycleState: branch.lifecycleState } });
    const noList = await billingAttention(prisma, { actorUserId: teacherId, now });
    check("SUB: …and it is the platform admin's only", !noList.ok && noList.error === "forbidden");

    // ── A payment, its number and its page ──────────────────────────────────
    await clearCenter();
    const first = await give({ payment: paid });
    const second = await givePremiumSubscription(prisma, { actorUserId: adminId, userId: teacherId, package: "premium-1", price: 18_000, payment: { ...paid, method: "CASH" }, now });
    if (!first.ok || !second.ok) throw new Error(`receipt fixtures: ${JSON.stringify([first, second])}`);
    const detail = async (paymentId: string, actorUserId: string = adminId) => platformPaymentDetail(prisma, { actorUserId, paymentId });
    const one = await detail(first.id);
    const two = await detail(second.id);
    const [a, b] = [one.ok ? one.detail : null, two.ok ? two.detail : null];
    check("SUB: every payment has its own receipt number, a later one higher", !!a && !!b && a.payment.receiptNo > 0 && b.payment.receiptNo > a.payment.receiptNo && receiptNumber(123) === "KE-000123");
    check("SUB: its page says who paid, a center or a teacher", a?.payer.kind === "center" && a.payer.id === organizationId && b?.payer.kind === "teacher" && b.payer.id === teacherId);
    const others = [await detail(first.id, teacherId), await detail("nothing")];
    check("SUB: …for the platform admin only, and a wrong address finds nothing", !others[0].ok && others[1].ok && others[1].detail === null);
    check("SUB: the database refuses a changed receipt number, with a void or without",
      (await refused(() => prisma.platformPayment.update({ where: { id: first.id }, data: { receiptNo: 9_999_999 } }))) &&
        (await refused(() => prisma.platformPayment.update({ where: { id: first.id }, data: { receiptNo: 9_999_999, voidedAt: now, voidedById: adminId, voidReason: "x" } }))));

    // ── Proof and notes ─────────────────────────────────────────────────────
    const key = paymentProofPath(first.id, "jpg", "v1");
    check("SUB: a proof's file lives under its own payment, in no branch's folder",
      isPaymentProofPath(first.id, key) && !isPaymentProofPath(second.id, key) && !isPaymentProofPath(first.id, `platform/${first.id}/../x.jpg`) && !isPathInCenter(branch.id, key));
    const add = (over: Partial<Parameters<typeof addPaymentProof>[1]> = {}) => addPaymentProof(prisma, { actorUserId: adminId, paymentId: first.id, imageKey: null, note: "Paid in cash at the branch", ...over });
    const wrong = [await add({ actorUserId: teacherId }), await add({ note: "  " }), await add({ note: "n".repeat(501) }), await add({ paymentId: "nothing" })];
    check("SUB: a proof is the platform admin's, for a payment that exists, and is a picture or a note",
      sameJson(wrong.map((result) => (result.ok ? "ok" : result.error)), ["forbidden", "proofRequired", "proofNoteTooLong", "paymentNotFound"]), JSON.stringify(wrong));
    const note = await keepPaymentProof(prisma, { actorUserId: adminId, paymentId: first.id, image: null, note: "Paid in cash at the branch" });
    const picture = await add({ imageKey: key, note: null });
    const kept = await detail(first.id);
    check("SUB: a note and a picture are kept with the payment, and counted in its history",
      note.ok && picture.ok && kept.ok && sameJson(kept.detail?.kept.map((row) => [row.hasImage, row.note]), [[false, "Paid in cash at the branch"], [true, null]]) && kept.detail?.payment.proofs === 2);
    check("SUB: …a note has no link, and nobody but the platform admin is given one",
      note.ok && picture.ok && (await paymentProofLink(prisma, { actorUserId: adminId, proofId: note.id })) === null && (await paymentProofLink(prisma, { actorUserId: teacherId, proofId: picture.id })) === null && (await paymentProofLink(prisma, { actorUserId: null, proofId: picture.id })) === null);
    for (let index = 0; index < 4; index += 1) await add({ note: `Note ${index}` });
    const seventh = await add();
    check("SUB: a payment keeps at most 6", !seventh.ok && seventh.error === "proofsFull");
    const strangerRemoves = note.ok ? await removePaymentProof(prisma, { actorUserId: teacherId, proofId: note.id }) : null;
    const removed = note.ok ? await removePaymentProof(prisma, { actorUserId: adminId, proofId: note.id }) : null;
    const again = note.ok ? await removePaymentProof(prisma, { actorUserId: adminId, proofId: note.id }) : null;
    check("SUB: one is removed by the platform admin, once", strangerRemoves?.ok === false && removed?.ok === true && again?.ok === false && again.error === "proofNotFound");
    const trail = await prisma.auditLog.findMany({ where: { entityType: "PlatformPayment", entityId: first.id, action: { in: Object.values(PROOF_AUDIT_ACTIONS) } } });
    check("SUB: each is on the audit trail as a picture and a note, yes or no, and never what it says",
      trail.length === 7 && trail.every((row) => row.centerId === null) && !JSON.stringify(trail).includes("cash at the branch") && !JSON.stringify(trail).includes(key), `${trail.length}`);
    const voided = await voidPlatformPayment(prisma, { actorUserId: adminId, paymentId: first.id, reason: "Recorded twice" });
    const afterVoid = await detail(first.id);
    check("SUB: a void keeps the number and what is kept with it", voided.ok && afterVoid.ok && afterVoid.detail?.payment.receiptNo === a?.payment.receiptNo && afterVoid.detail?.kept.length === 5 && (await add({ note: "After the void" })).ok);
    check("SUB: the database refuses an empty proof", await refused(() => prisma.platformPaymentProof.create({ data: { paymentId: first.id, addedById: adminId } })));

    // ── Whom to write to, and what ──────────────────────────────────────────
    const contactOf = async (actorUserId: string = adminId) => (await billingContacts(prisma, { actorUserId, organizationIds: [organizationId], userIds: [teacherId] })).get(organizationId);
    check("SUB: a center with no Owner has nobody to write to", (await contactOf())?.phone == null);
    const owner = await prisma.user.create({ data: { firstName: "Receipt", lastName: "Owner", locale: "en" }, select: { id: true } });
    ownerId = owner.id;
    await prisma.membership.create({ data: { userId: owner.id, centerId: branch.id, role: "OWNER", active: true, firstName: "Receipt", lastName: "Owner", phone: "01099990001" } });
    check("SUB: it is written to on its Owner's number, in the Owner's language", sameJson(await contactOf(), { phone: "01099990001", locale: "en" }), JSON.stringify(await contactOf()));
    check("SUB: …and only a platform admin is given a number", (await contactOf(teacherId)) === undefined);
    const link = whatsAppMessageUrl("01099990001", "a b");
    check("SUB: the link opens that chat with the text, or asks for a chat when there is no number", link === "https://wa.me/201099990001?text=a%20b" && whatsAppMessageUrl(null, "a b") === "https://wa.me/?text=a%20b", link);

    const facts: ReceiptFacts = { receiptNo: 7, payer: "Nile", kind: "center", amount: 500_000, method: "INSTAPAY", periodFrom: "2027-01-01", periodTo: "2027-06-30", paidAt: "2027-01-02" };
    for (const locale of ["en", "ar"] as const) {
      const { words, method } = wordsOf(locale);
      const text = receiptText(facts, words, method, locale);
      check(`SUB: the ${locale} receipt says its number, the payer, the amount and the method, and leaves nothing unfilled`,
        text.includes("KE-000007") && text.includes("Nile") && text.includes(method("INSTAPAY")) && /[5٥][,٬][0٠]{3}/.test(text) && !text.includes("?"), text);
      const reminders = [
        { kind: "center" as const, trial: false, past: false },
        { kind: "center" as const, trial: false, past: true },
        { kind: "center" as const, trial: true, past: false },
        { kind: "teacher" as const, past: false },
        { kind: "teacher" as const, past: true },
      ].map((shape) => reminderText({ payer: "Nile", amount: 100_000, day: "2027-03-05", ...shape }, words, locale));
      check(`SUB: the five ${locale} reminders are different, each with the payer and the price`,
        new Set(reminders).size === 5 && reminders.every((said) => said.includes("Nile") && /[1١][,٬][0٠]{3}/.test(said) && !said.includes("?")), reminders.join(" | "));
    }

    // A payment is still recorded the usual way after all that.
    const next = (await standing())?.next;
    const usual = next ? await recordOrganizationPayment(prisma, { actorUserId: adminId, organizationId, payment: { ...paid, amount: next.amount, periodFrom: next.from, periodTo: next.to }, now }) : null;
    check("SUB: the period of a voided payment can be paid again, with a new number", usual?.ok === true && (await prisma.platformPayment.findUniqueOrThrow({ where: { id: usual.id } })).receiptNo > b!.payment.receiptNo);
  } finally {
    if (ownerId) {
      await prisma.membership.deleteMany({ where: { userId: ownerId } });
      await prisma.user.deleteMany({ where: { id: ownerId } });
    }
  }
}
