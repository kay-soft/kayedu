/**
 * AA7's cases (D-AA7-1 … D-AA7-8), shared by the gates that own them:
 * `check:analytics` runs `refundedDiscountCases` (a refunded payment's discount
 * is in no total, and every reader agrees), `check:payments` runs
 * `receiptShortPureCases` (what the one-page receipt says happened),
 * `check:permissions` runs `signatureCases` (who may set whose, what is
 * audited), `check:cloudinary` runs `signatureFilePureCases` (path, type,
 * size) and `check:settlements` runs `slipCases` (the payer's signature, the
 * teacher's own slip). The database ones make their own throwaway branches on
 * an injected clock and remove them, pass or fail.
 *
 * AA14 (A3, D-AA14-23 — D-AA7-7 re-decided): `slipCases` also covers one
 * signature across a center's branches (`oneSignatureCases`). OLD → NEW: "a
 * signature is never taken from another branch" → "…except the signer's own
 * OWNER or home-membership signature within the same organization".
 */
import { join } from "node:path";

import type { PrismaClient, Role } from "@prisma/client";

import { can } from "../../lib/auth/permissions.ts";
import { grantMembershipBranch, revokeMembershipBranch } from "../../lib/db/permissions.ts";
import {
  discountsBySession,
  discountsByStaff,
  discountsByTeacher,
  discountTotals,
  revenueTotals,
  sessionWideDiscounts,
} from "../../lib/db/analytics.ts";
import { createAttendance } from "../../lib/db/attendance.ts";
import { createClassWithSessions } from "../../lib/db/class-sessions.ts";
import { setSessionDiscount } from "../../lib/db/discounts.ts";
import { ensureDefaultPaymentMethods, listActivePaymentMethods } from "../../lib/db/payment-methods.ts";
import {
  recordPayment,
  sessionReceiptLines,
  sessionReceiptStudents,
  sessionReceiptTotals,
  voidPayment,
  type PaymentDiscountChoice,
} from "../../lib/db/payments.ts";
import { refundPayment } from "../../lib/db/refunds.ts";
import { closeSession } from "../../lib/db/session-lifecycle.ts";
import { boardSessionSelect, settlementBoardRows, settlementSlip } from "../../lib/db/settlement-board.ts";
import { payTeacherForSession } from "../../lib/db/settlements.ts";
import {
  clearMembershipSignature,
  ownSignatureRows,
  ownersFromOtherBranches,
  payerAt,
  payerSignatureUrl,
  sessionPayer,
  setMembershipSignature,
  signaturesAt,
  type SignatureActor,
  type SignatureStore,
} from "../../lib/db/signatures.ts";
import { readSignatureImage } from "../../lib/db/storage.ts";
import { sourceEarnings } from "../../lib/db/teacher-earnings.ts";
import { scopedData, scopedWhere } from "../../lib/db/tenant-scope.ts";
import { dayMarker, zonedDateTimeToUtc } from "../../lib/scheduling.ts";
import { receiptShortChanges } from "../../lib/session-receipt.ts";
import {
  MAX_SIGNATURE_BYTES,
  SIGNATURES_BUCKET,
  isPathInCenter,
  membershipSignaturePath,
} from "../../lib/storage-paths.ts";
import { cloudinaryLocation } from "../../lib/storage/cloudinary.ts";
import { deleteAuditRows } from "./audit-maintenance.ts";
import { readSource } from "./source.ts";

type Check = (name: string, passed: boolean, detail?: string) => void;

const TZ = "Africa/Cairo";
/** "Now" for most cases: Wednesday 10 March 2027, 12:00 in Cairo. */
const TODAY = "2027-03-10";
const at = (key: string, hours: number, minutes = 0) => zonedDateTimeToUtc(key, hours * 60 + minutes, TZ);
const NOW = at(TODAY, 12);
/** AA14's money cases use this same branch and clock. */
export { NOW as CASES_NOW, at as casesAt };
const PREFIX = "aa7-cases-";
const ROOT = join(import.meta.dirname, "..", "..");

async function cleanup(prisma: PrismaClient): Promise<void> {
  const centers = await prisma.center.findMany({
    where: { slug: { startsWith: PREFIX } },
    select: { id: true, organizationId: true },
  });
  const ids = centers.map((center) => center.id);
  if (ids.length > 0) {
    await deleteAuditRows(prisma, { centerId: { in: ids } });
    await prisma.notification.deleteMany({ where: { centerId: { in: ids } } });
    await prisma.center.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: centers.map((center) => center.organizationId) } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
}

export async function withCleanup(prisma: PrismaClient, title: string, run: () => Promise<void>): Promise<void> {
  console.log(`\n${title}`);
  await cleanup(prisma);
  try {
    await run();
  } finally {
    await cleanup(prisma);
  }
}

/** A branch, in a center of its own — or in `siblingOf`'s center (AA14, A3). */
export async function makeCenter(prisma: PrismaClient, tag: string, siblingOf?: { organizationId: string }) {
  const center = await prisma.center.create({
    data: {
      slug: `${PREFIX}${tag}`,
      name: `${PREFIX}${tag}`,
      organization: siblingOf
        ? { connect: { id: siblingOf.organizationId } }
        : { create: { name: `${PREFIX}${tag}` } },
      settings: { create: { timezone: TZ } },
    },
  });
  await ensureDefaultPaymentMethods(prisma, center.id);
  return center;
}

const makeUser = (prisma: PrismaClient, tag: string) =>
  prisma.user.create({ data: { firstName: "U", lastName: tag, email: `${PREFIX}${tag}@kayedu.test`, locale: "en" } });

async function makeMember(prisma: PrismaClient, centerId: string, tag: string, role: Role) {
  const user = await makeUser(prisma, tag);
  const membership = await prisma.membership.create({
    data: scopedData(centerId, { userId: user.id, role, joinedAt: new Date(), firstName: "Here", lastName: tag }),
  });
  return { user, membership };
}

/** A branch of its own with one session of 120 EGP (the branch takes 30), today 11:00–13:00. */
export async function makeWorld(prisma: PrismaClient, tag: string) {
  const center = await makeCenter(prisma, tag);
  const centerId = center.id;
  const desk = await makeMember(prisma, centerId, `${tag}-desk`, "RECEPTIONIST");
  const teacher = await makeMember(prisma, centerId, `${tag}-teacher`, "TEACHER");
  const room = await prisma.room.create({ data: scopedData(centerId, { name: "Room", capacity: 50 }) });
  const made = await createClassWithSessions(
    prisma,
    centerId,
    {
      teacherId: teacher.user.id,
      subjectId: null,
      gradeId: null,
      educationSystemId: null,
      roomId: room.id,
      extraRoomIds: [],
      price: 12_000,
      centerShareType: "FIXED",
      centerShareValue: 3_000,
      lateThresholdMinutes: 15,
      acceptsNewStudents: true,
      requiresConfirmation: true,
      startDate: dayMarker(TODAY),
      endDate: dayMarker("2027-04-30"),
      slots: [{ dayOfWeek: 3, startTime: "11:00", endTime: "13:00" }],
    },
    { confirmConflicts: false, actorUserId: desk.user.id, now: at(TODAY, 9) },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const session = await prisma.session.findFirstOrThrow({
    where: { classGroupId: made.classGroupId, date: dayMarker(TODAY) },
  });
  const [method] = await listActivePaymentMethods(prisma, centerId);
  const arrive = async (name: string) => {
    const user = await makeUser(prisma, `${tag}-${name}`);
    const profile = await prisma.studentProfile.create({
      data: scopedData(centerId, { userId: user.id, studentCode: `AA7-${name}`, firstName: "S", lastName: name }),
    });
    return createAttendance(
      prisma,
      {
        centerId,
        sessionId: session.id,
        studentProfileId: profile.id,
        enrollmentId: null,
        isDropIn: true,
        recordedBy: desk.user.id,
      },
      { now: NOW },
    );
  };
  const pay = async (attendeeId: string, discount?: PaymentDiscountChoice) => {
    const paid = await prisma.$transaction((tx) =>
      recordPayment(tx, centerId, attendeeId, method.id, desk.user.id, { now: NOW, discount }),
    );
    if (!paid.ok) throw new Error(paid.error);
    return paid.payment;
  };
  return { centerId, desk, teacher, session, arrive, pay };
}

const REASON = "AA7 cases";

// ── check:analytics ─────────────────────────────────────────────────────────

/** T22 — refunding takes the discount out of every figure, as voiding always did. */
export function refundedDiscountCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, 'AA7 — a refunded payment\'s discount is not "given"', async () => {
    const { centerId, desk, teacher, session, arrive, pay } = await makeWorld(prisma, "refund");
    const [kept, back, plain, wide] = [
      await arrive("kept"),
      await arrive("back"),
      await arrive("plain"),
      await arrive("wide"),
    ];
    // −30: branch 10, teacher 20.
    await pay(kept.id, {
      mode: "custom",
      input: { kind: "FIXED", value: 3_000, bearer: "SPLIT", branchPart: 1_000 },
      reason: REASON,
    });
    // −20, the branch's.
    const refundMe = await pay(back.id, {
      mode: "custom",
      input: { kind: "FIXED", value: 2_000, bearer: "BRANCH" },
      reason: REASON,
    });
    await pay(plain.id);
    const set = await setSessionDiscount(
      prisma,
      centerId,
      session.id,
      { input: { kind: "PERCENT", value: 20, bearer: "TEACHER" }, reason: REASON },
      desk.user.id,
      { now: NOW },
    );
    if (!set.ok) throw new Error(set.error);
    // −24, the teacher's: the session's own discount.
    const widePayment = await pay(wide.id);

    const range = { from: dayMarker(TODAY), to: dayMarker(TODAY) };
    const read = async () => {
      const boardSession = await prisma.session.findFirstOrThrow({
        where: { centerId, id: session.id },
        select: boardSessionSelect(centerId),
      });
      const [receipt, totals, revenue, byStaff, byTeacher, bySession, sessionWide, [board], earnings] =
        await Promise.all([
          sessionReceiptTotals(prisma, centerId, session.id),
          discountTotals(prisma, centerId, range),
          revenueTotals(prisma, centerId, range),
          discountsByStaff(prisma, centerId, range),
          discountsByTeacher(prisma, centerId, range),
          discountsBySession(prisma, centerId, range),
          sessionWideDiscounts(prisma, centerId, range),
          settlementBoardRows(prisma, centerId, [boardSession]),
          sourceEarnings(
            prisma,
            { kind: "BRANCH", centerId, name: "x", timeZone: TZ, floor: null, withSettlements: true },
            teacher.user.id,
            { period: "month", invalid: false },
            NOW,
          ),
        ]);
      return { receipt, totals, revenue, byStaff, byTeacher, bySession, sessionWide, board, earnings };
    };
    type Read = Awaited<ReturnType<typeof read>>;
    /** Every reader says the same branch part, teacher part and number of payments. */
    const agree = (r: Read, branch: number, teacherPart: number, count: number) =>
      r.receipt.discountCenter === branch &&
      r.receipt.discountTeacher === teacherPart &&
      r.receipt.discountCount === count &&
      r.totals.centerPart === branch &&
      r.totals.teacherPart === teacherPart &&
      r.totals.total === branch + teacherPart &&
      r.totals.count === count &&
      [r.byStaff, r.byTeacher, r.bySession.rows].every(
        (rows) =>
          rows.reduce((sum, row) => sum + row.centerPart, 0) === branch &&
          rows.reduce((sum, row) => sum + row.teacherPart, 0) === teacherPart &&
          rows.reduce((sum, row) => sum + row.count, 0) === count,
      ) &&
      r.board.figures.discountBranch === branch &&
      r.board.figures.discountTeacher === teacherPart &&
      r.earnings.discountsBorne === teacherPart;
    const addsUp = (r: Read) =>
      r.receipt.gross - r.receipt.discountCenter - r.receipt.discountTeacher === r.receipt.collected &&
      r.totals.gross - r.totals.total === r.revenue.collected &&
      r.receipt.collected === r.revenue.collected &&
      r.receipt.centerShare + r.receipt.teacherShare === r.receipt.collected;

    const before = await read();
    check(
      "Before: three discounts, branch 30 + teacher 44 — the same on the receipt, Analytics, Settlements and Earnings",
      agree(before, 3_000, 4_400, 3) && addsUp(before),
      JSON.stringify(before),
    );

    await prisma.$transaction((tx) =>
      refundPayment(tx, centerId, refundMe.id, "Left early", desk.user.id, { now: NOW }),
    );
    const after = await read();
    check(
      "Refunded: that payment's discount (20, the branch's) leaves every one of them — branch 10 + teacher 44, two payments",
      agree(after, 1_000, 4_400, 2),
      JSON.stringify(after),
    );
    check(
      "…gross − discounts = collected, on the receipt and over the range; the refund is its own figure: one student, EGP 100",
      addsUp(after) &&
        after.receipt.refundedCount === 1 &&
        after.receipt.refundedStudents === 1 &&
        after.receipt.refundedAmount === 10_000 &&
        after.receipt.collected === before.receipt.collected - 10_000,
      JSON.stringify(after.receipt),
    );
    const refundedRow = await prisma.payment.findUniqueOrThrow({ where: { id: refundMe.id } });
    check(
      "…and the payment itself is untouched: its frozen discount is still on the row, only `refunded` changed",
      refundedRow.refunded &&
        refundedRow.discountSnapshot === 2_000 &&
        refundedRow.amount === 10_000 &&
        refundedRow.discountCenterPartSnapshot === 2_000,
    );

    await prisma.$transaction((tx) =>
      refundPayment(tx, centerId, widePayment.id, "Left early", desk.user.id, { now: NOW }),
    );
    const wideGone = await read();
    check(
      "Refunding the one payment that took the session's discount: no payment used it, for EGP 0",
      wideGone.sessionWide.length === 1 &&
        wideGone.sessionWide[0].paymentCount === 0 &&
        wideGone.sessionWide[0].total === 0 &&
        agree(wideGone, 1_000, 2_000, 1),
      JSON.stringify(wideGone.sessionWide),
    );

    // The same student pays again and gets it back again: three refunds, two students.
    await prisma.sessionAttendee.updateMany({
      where: scopedWhere(centerId, { id: back.id }),
      data: { attendanceStatus: "PRESENT" },
    });
    const second = await pay(back.id);
    await prisma.$transaction((tx) =>
      refundPayment(tx, centerId, second.id, "Again", desk.user.id, { now: NOW }),
    );
    const twice = await sessionReceiptTotals(prisma, centerId, session.id);
    check(
      "Refunded counts students, not refunds: three refunds, two students",
      twice.refundedCount === 3 && twice.refundedStudents === 2,
      JSON.stringify(twice),
    );

    const [students, lines] = [
      await sessionReceiptStudents(prisma, centerId, session.id, false),
      await sessionReceiptLines(prisma, centerId, session.id),
    ];
    const paidOf = (attendeeId: string) => students.find((row) => row.attendeeId === attendeeId)?.paid;
    check(
      "The receipt's students: what stands of their payment, net of the discount; nothing for a refunded one",
      students.length === 4 &&
        paidOf(kept.id) === 9_000 &&
        paidOf(plain.id) === 12_000 &&
        paidOf(back.id) === null &&
        paidOf(wide.id) === null,
      JSON.stringify(students),
    );
    check(
      "The Details list still shows a refunded discount, marked",
      lines.discounts.length === 4 && lines.discounts.filter((line) => line.refunded).length === 3,
      JSON.stringify(lines.discounts),
    );
    check(
      "Another branch's id reads none of these students",
      (await sessionReceiptStudents(prisma, "00000000-0000-4000-8000-000000000000", session.id, false)).length === 0,
    );
  });
}

// ── check:payments ──────────────────────────────────────────────────────────

/** What the one-page receipt lists — no database. */
export function receiptShortPureCases(check: Check): void {
  console.log("\nAA7 — the one-page receipt");
  const time = (minute: number) => new Date(Date.UTC(2027, 2, 10, 10, minute));
  const lines = receiptShortChanges({
    changes: [
      {
        studentProfileId: "s1",
        studentName: "Voided",
        events: [
          { kind: "checkIn", at: time(0) },
          { kind: "payment", at: time(1) },
          { kind: "reversal", at: time(5), paymentId: "p1" },
          { kind: "change", at: time(5), fromStatus: "LATE", toStatus: "ABSENT", reason: null },
          { kind: "change", at: time(6), fromStatus: "ABSENT", toStatus: "PRESENT", reason: null },
        ],
      },
      {
        studentProfileId: "s2",
        studentName: "Switched",
        events: [
          { kind: "checkIn", at: time(0) },
          { kind: "change", at: time(2), fromStatus: "LATE", toStatus: "PRESENT", reason: "On time" },
          { kind: "change", at: time(3), fromStatus: "PRESENT", toStatus: "ABSENT", reason: "Wrong student" },
        ],
      },
    ],
    voids: [{ paymentId: "p1", studentName: "Voided", amount: 12_000, voidedAt: time(5), reason: "Mistake" }],
    refunds: [{ paymentId: "p2", studentName: "Refunded", amount: 9_000, refundedAt: time(4), reason: "Left early" }],
  });
  check(
    "Only Present/Late → Absent, voids and refunds: not Late → Present, not a second check-in",
    lines.length === 3 && lines.map((line) => line.kind).join() === "absent,refund,void",
    JSON.stringify(lines),
  );
  check(
    "A void and the reset it caused are one line: the status it took away, the amount, the reason",
    lines[2]?.from === "LATE" &&
      lines[2].amount === 12_000 &&
      lines[2].reason === "Mistake" &&
      lines.filter((line) => line.studentName === "Voided").length === 1,
    JSON.stringify(lines[2]),
  );
  check(
    "An attendance change alone carries no money",
    lines[0]?.from === "PRESENT" && lines[0].amount === null && lines[0].reason === "Wrong student",
  );

  const read = (path: string) => readSource(join(ROOT, path));
  const short = read("app/[locale]/(center)/sessions/[id]/session-receipt-short.tsx");
  const sheet = read("components/shared/session-print-sheet.tsx");
  check(
    "The shares stand straight under Collected, and only for who may see them (static)",
    /data-receipt-collected[\s\S]*?\{showProfit \? \([\s\S]*?t\("centerShare"\)[\s\S]*?t\("teacherShare"\)/.test(short),
  );
  check(
    "The branch cut's line needs the shares too (static)",
    /const cutChanges = showProfit \? receipt\.cutChanges : \[\]/.test(short),
  );
  check(
    "The printed sheet is the short receipt, never the Details view (static)",
    /<SessionReceiptShort\b/.test(sheet) && !/session-receipt"/.test(sheet),
  );
  for (const [file, cell] of [
    ["app/[locale]/(print)/sessions/[id]/print/page.tsx", "center.profit.view"],
    ["app/[locale]/(print)/teacher/sessions/[id]/print/page.tsx", "analytics.own.view"],
  ] as const) {
    check(`${file}: the shares print under ${cell} (static)`, read(file).includes(`showProfit={ctxCan(ctx, "${cell}")}`));
  }
}

// ── check:cloudinary ────────────────────────────────────────────────────────

/** A PNG header saying `width`×`height`, padded to `size` bytes: the server reads no further. */
export function pngHeader(width: number, height: number, size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** A signature's path, type and size — no database, no network. */
export async function signatureFilePureCases(check: Check): Promise<void> {
  const key = membershipSignaturePath("c1", "m1", "v1");
  check(
    "A signature's key is {centerId}/{membershipId}.{version}.png, its own branch's only",
    key === "c1/m1.v1.png" && isPathInCenter("c1", key) && !isPathInCenter("c2", key),
  );
  check(
    "…stored in kayedu/<env>/signatures/<centerId>/",
    cloudinaryLocation(SIGNATURES_BUCKET, key, { KAYEDU_ENV: "staging" }).publicId ===
      "kayedu/staging/signatures/c1/m1.v1" &&
      cloudinaryLocation(SIGNATURES_BUCKET, key, {}).folder === "kayedu/dev/signatures/c1",
  );
  let refused = false;
  try {
    membershipSignaturePath("", "m1", "v1");
  } catch {
    refused = true;
  }
  check("…and never built without a branch", refused);

  const read = async (bytes: Uint8Array<ArrayBuffer>, type = "image/png") => {
    const result = await readSignatureImage(new File([bytes], "signature.png", { type }));
    return result.ok ? "ok" : result.error;
  };
  check(
    "A small PNG is taken, whatever type the browser claims",
    (await read(pngHeader(400, 120))) === "ok" && (await read(pngHeader(400, 120), "text/html")) === "ok",
  );
  const jpeg = new Uint8Array(40);
  jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const webp = new Uint8Array(40);
  webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  check(
    "A JPEG, a WebP or an SVG is refused by its bytes, whatever it is called",
    (await read(jpeg)) === "signatureType" &&
      (await read(webp)) === "signatureType" &&
      (await read(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))) === "signatureType",
  );
  check(
    "200 KB is taken, a byte more is not",
    MAX_SIGNATURE_BYTES === 200 * 1024 &&
      (await read(pngHeader(400, 120, MAX_SIGNATURE_BYTES))) === "ok" &&
      (await read(pngHeader(400, 120, MAX_SIGNATURE_BYTES + 1))) === "signatureTooLarge",
  );
  check(
    "A small file that unpacks into a huge picture is refused, and so is an empty one",
    (await read(pngHeader(20_000, 20_000))) === "signatureTooLarge" && (await read(pngHeader(0, 10))) === "signatureType",
  );
}

// ── check:permissions ───────────────────────────────────────────────────────

/** A store in memory: what was written and not deleted. */
function memoryStore(fails = false) {
  const files = new Set<string>();
  let version = 0;
  const store: SignatureStore = {
    store: async (centerId, membershipId) => {
      if (fails) return null;
      version += 1;
      const key = membershipSignaturePath(centerId, membershipId, `v${version}`);
      files.add(key);
      return key;
    },
    remove: async (_centerId, key) => {
      files.delete(key);
    },
  };
  return { files, store };
}

export function signatureCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA7 — signatures: one's own, or anyone's for an Owner", async () => {
    const [center, other] = [await makeCenter(prisma, "sign"), await makeCenter(prisma, "sign-other")];
    const owner = await makeMember(prisma, center.id, "owner", "OWNER");
    const manager = await makeMember(prisma, center.id, "manager", "MANAGER");
    const desk = await makeMember(prisma, center.id, "desk", "RECEPTIONIST");
    const teacher = await makeMember(prisma, center.id, "teacher", "TEACHER");
    const stranger = await makeMember(prisma, other.id, "stranger", "OWNER");
    const deskElsewhere = await prisma.membership.create({
      data: scopedData(other.id, { userId: desk.user.id, role: "RECEPTIONIST" as const, joinedAt: new Date() }),
    });

    const actorOf = (member: { user: { id: string } }, role: Role, support = false): SignatureActor => ({
      centerId: center.id,
      actorUserId: member.user.id,
      can: (permission) => can(role, permission, {}),
      support,
    });
    const asOwner = actorOf(owner, "OWNER");
    const asManager = actorOf(manager, "MANAGER");
    const asDesk = actorOf(desk, "RECEPTIONIST");
    const asSupport = actorOf(owner, "OWNER", true);
    const { files, store } = memoryStore();
    const png = () => new File([pngHeader(400, 120)], "signature.png", { type: "image/png" });
    const save = async (actor: SignatureActor, membershipId: string, file = png(), to = store) => {
      const result = await setMembershipSignature(prisma, actor, membershipId, file, to);
      return result.ok ? "ok" : result.error;
    };
    const remove = async (actor: SignatureActor, membershipId: string) => {
      const result = await clearMembershipSignature(prisma, actor, membershipId, store);
      return result.ok ? "ok" : result.error;
    };
    const keyOf = async (id: string) =>
      (await prisma.membership.findUniqueOrThrow({ where: { id } })).signatureKey;

    check(
      "A receptionist sets their own, at this branch only",
      (await save(asDesk, desk.membership.id)) === "ok" &&
        (await keyOf(desk.membership.id)) === `${center.id}/${desk.membership.id}.v1.png` &&
        (await keyOf(deskElsewhere.id)) === null,
    );
    check(
      "A receptionist or a manager may not set or remove anyone else's",
      (await save(asDesk, manager.membership.id)) === "forbidden" &&
        (await save(asManager, desk.membership.id)) === "forbidden" &&
        (await remove(asManager, desk.membership.id)) === "forbidden" &&
        (await keyOf(manager.membership.id)) === null &&
        (await keyOf(desk.membership.id)) !== null,
    );
    check(
      "An Owner sets anyone's here; the picture it replaced is deleted",
      (await save(asOwner, desk.membership.id)) === "ok" &&
        files.size === 1 &&
        [...files][0] === (await keyOf(desk.membership.id)),
    );
    check(
      "A teacher has none, and another branch's person is not found — to an Owner too",
      (await save(asOwner, teacher.membership.id)) === "notFound" &&
        (await save(asOwner, stranger.membership.id)) === "notFound" &&
        (await save(asOwner, deskElsewhere.id)) === "notFound",
    );
    check(
      "KayEdu in support mode sets and removes none, though it acts as an Owner",
      (await save(asSupport, desk.membership.id)) === "supportNoSignature" &&
        (await remove(asSupport, desk.membership.id)) === "supportNoSignature",
    );
    const before = await keyOf(desk.membership.id);
    const notPicture = new File(["not a picture"], "signature.png", { type: "image/png" });
    check(
      "A picture that is refused, or that the store cannot take, changes nothing",
      (await save(asDesk, desk.membership.id, notPicture)) === "signatureType" &&
        (await save(asDesk, desk.membership.id, png(), memoryStore(true).store)) === "storage" &&
        (await keyOf(desk.membership.id)) === before,
    );

    const own = await ownSignatureRows(prisma, desk.user.id);
    check(
      "Account lists the person's own active staff memberships, each branch with its own signature — none for a teacher",
      own.length === 2 &&
        own.filter((row) => row.signatureKey !== null).length === 1 &&
        (await ownSignatureRows(prisma, teacher.user.id)).length === 0,
    );
    check(
      "Removed: the key and the picture both go, and removing again writes nothing",
      (await remove(asDesk, desk.membership.id)) === "ok" &&
        files.size === 0 &&
        (await keyOf(desk.membership.id)) === null &&
        (await remove(asDesk, desk.membership.id)) === "ok",
    );
    const rows = await prisma.auditLog.findMany({
      where: { centerId: center.id, entityId: desk.membership.id },
      orderBy: { createdAt: "asc" },
    });
    check(
      "Audited once per change, flags only: whether there was one, by self or by an owner — never the key",
      rows.map((row) => `${row.action}:${(row.after as { by?: string }).by}`).join() ===
        "membership.signature.update:self,membership.signature.update:owner,membership.signature.remove:self" &&
        rows.every((row) => !/png|@/.test(JSON.stringify([row.before, row.after]))),
      JSON.stringify(rows.map((row) => [row.action, row.before, row.after])),
    );

    await save(asDesk, desk.membership.id);
    await prisma.membership.update({ where: { id: desk.membership.id }, data: { active: false } });
    check(
      "Once deactivated a person can no longer change theirs; papers already paid by them still show it",
      (await save(asDesk, desk.membership.id)) === "forbidden" &&
        (await payerAt(prisma, center.id, desk.user.id))?.signatureKey != null,
    );
    await prisma.membership.update({
      where: { id: desk.membership.id },
      data: { removedAt: new Date(), removedBy: owner.user.id },
    });
    const gone = await payerAt(prisma, center.id, desk.user.id);
    check(
      "Removed from Users & Roles: their name still prints, their signature no longer does",
      gone?.name.firstName === "Here" &&
        gone.signatureKey === null &&
        (await save(asOwner, desk.membership.id)) === "notFound",
    );

    const read = (path: string) => readSource(join(ROOT, path));
    const account = read("app/[locale]/account/signature-actions.ts");
    check(
      "Account's actions change only the person's own row: re-found among theirs, with no permission at all (static)",
      /ownSignatureRows\(prisma, user\.id\)/.test(account) && /can: \(\) => false/.test(account) && !/ctxCan/.test(account),
    );
    check("No signature link is logged (static)", !/console\./.test(read("lib/db/signatures.ts")));
  });
}

// ── check:settlements ───────────────────────────────────────────────────────

export async function slipCases(prisma: PrismaClient, check: Check): Promise<void> {
  await paidSlipCases(prisma, check);
  await oneSignatureCases(prisma, check);
}

/** AA14 (A3, D-AA14-23) — here, else the OWNER membership's, else a granted home membership's; one organization only. */
function oneSignatureCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA14 (A3) — one signature across a center's branches", async () => {
    const home = await makeCenter(prisma, "one-home");
    const branch = await makeCenter(prisma, "one-branch", home);
    const elsewhere = await makeCenter(prisma, "one-elsewhere");
    const owner = await makeMember(prisma, home.id, "one-owner", "OWNER");
    const manager = await makeMember(prisma, home.id, "one-manager", "MANAGER");
    const sign = async (centerId: string, membershipId: string, version = "v1") => {
      const signatureKey = membershipSignaturePath(centerId, membershipId, version);
      await prisma.membership.update({ where: { id: membershipId }, data: { signatureKey } });
      return signatureKey;
    };
    const at = async (centerId: string, userId: string) =>
      (await signaturesAt(prisma, centerId, [userId])).get(userId) ?? null;

    const ownerKey = await sign(home.id, owner.membership.id);
    const managerKey = await sign(home.id, manager.membership.id);
    const fromHome = await at(branch.id, owner.user.id);
    check(
      "An Owner signs at a sibling branch with the signature of their OWNER membership, kept at its own branch",
      fromHome?.key === ownerKey && fromHome.centerId === home.id && fromHome.center.name === home.name,
      JSON.stringify(fromHome),
    );
    const payer = await payerAt(prisma, branch.id, owner.user.id);
    check(
      "The payer at the sibling carries it with the branch that keeps it — its link is made for that branch, and none without one",
      payer?.signatureKey === ownerKey &&
        payer.signatureCenterId === home.id &&
        (await payerSignatureUrl({ ...payer, signatureCenterId: null })) === null,
    );
    check(
      "Never across organizations: the same Owner is blank at another center's branch",
      (await at(elsewhere.id, owner.user.id)) === null &&
        (await payerAt(prisma, elsewhere.id, owner.user.id))?.signatureKey === null,
    );

    check("A manager with no grant is blank at the sibling", (await at(branch.id, manager.user.id)) === null);
    await grantMembershipBranch(prisma, manager.membership.id, branch.id, owner.user.id);
    check(
      "Granted the branch, their home membership's signature prints there",
      (await at(branch.id, manager.user.id))?.key === managerKey,
    );
    await revokeMembershipBranch(prisma, manager.membership.id, branch.id);
    check("…and stops when the grant does", (await at(branch.id, manager.user.id)) === null);

    const localRow = await prisma.membership.create({
      data: scopedData(branch.id, { userId: owner.user.id, role: "RECEPTIONIST" as const, joinedAt: new Date() }),
    });
    check(
      "A membership here with no signature still falls back to the Owner's",
      (await at(branch.id, owner.user.id))?.key === ownerKey,
    );
    const localKey = await sign(branch.id, localRow.id);
    check(
      "The person's own signature here wins, here only",
      (await at(branch.id, owner.user.id))?.key === localKey && (await at(home.id, owner.user.id))?.key === ownerKey,
    );
    const rows = await ownSignatureRows(prisma, owner.user.id);
    check(
      "Account lists one row for the whole center first (used across it), then the row of the other branch",
      rows.length === 2 &&
        rows[0].membershipId === owner.membership.id &&
        rows[0].usedAcross !== null &&
        rows[1].membershipId === localRow.id &&
        rows[1].usedAcross === null,
      JSON.stringify(rows.map((row) => [row.center.name, row.role, row.usedAcross])),
    );
    check(
      "Users & Roles at the sibling lists no Owner twice: with a membership here, only that row",
      (await ownersFromOtherBranches(prisma, branch.id)).length === 0,
    );
    await prisma.membership.delete({ where: { id: localRow.id } });
    const listed = await ownersFromOtherBranches(prisma, branch.id);
    check(
      "Without one, the Owner is listed with their home branch, and never at another center",
      listed.length === 1 &&
        listed[0].userId === owner.user.id &&
        listed[0].homeBranch.name === home.name &&
        !("email" in listed[0].user) &&
        (await ownersFromOtherBranches(prisma, elsewhere.id)).length === 0,
      JSON.stringify(listed),
    );
    const asSiblingOwner: SignatureActor = { centerId: branch.id, actorUserId: owner.user.id, can: () => true, support: false };
    const cleared = await clearMembershipSignature(prisma, asSiblingOwner, owner.membership.id, memoryStore().store);
    check(
      "It is changed only where it is kept: from the sibling branch the row is not found",
      !cleared.ok && cleared.error === "notFound" && (await at(home.id, owner.user.id))?.key === ownerKey,
    );
    await prisma.membership.update({
      where: { id: owner.membership.id },
      data: { active: false, removedAt: new Date(), removedBy: manager.user.id },
    });
    check(
      "An Owner membership that was removed gives no signature anywhere",
      (await at(branch.id, owner.user.id)) === null && (await at(home.id, owner.user.id)) === null,
    );
  });
}

function paidSlipCases(prisma: PrismaClient, check: Check): Promise<void> {
  return withCleanup(prisma, "AA7 — the slip: who paid, their signature, the teacher's own view", async () => {
    const { centerId, desk, teacher, session, arrive, pay } = await makeWorld(prisma, "slip");
    const otherCenter = await makeCenter(prisma, "slip-other");
    const otherTeacher = await makeMember(prisma, centerId, "slip-teacher2", "TEACHER");
    await pay((await arrive("one")).id, {
      mode: "custom",
      input: { kind: "FIXED", value: 2_000, bearer: "TEACHER" },
      reason: REASON,
    });
    const refundMe = await pay((await arrive("two")).id, {
      mode: "custom",
      input: { kind: "FIXED", value: 1_000, bearer: "BRANCH" },
      reason: REASON,
    });
    const voidMe = await pay((await arrive("three")).id);
    await prisma.$transaction(async (tx) => {
      await refundPayment(tx, centerId, refundMe.id, "Left early", desk.user.id, { now: NOW });
      await voidPayment(tx, centerId, voidMe.id, "Mistake", desk.user.id, { now: NOW });
    });
    const closed = await closeSession(prisma, centerId, session.id, { closedBy: desk.user.id, now: at(TODAY, 13) });
    if (!closed.ok) throw new Error(closed.error);

    /** What the slip pages do: the session by branch — and by teacher, on the teacher's. */
    const slipFor = async (inCenter: string, teacherId?: string) => {
      const found = await prisma.session.findFirst({
        where: scopedWhere(inCenter, { id: session.id, ...(teacherId ? { teacherId } : {}) }),
        select: boardSessionSelect(inCenter),
      });
      return found ? settlementSlip(prisma, inCenter, found) : null;
    };
    check(
      "No slip, and nobody who paid, until the teacher is paid",
      (await slipFor(centerId)) === null && (await sessionPayer(prisma, centerId, session.id)) === null,
    );

    const paid = await prisma.$transaction((tx) =>
      payTeacherForSession(tx, centerId, session.id, desk.user.id, { now: at(TODAY, 14) }),
    );
    if (!paid.ok) throw new Error(paid.error);
    const unsigned = await slipFor(centerId);
    check(
      "Paid: the slip names the payer as this branch knows them, with no signature (a blank line)",
      unsigned?.payer?.name.firstName === "Here" && unsigned.payer.signatureKey === null,
      JSON.stringify(unsigned?.payer),
    );
    check(
      "The slip's discounts leave the refunded payment out, like the receipt: branch 0, teacher 20",
      unsigned?.row.figures.discountBranch === 0 &&
        unsigned.row.figures.discountTeacher === 2_000 &&
        unsigned.row.figures.collected === 10_000 &&
        unsigned.row.figures.teacherShare === 7_000,
      JSON.stringify(unsigned?.row.figures),
    );

    const key = membershipSignaturePath(centerId, desk.membership.id, "v1");
    await prisma.membership.update({ where: { id: desk.membership.id }, data: { signatureKey: key } });
    const settlementRow = await prisma.settlement.findUniqueOrThrow({ where: { id: paid.settlement.id } });
    check(
      "Signed later, the slip and the receipt both carry it — read when printed, never copied onto the settlement",
      (await slipFor(centerId))?.payer?.signatureKey === key &&
        (await sessionPayer(prisma, centerId, session.id))?.signatureKey === key &&
        !JSON.stringify(settlementRow).includes(key),
    );
    check(
      "The payer's signature is never used at another center's branch (AA14, A3: only within the same organization)",
      (await payerAt(prisma, otherCenter.id, desk.user.id))?.signatureKey === null,
    );

    const mine = await slipFor(centerId, teacher.user.id);
    check(
      "The teacher reads the same slip for their own session",
      mine !== null && JSON.stringify(mine.row.figures) === JSON.stringify(unsigned?.row.figures),
    );
    check(
      "Another teacher at the branch, or another branch, reads none",
      (await slipFor(centerId, otherTeacher.user.id)) === null && (await slipFor(otherCenter.id)) === null,
    );

    const read = (path: string) => readSource(join(ROOT, path));
    const teacherPage = read("app/[locale]/(print)/teacher/settlements/[sessionId]/slip/page.tsx");
    const branchPage = read("app/[locale]/(print)/settlements/[sessionId]/slip/page.tsx");
    check(
      "The teacher's slip page looks the session up by branch and by the signed-in teacher, and writes nothing (static)",
      /scoped\(branch\)\.settlements\.boardSessions\(\{ sessionId, teacherId: branch\.user\.id \}\)/.test(teacherPage) &&
        /findInBranches\(scope\.inView/.test(teacherPage) &&
        !/\$transaction|\.(create|update|delete)/.test(teacherPage),
    );
    check(
      "One slip for both, and the teacher's line never holds a picture (static)",
      /<SettlementSlipSheet\b/.test(teacherPage) &&
        /<SettlementSlipSheet\b/.test(branchPage) &&
        /<SignatureLine label=\{t\("signatureTeacher"\)\} \/>/.test(read("components/shared/settlement-slip-sheet.tsx")) &&
        /<SignatureLine label=\{t\("teacherSignature"\)\} \/>/.test(read("components/shared/session-print-sheet.tsx")),
    );
  });
}
