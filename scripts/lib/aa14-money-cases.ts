/**
 * AA14's parent-money cases (A2, D-AA14-22 — D-AA9-10 re-decided), run by
 * `check:parent`: `childPaymentPureCases` (which of a session's payments is
 * shown) and `childMoneyCases` (the child's own paid amounts and purchases at
 * one branch: paid, refunded, voided, paid again, another child's row, another
 * branch, and never a share, a cut, a discount or a reason).
 * `check:workspaces` reads the same two functions over a workspace's own rows.
 * The database ones use AA7's throwaway branch and remove it, pass or fail.
 */
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";

import { childPurchases, childSessionPayments, shownPayment } from "../../lib/db/child-money.ts";
import { listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import { recheckInAttendee } from "../../lib/db/attendance.ts";
import { voidPayment } from "../../lib/db/payments.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { createWorkbook, sellWorkbook, voidWorkbookSale } from "../../lib/db/workbooks.ts";
import { CASES_NOW as NOW, casesAt as at, makeCenter, makeWorld, withCleanup } from "./aa7-cases.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));

/** Every word a parent's money read may never carry: a share, a cut, a price before discount, a discount, a reason, a person. */
const FORBIDDEN = /share|cut|price|discount|reason|recordedBy|voidedBy|refundedBy|method|teacher|buyer|center/i;

export function childPaymentPureCases(check: Check): void {
  console.log("\nAA14 (A2) — which payment of a session a parent is shown");
  const row = (amount: number, voided = false, refunded = false) => ({ amount, voided, refunded });
  check("No payment: nothing is shown", shownPayment([]) === null);
  check(
    "The standing one wins over a voided or a refunded one, whatever the order",
    sameJson(shownPayment([row(9_000, true), row(12_000)]), { amount: 12_000, state: "PAID" }) &&
      sameJson(shownPayment([row(12_000), row(9_000, false, true)]), { amount: 12_000, state: "PAID" }),
  );
  check(
    "None standing: the refunded one, before a voided one",
    sameJson(shownPayment([row(9_000, true), row(12_000, false, true)]), { amount: 12_000, state: "REFUNDED" }),
  );
  check(
    "Only voided ones: the newest, marked Voided",
    sameJson(shownPayment([row(9_000, true), row(12_000, true)]), { amount: 9_000, state: "VOIDED" }),
  );
}

export function childMoneyCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA14 (A2) — a parent reads their child's own payments and purchases", async () => {
    const { centerId, desk, teacher, session, arrive, pay } = await makeWorld(prisma, "money");
    const other = await makeCenter(prisma, "money-other");
    const student = async (name: string) => {
      const { id, studentProfileId } = await arrive(name);
      if (!studentProfileId) throw new Error(`No profile on ${name}'s attendance row`);
      return { id, studentProfileId };
    };
    const [child, sibling, back, again] = [
      await student("child"),
      await student("sibling"),
      await student("back"),
      await student("again"),
    ];
    const of = (studentProfileId: string, inCenter = centerId) =>
      childSessionPayments(prisma, inCenter, studentProfileId, [session.id], null).then((found) => found.get(session.id) ?? null);

    check("Before paying, the session shows no amount", (await of(child.studentProfileId)) === null);
    await pay(child.id, {
      mode: "custom",
      input: { kind: "FIXED", value: 2_000, bearer: "BRANCH" },
      reason: "AA14 private reason",
    });
    const shown = await of(child.studentProfileId);
    check(
      "Paid with a discount: the amount paid (100 of 120), and nothing about the price or the discount",
      sameJson(shown, { amount: 10_000, state: "PAID" }) && !FORBIDDEN.test(JSON.stringify(Object.keys(shown ?? {}))),
      JSON.stringify(shown),
    );
    check("Another child's payment in the same session is never read", (await of(sibling.studentProfileId)) === null);
    check("The same child asked for at another branch reads nothing (centerId-scoped)", (await of(child.studentProfileId, other.id)) === null);

    const refundMe = await pay(back.id);
    const voidMe = await pay(again.id);
    await prisma.$transaction(async (tx) => {
      await refundPayment(tx, centerId, refundMe.id, "Left early", desk.user.id, { now: NOW });
      await voidPayment(tx, centerId, voidMe.id, "Mistake", desk.user.id, { now: NOW });
    });
    check(
      "Refunded and Voided say so, with the amount",
      sameJson(await of(back.studentProfileId), { amount: 12_000, state: "REFUNDED" }) &&
        sameJson(await of(again.studentProfileId), { amount: 12_000, state: "VOIDED" }),
    );
    // A void resets the attendance, so the desk checks them in again first (UI2: the set-up lacked it).
    const back2 = await recheckInAttendee(prisma, { centerId, attendeeId: again.id, recordedBy: desk.user.id }, { now: NOW });
    if (!back2.ok) throw new Error(back2.error);
    await pay(again.id);
    check("Paid again after a void: the standing payment is the one shown", sameJson(await of(again.studentProfileId), { amount: 12_000, state: "PAID" }));

    // Purchases.
    const [method] = await listActivePaymentMethods(prisma, centerId);
    const product = async (title: string, kind: "WORKBOOK" | "CODE") => {
      const made = await prisma.$transaction((tx) =>
        createWorkbook(tx, {
          centerId,
          teacherId: teacher.user.id,
          actorUserId: desk.user.id,
          title,
          price: 4_000,
          centerShareType: "FIXED",
          centerShareValue: 1_000,
          classGroupId: null,
          initialCopies: 10,
          kind,
          now: NOW,
        }),
      );
      if (!made.ok) throw new Error(made.error);
      return made.workbookId;
    };
    const sell = async (workbookId: string, quantity: number, studentProfileId: string | null, minute: number) => {
      const sold = await prisma.$transaction((tx) =>
        sellWorkbook(tx, {
          centerId,
          workbookId,
          quantity,
          paymentMethodId: method.id,
          buyer: studentProfileId ? { kind: "student", studentProfileId } : { kind: "walkIn", name: "AA14 walk-in" },
          actorUserId: desk.user.id,
          now: at("2027-03-10", 12, minute),
        }),
      );
      if (!sold.ok) throw new Error(sold.error);
      return sold.sale;
    };
    const [book, code] = [await product("AA14 notes", "WORKBOOK"), await product("AA14 codes", "CODE")];
    await sell(book, 2, child.studentProfileId, 1);
    const undone = await sell(code, 1, child.studentProfileId, 2);
    await sell(book, 1, sibling.studentProfileId, 3);
    await sell(book, 1, null, 4);
    await prisma.$transaction((tx) => voidWorkbookSale(tx, { centerId, saleId: undone.id, reason: "AA14 private reason", actorUserId: desk.user.id, now: NOW }));
    const purchases = await childPurchases(prisma, centerId, child.studentProfileId, null);
    check(
      "Purchases: the child's own workbook and code card, newest first — title, kind, quantity, amount, the voided one marked",
      sameJson(
        purchases.map((row) => [row.title, row.kind, row.quantity, row.amount, row.voided]),
        [
          ["AA14 codes", "CODE", 1, 4_000, true],
          ["AA14 notes", "WORKBOOK", 2, 8_000, false],
        ],
      ),
      JSON.stringify(purchases),
    );
    check(
      "…and no share, cut, unit price, method, seller, buyer name or void reason in what is read",
      purchases.every((row) => !FORBIDDEN.test(Object.keys(row).join())) &&
        !/AA14 private reason|AA14 walk-in/.test(JSON.stringify(purchases)),
    );
    check("Asked for at another branch: no purchase", (await childPurchases(prisma, other.id, child.studentProfileId, null)).length === 0);

    const [source, page, calendar, card] = [
      read("lib/db/child-money.ts"),
      read("app/[locale]/(parent)/parent/page.tsx"),
      read("app/[locale]/(parent)/parent/calendar/page.tsx"),
      read("components/parent/child-purchases-card.tsx"),
    ];
    check(
      "Both reads are scoped by the branch and the child's own profile, and select amounts only (static)",
      (source.match(/scopedWhere\(centerId, \{ studentProfileId/g) ?? []).length === 2 &&
        !/ShareSnapshot|discountSnapshot|priceSnapshot|voidReason|refundReason|recordedBy: true/.test(source),
    );
    check(
      "The parent's schedule, calendar and Purchases read money only through them, for a child of requireParentUser() (static)",
      /childSessionPayments\(prisma, centerId, studentProfileId,/.test(page) &&
        /childPurchases\(prisma, place\.centerId, place\.studentProfileId, place\.onlyTeachers\)/.test(page) &&
        /sameChild\(session\.children, selected\)/.test(page) &&
        /childSessionPayments\(\s*prisma,\s*selected\.centerId,\s*selected\.studentProfileId,/.test(calendar) &&
        ![page, calendar, card].some((file) => /prisma\.(payment|workbookSale)\b|ShareSnapshot|discount/.test(file)),
    );
  });
}
