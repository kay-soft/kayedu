/**
 * GO3B's cases (D-GO3B): a parent link made by a branch opens only that branch.
 * `proveItFirstCases` are the five of the prompt's PROVE IT FIRST, written before
 * the fix and run on the unchanged code (all of them
 * worked there); `check:isolation` runs them with what one branch may
 * learn about another (`parentIsolationCases`), and `check:parent` the rest
 * (`parentBranchCases`).
 */
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import type { PrismaClient } from "@prisma/client";

import { auditRetentionTier, isClassifiedAuditAction } from "../../lib/audit-retention.ts";
import { unlinkAccount } from "../../lib/db/account-link.ts";
import { hiddenFamilyNoticeIds, linkChildrenOfAccount } from "../../lib/db/family-auto-link.ts";
import { activeChildLinks, childNameOf, familyAccessForStudent, familyForAccount, issueBranchCode, issueStudentInvitation, revokeBranchCode, revokeFamilyLink, revokeStudentInvitation } from "../../lib/db/parents.ts";
import { answerThatsMe, openPhoneQuestions, openRecordQuestions, phoneQuestionsForAccount, syncPhoneRecordNotices, undoNotMe } from "../../lib/db/phone-questions.ts";
import { displayName } from "../../lib/person-name.ts";
import { ON, withFamilyWorld, type Check, type FamilyWorld } from "./go3b-world.ts";
import { sameJson } from "./same-json.ts";

/** Sara, with a login, a confirmed number and a full record at A and at B. */
async function saraAtTwo(w: FamilyWorld) {
  const [a, b] = [await w.place("a"), await w.place("b")];
  const number = await w.freePhone();
  const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
  const atA = await w.studentAt(a, { userId: sara.id, first: "Sara", phone: number });
  const atB = await w.studentAt(b, { userId: sara.id, first: "Sara", phone: number });
  await w.history(a, atA);
  await w.history(b, atB);
  return { a, b, number, sara, atA, atB };
}

/** A closed record answers a parent exactly like one that does not exist (UP1: read, for the portal writes nothing now). */
async function closedLikeMissing(w: FamilyWorld, parent: { id: string }, record: { id: string }) {
  const opens = async (id: string) => (await w.visible(parent)).find((profile) => profile.id === id) ?? null;
  return sameJson(await opens(record.id), await opens(randomUUID()));
}

export async function proveItFirstCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nGO3B — prove it first: what a branch can open");

  await withFamilyWorld(prisma, "prove1", async (w) => {
    const { b, atA, atB } = await saraAtTwo(w);
    const manager = await w.staff(b, "MANAGER", await w.freePhone());
    const joined = await w.accept(manager, await w.codeFrom(b, atB, manager));
    const pages = await w.sees(manager, ["b"]);
    check("GO3B 1: by code — B's manager takes the code he printed for Sara: every page shows B only", joined.ok && pages.ok, pages.detail);
    check("GO3B 1: …and a direct call for her record at A answers like one that does not exist", await closedLikeMissing(w, manager, atA));
  });

  await withFamilyWorld(prisma, "prove2", async (w) => {
    const { b, atA, atB } = await saraAtTwo(w);
    const number = await w.freePhone();
    const manager = await w.staff(b, "MANAGER", number);
    await w.saveParentPhone(b, atB, number, manager);
    const pages = await w.sees(manager, ["b"]);
    check("GO3B 2: by phone — B types its manager's number as Sara's parent phone: every page shows B only", pages.ok, pages.detail);
    check("GO3B 2: …and a direct call for her record at A answers like one that does not exist", await closedLikeMissing(w, manager, atA));
  });

  for (const how of ["code", "phone"] as const) {
    await withFamilyWorld(prisma, `prove3-${how}`, async (w) => {
      const [a, b] = [await w.place("a"), await w.place("b")];
      const number = await w.freePhone();
      const sara = await w.person("sara", { phone: number, intent: "STUDENT", first: "Sara" });
      const atA = await w.studentAt(a, { userId: sara.id, first: "Sara", phone: number });
      await w.history(a, atA);
      // B typed Sara by itself: its own record, on a person with no login.
      const atB = await w.studentAt(b, { first: "Sara", phone: number });
      await w.history(b, atB);
      const own = await w.freePhone();
      const manager = await w.staff(b, "MANAGER", own);
      if (how === "code") await w.accept(manager, await w.codeFrom(b, atB, manager));
      else await w.saveParentPhone(b, atB, own, manager);
      const before = await w.sees(manager, ["b"]);
      const mine = await answerThatsMe(prisma, { userId: sara.id, recordId: atB.id }, ON);
      const after = await w.sees(manager, ["b"]);
      check(`GO3B 3: by That's me (${how}) — Sara joins B's separate record to her account: B's manager still sees B only`, before.ok && mine.ok && after.ok, after.detail);
      check("GO3B 3: …and a direct call for her record at A answers like one that does not exist", await closedLikeMissing(w, manager, atA));
    });
  }

  await withFamilyWorld(prisma, "prove4", async (w) => {
    const { a, b, atA, atB, sara } = await saraAtTwo(w);
    const [managerA, managerB] = [await w.staff(a), await w.staff(b)];
    const linkedByA = await w.person("linked-by-a", { intent: "PARENT" });
    await w.accept(linkedByA, await w.codeFrom(a, atA, managerA));
    await w.remove(b, atB, linkedByA, managerB);
    const first = await w.sees(linkedByA, ["a"]);
    check("GO3B 4: B removes a parent whom A linked — A stays open for her", first.ok, first.detail);
    const invited = await w.person("invited", { intent: "PARENT" });
    await w.accept(invited, await w.inviteFrom(sara));
    const both = await w.sees(invited, ["a", "b"]);
    const removed = await w.remove(b, atB, invited, managerB);
    const second = await w.sees(invited, ["a"]);
    check("GO3B 4: B removes a parent whom Sara invited — B closes and A stays open", both.ok && removed.ok && second.ok, `${both.detail} | ${second.detail}`);
  });

  await withFamilyWorld(prisma, "prove5a", async (w) => {
    const { a, b, atA, atB } = await saraAtTwo(w);
    const managerA = await w.staff(a);
    const cardAtB = () => familyAccessForStudent(prisma, b.id, atB.id);
    const empty = await cardAtB();
    const linkedByA = await w.person("linked-by-a", { intent: "PARENT" });
    await w.accept(linkedByA, await w.codeFrom(a, atA, managerA));
    const card = await cardAtB();
    check("GO3B 5: B's Parent access card is the same with and without a parent linked by A", sameJson(card, empty), JSON.stringify(card));
  });

  await withFamilyWorld(prisma, "prove5b", async (w) => {
    const { a, b, atA, atB } = await saraAtTwo(w);
    const [managerA, managerB] = [await w.staff(a), await w.staff(b)];
    for (let index = 0; index < 2; index += 1) {
      const parent = await w.person(`linked-by-b-${index}`, { intent: "PARENT" });
      await w.accept(parent, await w.codeFrom(b, atB, managerB));
    }
    const fromA = await issueBranchCode(prisma, { centerId: a.id, studentProfileId: atA.id, actorUserId: managerA.id });
    check("GO3B 5: two parents linked by B do not make A's code refused", fromA.ok, fromA.ok ? "" : fromA.error);
  });
}

// ── check:parent ────────────────────────────────────────────────────────────

/** D-GO3B-1 and -3: each way alone, the ways together, and a place added later. */
async function waysCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "ways", async (w) => {
    const a = await w.place("a");
    // B is a second branch of A's own center: one owner, two tenants.
    const b = await w.place("b", { organizationId: a.organizationId });
    const [c, workspace] = [await w.place("c"), await w.place("w", { workspace: true })];
    const sara = await w.person("sara", { intent: "STUDENT", first: "Sara" });
    const at = (place: typeof a) => w.studentAt(place, { userId: sara.id, first: "Sara" });
    const [atA, atB, atC, atW] = [await at(a), await at(b), await at(c), await at(workspace)];
    const [desk, deskB] = [await w.staff(a), await w.staff(b)];

    const byCode = await w.person("by-code", { intent: "PARENT", phone: await w.freePhone() });
    const accepted = await w.accept(byCode, await w.codeFrom(a, atA, desk));
    check(
      "GO3B: a code printed by a branch opens that branch only — not the other branch of the same center — and the answer names it",
      accepted.ok && accepted.branch?.name === a.name && sameJson(await w.placesOf(byCode), ["a"]),
    );
    const sameAgain = await w.accept(byCode, await w.codeFrom(a, atA, desk));
    check("GO3B: …\"already linked\" only when the code opens nothing new, and that code stays unused",
      !sameAgain.ok && sameAgain.error === "alreadyLinked" && (await prisma.familyInvitation.count({ where: { studentUserId: sara.id, status: "PENDING" } })) === 1);
    await revokeBranchCode(prisma, { centerId: a.id, studentProfileId: atA.id, actorUserId: desk.id });
    const second = await w.accept(byCode, await w.codeFrom(b, atB, deskB));
    check("GO3B: the second branch's code is accepted and opens that branch as well, and nothing else",
      second.ok && second.branch?.name === b.name && sameJson(await w.placesOf(byCode), ["a", "b"]));

    const saved = await w.saveParentPhone(c, atC, byCode.phone, desk);
    const [told] = await prisma.notification.findMany({ where: { userId: byCode.id, kind: "FAMILY_BRANCH_OPENED" } });
    const [saraTold] = await prisma.notification.findMany({ where: { userId: sara.id, kind: "FAMILY_BRANCH_OPENED_STUDENT" } });
    check("GO3B: a third branch that types the same parent's number opens as well",
      saved.linked.length === 1 && sameJson(await w.placesOf(byCode), ["a", "b", "c"]));
    check("GO3B: …both are told once, of that branch alone, by ids only",
      told?.centerId === c.id && sameJson(told.payload, { studentUserId: sara.id }) && saraTold?.centerId === c.id && sameJson(saraTold.payload, { parentUserId: byCode.id }));

    const byPhone = await w.person("by-phone", { intent: "PARENT", phone: await w.freePhone() });
    await w.saveParentPhone(workspace, atW, byPhone.phone, desk);
    check("GO3B: a private teacher who types any parent's number opens the workspace only", sameJson(await w.placesOf(byPhone), ["w"]));

    const unknown = await w.person("unknown", { intent: "PARENT" });
    await prisma.familyLink.create({ data: { parentUserId: unknown.id, studentUserId: sara.id, source: "LEGACY_VERIFIED" } });
    check("GO3B: a link nobody can explain opens nothing, is not deleted, and its parent keeps the parent portal",
      (await w.placesOf(unknown)).length === 0 && (await w.hasHub(unknown)));
    check("GO3B: …and takes no place at any branch", (await familyAccessForStudent(prisma, a.id, atA.id))?.links.length === 1);

    const invited = await w.person("invited", { intent: "PARENT" });
    const byInvite = await w.accept(invited, await w.inviteFrom(sara));
    check("GO3B: the student's own invitation opens every place, a workspace too, and names none",
      byInvite.ok && byInvite.branch === null && sameJson(await w.placesOf(invited), ["a", "b", "c", "w"]));

    const later = await w.place("later");
    await at(later);
    check("GO3B: a place the student joins later opens for the student's invitation only",
      sameJson(await w.placesOf(invited), ["a", "b", "c", "later", "w"]) && sameJson(await w.placesOf(byCode), ["a", "b", "c"]) && sameJson(await w.placesOf(byPhone), ["w"]));

    // Another child, with both places free (BUG3): Sara's records are full by now.
    const omar = await w.person("omar", { intent: "STUDENT", first: "Omar" });
    const omarAtW = await w.studentAt(workspace, { userId: omar.id, first: "Omar" });
    for (const place of [a, b, later]) await w.studentAt(place, { userId: omar.id, first: "Omar" });
    const linked = await w.person("linked-first", { intent: "PARENT", phone: await w.freePhone() });
    await w.saveParentPhone(workspace, omarAtW, linked.phone, desk);
    const before = await w.placesOf(linked);
    const everything = await w.accept(linked, await w.inviteFrom(omar));
    check("GO3B: a parent a branch linked accepts the student's invitation: everything opens",
      sameJson(before, ["w"]) && everything.ok && everything.branch === null && sameJson(await w.placesOf(linked), ["a", "b", "later", "w"]));
  });
}

/** D-GO3B-2: what a link that says only its source opens — made by the code on `main`, or there before the migration. */
async function existingLinkCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "existing", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const sara = await w.person("sara", { intent: "STUDENT", first: "Sara" });
    const number = await w.freePhone();
    const atA = await w.studentAt(a, { userId: sara.id, parentAltPhone: number });
    await w.studentAt(b, { userId: sara.id });
    const old = { studentUserId: sara.id, status: "ACTIVE" as const };
    const usedCode = (centerId: string) =>
      prisma.familyInvitation.create({ data: { studentUserId: sara.id, codeHash: createHash("sha256").update(randomUUID()).digest("hex"), codeHint: "ZZ", source: "CENTER_CODE", issuingCenterId: centerId, createdBy: "gate", status: "ACCEPTED", acceptedAt: new Date() } });

    // The code from before GO3B writes no "accessSetAt" and no access row: the database answers from the source.
    const [viaCode, viaPhone, viaInvite, strange] = [
      await w.person("old-code"), await w.person("old-phone", { phone: number }), await w.person("old-invite"), await w.person("old-strange"),
    ];
    const codeLink = await prisma.familyLink.create({ data: { ...old, parentUserId: viaCode.id, source: "CENTER_CODE", invitationId: (await usedCode(a.id)).id } });
    await prisma.familyLink.create({ data: { ...old, parentUserId: viaPhone.id, source: "PARENT_PHONE" } });
    await prisma.familyLink.create({ data: { ...old, parentUserId: viaInvite.id, source: "STUDENT_INVITE" } });
    await prisma.familyLink.create({ data: { ...old, parentUserId: strange.id, source: "CENTER_CODE" } });
    check("GO3B: a link made by the code on main after the migration opens what its source says: the code's branch…", sameJson(await w.placesOf(viaCode), ["a"]));
    check("GO3B: …the branches whose own record holds the number…", sameJson(await w.placesOf(viaPhone), ["a"]));
    check("GO3B: …every place for the student's invitation, and nothing when no branch is known",
      sameJson(await w.placesOf(viaInvite), ["a", "b"]) && (await w.placesOf(strange)).length === 0);
    await prisma.familyLink.update({ where: { id: codeLink.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    const whileEnded = await prisma.familyAccess.count({ where: { parentUserId: viaCode.id } });
    await prisma.familyLink.update({ where: { id: codeLink.id }, data: { status: "ACTIVE", revokedAt: null, invitationId: (await usedCode(b.id)).id } });
    check("GO3B: …and that code ending a link, then linking again by another branch's code, opens the new branch only",
      whileEnded === 0 && sameJson(await w.placesOf(viaCode), ["b"]));

    // The migration's own backfill, on links as they were before it — then rolled back.
    const file = readdirSync("prisma/migrations").find((name) => name.endsWith("_go3b_parent_branches"))!;
    const sql = readFileSync(`prisma/migrations/${file}/migration.sql`, "utf8");
    const backfill = sql.slice(sql.indexOf("-- 6. The links that exist"), sql.indexOf("-- Executable by nobody")).replace(/--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean);
    const legacy = await w.person("legacy");
    const seen: Record<string, string[]> = {};
    const undo = new Error("undo");
    await prisma.$transaction(async (tx) => {
      await tx.familyLink.create({ data: { ...old, parentUserId: legacy.id, source: "LEGACY_VERIFIED" } });
      await tx.parentLink.create({ data: { parentUserId: legacy.id, studentProfileId: atA.id, centerId: a.id, status: "VERIFIED", matchedPhone: number } });
      await tx.familyAccess.deleteMany({ where: { studentProfile: { userId: sara.id } } });
      for (const statement of backfill) await tx.$executeRawUnsafe(statement);
      const tags = { [a.id]: "a", [b.id]: "b" };
      for (const [name, parent] of Object.entries({ viaCode, viaPhone, viaInvite, strange, legacy })) {
        seen[name] = (await activeChildLinks(tx, parent.id)).flatMap((link) => link.studentUser.studentProfiles.map((record) => tags[record.centerId])).sort();
      }
      throw undo;
    }, { timeout: 20_000 }).catch((error: unknown) => { if (error !== undo) throw error; });
    check("GO3B: the migration gives each existing link its answer: the code's branch, the number's branches, everything, nothing, and the old verified row's branch",
      backfill.length === 2 && sameJson(seen, { viaCode: ["b"], viaPhone: ["a"], viaInvite: ["a", "b"], strange: [], legacy: ["a"] }), JSON.stringify(seen));
    check("GO3B: …and it is the only place that reads the old table", !/ParentLink"/.test(sql.replace(backfill[1], "").replace(/--.*$/gm, "")));
  });
}

/** D-GO3B-6: a branch removes a parent, a number leaves its record, the parent and KayEdu end everything. */
async function endingCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "ending", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const sara = await w.person("sara", { intent: "STUDENT" });
    const [atA, atB] = [await w.studentAt(a, { userId: sara.id }), await w.studentAt(b, { userId: sara.id })];
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];
    const mother = await w.person("mother", { intent: "PARENT", phone: await w.freePhone() });
    await w.accept(mother, await w.codeFrom(a, atA, deskA));
    await w.accept(mother, await w.codeFrom(b, atB, deskB));
    const waiting = await w.codeFrom(b, atB, deskB);
    const removed = await w.remove(b, atB, mother, deskB);
    check("GO3B: a branch removes a parent: only that branch closes", removed.ok && sameJson(await w.placesOf(mother), ["a"]));
    const byPhone = await w.saveParentPhone(b, atB, mother.phone, deskB);
    const byInvite = await w.accept(mother, await w.inviteFrom(sara));
    const byOldCode = await w.accept(mother, waiting);
    check("GO3B: …that branch's parent phone does not open it again, nor the student's new invitation, nor a code it printed before",
      byPhone.linked.length === 0 && byInvite.ok && !byOldCode.ok && byOldCode.error === "invalidCode" && sameJson(await w.placesOf(mother), ["a"]));
    const byNewCode = await w.accept(mother, await w.codeFrom(b, atB, deskB));
    check("GO3B: …its own new code does", byNewCode.ok && sameJson(await w.placesOf(mother), ["a", "b"]));

    const [wrong, right] = [await w.person("wrong", { intent: "PARENT", phone: await w.freePhone() }), await w.person("right", { intent: "PARENT", phone: await w.freePhone() })];
    await w.saveParentPhone(a, atA, wrong.phone, deskA);
    const wrongSaw = await w.placesOf(wrong);
    await w.saveParentPhone(a, atA, right.phone, deskA);
    const closed = await prisma.auditLog.count({ where: { centerId: a.id, action: "family.link.revoke", after: { path: ["by"], equals: "parentPhone" } } });
    check("GO3B: the branch corrects a wrong parent number: the wrong person loses that branch at once, the right one gets it",
      sameJson(wrongSaw, ["a"]) && (await w.placesOf(wrong)).length === 0 && sameJson(await w.placesOf(right), ["a"]) && closed === 1);

    const other = await w.freePhone();
    await prisma.user.update({ where: { id: right.id }, data: { phone: other } });
    await w.saveParentPhone(a, atA, right.phone, deskA);
    check("GO3B: a parent who changes her own number loses nothing", sameJson(await w.placesOf(right), ["a"]));
    await w.saveParentPhone(a, atA, null, deskA, { ...ON, PARENT_PHONE_AUTOLINK: "false" });
    const off = await w.placesOf(right);
    await w.saveParentPhone(a, atA, right.phone, deskA);
    check("GO3B: a number taken off closes, with the switch off too; put back, it opens again", off.length === 0 && sameJson(await w.placesOf(right), ["a"]));
    await w.remove(a, atA, right, deskA);
    await w.saveParentPhone(a, atA, null, deskA);
    await w.saveParentPhone(a, atA, right.phone, deskA);
    check("GO3B: …unless the branch had removed the parent", (await w.placesOf(right)).length === 0);

    const link = await prisma.familyLink.findFirstOrThrow({ where: { parentUserId: mother.id } });
    const byStudent = await revokeFamilyLink(prisma, { by: "parent", linkId: link.id, actorUserId: sara.id });
    const unlinked = await revokeFamilyLink(prisma, { by: "parent", linkId: link.id, actorUserId: mother.id });
    check("GO3B: the parent's own Unlink still ends everything; the student still cannot", !byStudent.ok && unlinked.ok && (await w.visible(mother)).length === 0 && !(await w.hasHub(mother)));
    const back = await w.accept(mother, await w.inviteFrom(sara));
    const admin = await w.person("admin");
    await prisma.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true } });
    const byAdmin = await revokeFamilyLink(prisma, { by: "admin", linkId: link.id, actorUserId: admin.id });
    check("GO3B: …and so does a KayEdu admin's", back.ok && byAdmin.ok && (await w.visible(mother)).length === 0);
    const written = JSON.stringify((await prisma.auditLog.findMany({ where: { entityType: "FamilyLink", OR: [{ centerId: { in: [a.id, b.id] } }, { actorUserId: { in: [mother.id, admin.id] } }] } })).map(({ before, after }) => [before, after]));
    check("GO3B: every opening and closing is audited, by ids only", !/\+20|gate|Gate|Kid/.test(written) && isClassifiedAuditAction("family.link.create") && auditRetentionTier("family.link.revoke") === "FIVE_YEARS");
  });
}

/** D-GO3B-5: hidden and "not at a center yet" are one page; the quiet line is there for everybody. */
async function nothingRevealedCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "hidden", async (w) => {
    const a = await w.place("a");
    const [hiddenChild, newChild] = [await w.person("kid", { intent: "STUDENT", first: "Sara" }), await w.person("kid", { intent: "STUDENT", first: "Sara" })];
    const atA = await w.studentAt(a, { userId: hiddenChild.id, first: "Sara" });
    await w.history(a, atA);
    const [one, two] = [await w.person("one", { intent: "PARENT" }), await w.person("two", { intent: "PARENT" })];
    const since = new Date();
    for (const [parent, child] of [[one, hiddenChild], [two, newChild]] as const) {
      await prisma.familyLink.create({ data: { parentUserId: parent.id, studentUserId: child.id, source: "LEGACY_VERIFIED", createdAt: since } });
    }
    // Everything the parent portal and Account are given (`getParentChildren` maps the first, field by field).
    const page = async (parent: { id: string }) => {
      const links = await activeChildLinks(prisma, parent.id);
      const { children, showParentView } = await familyForAccount(prisma, parent.id);
      return {
        linked: links.map((link) => ({ name: displayName(childNameOf(link), "en"), places: link.studentUser.studentProfiles.length })),
        account: children.map(({ linkId, ...child }) => ({ ...child, linkId: Boolean(linkId) })), showParentView,
        seen: await w.seen(parent), hub: await w.hasHub(parent), hiddenNotices: await hiddenFamilyNoticeIds(prisma, parent.id),
      };
    };
    const [hidden, none] = [await page(one), await page(two)];
    check("GO3B: a child whose center is closed to the parent and a child with no center give the same page, word for word",
      sameJson(hidden, none) && hidden.linked.length === 1 && hidden.linked[0].places === 0, JSON.stringify([hidden, none]).slice(0, 600));
    check("GO3B: …nothing of the closed record leaves the one read, not even an id", !JSON.stringify(await activeChildLinks(prisma, one.id)).includes(atA.id));
    check("GO3B: …and a direct call answers like one for a record that does not exist", await closedLikeMissing(w, one, atA));
  });

  const source = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const line = source("components/family/missing-center-hint.tsx");
  check("GO3B: \"Missing a center?\" is given nothing and asks nothing, so it cannot tell a parent anything",
    /function MissingCenterHint\(\)/.test(line) && !/prisma|lib\/db|\?|&&/.test(line));
  check("GO3B: …it stands under every child selector, on the page of a child with no center, and in Account → Family",
    /<SelectedChild \{\.\.\.props\} \/>\s*<MissingCenterHint \/>/.test(source("app/[locale]/(parent)/parent/child-heading.tsx")) &&
      /noBranch"[\s\S]{0,160}<MissingCenterHint \/>/.test(source("app/[locale]/(parent)/parent/page.tsx")) &&
      /<\/ul>\s*\)\}[\s\S]{0,260}<MissingCenterHint \/>/.test(source("app/[locale]/account/extension-points.tsx")) &&
      ["page", "calendar/page", "classes/page", "assessments/page", "performance/page"].every((page) => /<ChildHeading /.test(source(`app/[locale]/(parent)/parent/${page}.tsx`))));
  const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
  const [en, ar] = [words("en"), words("ar")];
  check("GO3B: the founder's sentences",
    en.Family.parent.missingCenter === "Missing a center? Ask it for a parent code, or ask your child to invite you." &&
      en.Family.errors.studentAccount === "Ask your child's center for a parent code." && en.PhoneRecords.child === "My child" && en.PhoneRecords.notMine === "Not mine" &&
      en.Auth.register.phoneChildren === "When you confirm your number, KayEdu asks you about students registered with it. You say which ones are your children.");
  check("GO3B: …the parent's line is under the phone field, in Account and on the Privacy page, in both languages",
    [en, ar].every((texts) => texts.Account.profile.phoneChildren === texts.Auth.register.phoneChildren && JSON.stringify(texts.LegalPages.privacy).includes(texts.Auth.register.phoneChildren)) &&
      /\{childLinks && intent === "PARENT" \? <p[^>]*>\{t\("register\.phoneChildren"\)\}/.test(source("app/[locale]/(auth)/register/register-form.tsx")));
  const portal = readdirSync("app/[locale]/(parent)", { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name)).map((name) => source(`app/[locale]/(parent)/${name}`)).join("\n");
  check("GO3B: no page of the parent portal finds a child by itself: only the session's list", !/studentProfile\.|familyLink|familyAccess/.test(portal) && /activeChildLinks\(prisma, parentUserId\)/.test(source("lib/auth/tenant.ts")));
}

/** D-GO3B-8: one person, both parent and student. */
async function bothCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "both", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const kid = await w.person("kid", { intent: "STUDENT" });
    const [atA, atB] = [await w.studentAt(a, { userId: kid.id }), await w.studentAt(b, { userId: kid.id })];
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];

    const parentFirst = await w.person("parent-first", { intent: "PARENT", phone: await w.freePhone() });
    await w.studentAt(a, { userId: parentFirst.id });
    await w.saveParentPhone(b, atB, parentFirst.phone, deskB);
    const phoneOnly = await w.placesOf(parentFirst);
    const invited = await w.accept(parentFirst, await w.inviteFrom(kid));
    check("GO3B: an account that joined as a parent and became a student too keeps every way: the parent phone, and a student's invitation",
      sameJson(phoneOnly, ["b"]) && invited.ok && sameJson(await w.placesOf(parentFirst), ["a", "b"]));

    const studentFirst = await w.person("student-first", { intent: "STUDENT", phone: await w.freePhone() });
    const own = await w.studentAt(a, { userId: studentFirst.id });
    const byInvite = await w.accept(studentFirst, await w.inviteFrom(kid));
    // The refused invitation is cancelled: waiting, it would take the second place (BUG3) and hide why the rest answer as they do.
    const waiting = await prisma.familyInvitation.findFirstOrThrow({ where: { studentUserId: kid.id, status: "PENDING" } });
    await revokeStudentInvitation(prisma, { studentUserId: kid.id, invitationId: waiting.id });
    const byOwnCode = await w.accept(studentFirst, await w.codeFrom(a, own, deskA));
    await w.saveParentPhone(b, atB, studentFirst.phone, deskB);
    check("GO3B: an account that joined as a student is refused another student's invitation, its own code and the parent phone",
      !byInvite.ok && byInvite.error === "studentAccount" && !byOwnCode.ok && byOwnCode.error === "ownCode" && (await w.placesOf(studentFirst)).length === 0);
    const byCode = await w.accept(studentFirst, await w.codeFrom(a, atA, deskA));
    const views = await familyForAccount(prisma, studentFirst.id);
    check("GO3B: …and takes a code printed by a branch, for that branch only, with both views in Account",
      byCode.ok && sameJson(await w.placesOf(studentFirst), ["a"]) && views.showParentView && views.showStudentView);

    // UP1 (D-UP1-3): the under-15 answer is gone; an old one left in the column changes nothing.
    for (const intent of ["STUDENT", "PARENT"] as const) {
      const young = await w.person(`under15-${intent}`, { intent, phone: await w.freePhone() });
      await prisma.user.update({ where: { id: young.id }, data: { declaredUnder15: true } });
      const taken = await w.accept(young, await w.codeFrom(b, atB, deskB));
      check(`GO3B: an old under-15 answer (joined as ${intent}) no longer refuses a branch's code`, taken.ok && sameJson(await w.placesOf(young), ["b"]), JSON.stringify(taken));
      await prisma.familyLink.deleteMany({ where: { parentUserId: young.id } });
    }
  });
}

/** D-GO3B-10: "Is this your child?" */
async function myChildCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "child", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];
    const number = await w.freePhone();
    const mother = await w.person("mother", { intent: "PARENT", phone: number });
    // Two children on her number at A, and the first of them at B as well — each branch's own record.
    const [ali, nour, aliAtB] = [await w.studentAt(a, { first: "Ali", phone: number }), await w.studentAt(a, { first: "Nour", phone: number }), await w.studentAt(b, { first: "Ali", phone: number })];
    check("GO3B: a parent is asked about every record with her number, two at one branch too: is it her child, never \"is it you\"",
      sameJson(await w.asked(mother), ["a/Ali:child", "a/Nour:child", "b/Ali:child"]) && (await openPhoneQuestions(prisma, mother.id, ON)).length === 0);
    check("GO3B: …nothing opens before she answers", (await w.visible(mother)).length === 0 && !(await w.hasHub(mother)));
    const [notice] = [await syncPhoneRecordNotices(prisma, mother.id, await openRecordQuestions(prisma, mother.id, ON), new Date())];
    check("GO3B: …and the bell holds one notice a question", notice === 3);
    check("GO3B: with the parent-phone switch off she is not asked", (await w.asked(mother, { ...ON, PARENT_PHONE_AUTOLINK: "false" })).length === 0);
    const stranger = await w.person("stranger", { intent: "PARENT", phone: await w.freePhone() });
    const forged = await w.myChild(stranger, ali);
    check("GO3B: another account cannot answer for that record", !forged.ok && forged.error === "gone" && (await w.visible(stranger)).length === 0);

    const yes = await w.myChild(mother, ali);
    const no = await w.notMine(mother, nour);
    const link = await prisma.familyLink.findFirstOrThrow({ where: { parentUserId: mother.id } });
    const record = await prisma.studentProfile.findUniqueOrThrow({ where: { id: ali.id } });
    check("GO3B: My child for one, Not mine for the other: only the first opens, and only at its branch",
      yes.ok && no.ok && sameJson((await w.visible(mother)).map((profile) => profile.id), [ali.id]) && sameJson(await w.asked(mother), ["b/Ali:child"]));
    check("GO3B: …the record does not move and she does not become the student", record.userId === ali.userId && link.studentUserId === ali.userId && (await prisma.studentProfile.count({ where: { userId: mother.id } })) === 0);
    const rows = await prisma.auditLog.findMany({ where: { actorUserId: mother.id }, orderBy: { createdAt: "asc" } });
    check("GO3B: …My child is on that branch's trail; Not mine is on nobody's but KayEdu's",
      rows.some((row) => row.action === "family.link.create" && row.centerId === a.id) && rows.filter((row) => row.action === "person.phone.no").every((row) => row.centerId === null) && rows.length === 2);
    const card = await familyAccessForStudent(prisma, a.id, ali.id);
    check("GO3B: the branch's card says how: she answered \"My child\"", card?.links.length === 1 && card.links[0].origin === "myChild");

    const { undoable } = await phoneQuestionsForAccount(prisma, mother.id, ON);
    const undone = undoable.length === 1 && (await undoNotMe(prisma, { userId: mother.id, answerId: undoable[0].answerId }));
    check("GO3B: Not mine can be taken back for 7 days, and asks again", Boolean(undone && undone.ok) && sameJson(await w.asked(mother), ["a/Nour:child", "b/Ali:child"]));
    await w.notMine(mother, nour);
    const asWritten = await w.asked(mother);
    for (const phone of [null, number]) await w.changePhone(a, nour, phone, null, deskA);
    check("GO3B: …it asks again only once the branch writes the number again", sameJson(asWritten, ["b/Ali:child"]) && sameJson(await w.asked(mother), ["a/Nour:child", "b/Ali:child"]));

    // Ali gets a number of his own, signs up, and presses That's me.
    const his = await w.freePhone();
    const waits = await w.changePhone(a, ali, his, null, deskA);
    const same = await w.changePhone(a, ali, his, "sameStudent", deskA);
    const aliLogin = await w.person("ali", { intent: "STUDENT", phone: his, first: "Ali" });
    const hisQuestion = await w.asked(aliLogin);
    const mine = await w.thatsMe(aliLogin, ali);
    check("GO3B: the branch changes the number: it is asked whose it is, and \"Same student\" keeps the mother",
      !waits.ok && waits.error === "askWhose" && same.ok && sameJson(hisQuestion, ["a/Ali:me"]));
    check("GO3B: the child then says That's me: both he and his mother see that branch",
      mine.ok && (await prisma.studentProfile.findUniqueOrThrow({ where: { id: ali.id } })).userId === aliLogin.id && sameJson(await w.placesOf(mother), ["a"]));

    // At B: My child, then the branch says it was the wrong person.
    await w.myChild(mother, aliAtB);
    const two = await w.placesOf(mother);
    const wrong = await w.changePhone(b, aliAtB, await w.freePhone(), "wrongPerson", deskB);
    check("GO3B: \"Wrong person\" closes that branch for her, and only that one", sameJson(two, ["a", "b"]) && wrong.ok && sameJson(await w.placesOf(mother), ["a"]));
  });

  await withFamilyWorld(prisma, "child2", async (w) => {
    const [a, workspace] = [await w.place("a"), await w.place("w", { workspace: true })];
    const desk = await w.staff(a);
    const number = await w.freePhone();
    const both = await w.person("both", { intent: "PARENT", phone: number });
    await prisma.user.update({ where: { id: both.id }, data: { alsoStudiesAt: new Date() } });
    const record = await w.studentAt(a, { first: "Ali", phone: number });
    const privately = await w.studentAt(workspace, { first: "Ali", phone: number });
    const three = await w.asked(both);
    await w.notMine(both, record);
    const left = await w.asked(both);
    await w.notMine(both, privately);
    // BUG8 (note 37, D-BUG8-1) OLD -> NEW 2: "a workspace is never asked about" -> by the same rules, each record on its own.
    check("GO3B, BUG8: a parent who also studies gets three answers, and Not me says no to both; a workspace asks the same, for its own record alone",
      sameJson(three, ["a/Ali:me+child", "w/Ali:me+child"]) && sameJson(left, ["w/Ali:me+child"]) && (await w.asked(both)).length === 0);

    const mother = async (tag: string) => {
      const phone = await w.freePhone();
      return { phone, person: await w.person(tag, { intent: "PARENT", phone }) };
    };
    // She sees it already; the branch removed her; a login has it; the number was released.
    const sees = await mother("sees");
    const seen = await w.studentAt(a, { phone: sees.phone, parentPhone: sees.phone });
    await w.saveParentPhone(a, seen, sees.phone, desk);
    const whileSeen = await w.asked(sees.person);
    await w.remove(a, seen, sees.person, desk);
    check("GO3B: she is not asked about a record she sees, nor once that branch removed her", sameJson(await w.placesOf(sees.person), []) && whileSeen.length === 0 && (await w.asked(sees.person)).length === 0);
    const taken = await mother("taken");
    await w.studentAt(a, { userId: (await w.person("kid-login", { intent: "STUDENT" })).id, phone: taken.phone });
    check("GO3B: …nor about a record that belongs to a login", (await w.asked(taken.person)).length === 0);

    const freed = await w.freePhone();
    const [oldChild, oldParent] = [await w.studentAt(a, { first: "Old", phone: freed }), await w.studentAt(a, { first: "Older", parentPhone: freed })];
    await w.release(freed);
    const owner = await w.person("new-owner", { intent: "PARENT", phone: freed });
    const link = () => prisma.$transaction((tx) => linkChildrenOfAccount(tx, { userId: owner.id, via: "phoneConfirm" }, ON));
    const nothing = await link();
    const quiet = await w.asked(owner);
    await prisma.studentProfile.updateMany({ where: { id: { in: [oldChild.id, oldParent.id] } }, data: { phone: null, parentPhone: null } });
    await prisma.studentProfile.update({ where: { id: oldChild.id }, data: { phone: freed } });
    await w.saveParentPhone(a, oldParent, freed, desk);
    check("GO3B: a released number left on an old field links no parent and asks nothing", nothing.linked.length === 0 && quiet.length === 0);
    check("GO3B: …until that center writes it again", sameJson((await w.visible(owner)).map((profile) => profile.id), [oldParent.id]) && sameJson(await w.asked(owner), ["a/Old:child"]));

    // The limits: 2 parents of the record (BUG3; 3 before), 10 children.
    const full = await mother("full");
    const crowded = await w.studentAt(a, { first: "Full", phone: full.phone });
    for (let index = 0; index < 2; index += 1) await w.accept(await w.person(`slot-${index}`, { intent: "PARENT" }), await w.codeFrom(a, crowded, desk));
    const third = await w.myChild(full.person, crowded);
    const many = await mother("many");
    const eleventh = await w.studentAt(a, { first: "Eleventh", phone: many.phone });
    for (let index = 0; index < 10; index += 1) {
      await prisma.familyLink.create({ data: { parentUserId: many.person.id, studentUserId: (await w.person(`many-${index}`, { login: false })).id, source: "STUDENT_INVITE" } });
    }
    const tooMany = await w.myChild(many.person, eleventh);
    check("GO3B: My child keeps the limits: 2 parents of that record, 10 children", !third.ok && third.error === "parentLimit" && !tooMany.ok && tooMany.error === "childLimit");

    const again = await mother("again");
    const child = await w.studentAt(a, { first: "Again", phone: again.phone });
    await w.myChild(again.person, child);
    const { id } = await prisma.familyLink.findFirstOrThrow({ where: { parentUserId: again.person.id } });
    await revokeFamilyLink(prisma, { by: "parent", linkId: id, actorUserId: again.person.id });
    check("GO3B: a parent who unlinks the child is not asked about them at once, and can undo that", (await w.asked(again.person)).length === 0 && (await phoneQuestionsForAccount(prisma, again.person.id, ON)).undoable.length === 1);
  });
}

/** D-GO3B-1, last lines: the access is the record's, wherever GO3 moves it. */
async function movedRecordCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "moved", async (w) => {
    const { a, b, atA, atB, sara } = await (async () => {
      const [a, b] = [await w.place("a"), await w.place("b")];
      const sara = await w.person("sara", { intent: "STUDENT", phone: await w.freePhone() });
      const at = (place: typeof a) => w.studentAt(place, { userId: sara.id, phone: sara.phone });
      return { a, b, atA: await at(a), atB: await at(b), sara };
    })();
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];
    const [invited, ofB, ofBoth] = [await w.person("invited", { intent: "PARENT" }), await w.person("of-b", { intent: "PARENT" }), await w.person("of-both", { intent: "PARENT" })];
    await w.accept(invited, await w.inviteFrom(sara));
    await w.accept(ofB, await w.codeFrom(b, atB, deskB));
    await w.accept(ofBoth, await w.codeFrom(a, atA, deskA));
    // B's third parent, from before the limit was 2 (BUG3): a move brings the ones there are.
    await w.letInBefore(b, atB, ofBoth);
    const separated = await w.changePhone(b, atB, await w.freePhone(), "wrongPerson", deskB);
    const { userId } = await prisma.studentProfile.findUniqueOrThrow({ where: { id: atB.id } });
    check("GO3B: B says \"Wrong person\": its record leaves Sara, and the parents B linked go with it and still see B",
      separated.ok && userId !== sara.id && sameJson(await w.placesOf(ofB), ["b"]) && sameJson(await w.placesOf(ofBoth), ["a", "b"]));
    check("GO3B: …a parent Sara invited stays Sara's: A, and no longer B's record of somebody else", sameJson(await w.placesOf(invited), ["a"]));
    check("GO3B: …and no parent is left holding a child who is nobody", (await prisma.familyLink.count({ where: { parentUserId: ofB.id, status: "ACTIVE" } })) === 1);

    // The login leaves the person: whoever could invite is gone with it.
    const unlinked = await unlinkAccount(prisma, { centerId: a.id, actorUserId: deskA.id, userId: sara.id, relation: "student" });
    const waiting = await prisma.familyInvitation.count({ where: { studentUserId: sara.id, source: "STUDENT_INVITE", status: "PENDING" } });
    const later = await w.place("later");
    await w.studentAt(later, { userId: sara.id });
    check("GO3B: a branch unlinks the login from its record: the invited parent keeps that record and gains none added later",
      unlinked.ok && waiting === 0 && sameJson(await w.placesOf(invited), ["a"]), JSON.stringify(unlinked));
  });
}

/** D-GO3B-7: the places (2 since BUG3) are counted for one record, and a waiting code takes one only where it opens. */
async function countedPlacesCases(prisma: PrismaClient, check: Check) {
  await withFamilyWorld(prisma, "places", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const sara = await w.person("sara", { intent: "STUDENT", first: "Sara" });
    const [atA, atB] = [await w.studentAt(a, { userId: sara.id, first: "Sara" }), await w.studentAt(b, { userId: sara.id, first: "Sara" })];
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];
    const parent = async (tag: string) => w.person(tag, { intent: "PARENT" });
    await w.accept(await parent("one"), await w.codeFrom(b, atB, deskB));
    await w.codeFrom(a, atA, deskA);
    const inUse = async (at: typeof a, record: typeof atA) => (await familyAccessForStudent(prisma, at.id, record.id))?.slotsUsed;
    const [usedA, usedB] = [await inUse(a, atA), await inUse(b, atB)];
    const second = await w.accept(await parent("two"), await w.codeFrom(b, atB, deskB));
    check("GO3B: a code waiting at A takes a place at A alone; B, with one parent, still has its second", usedA === 1 && usedB === 1 && second.ok, JSON.stringify([usedA, usedB, second]));

    const third = await issueBranchCode(prisma, { centerId: b.id, studentProfileId: atB.id, actorUserId: deskB.id });
    const invite = await issueStudentInvitation(prisma, { studentUserId: sara.id, declaredParentFirstName: "Declared", declaredParentLastName: "Parent", declaredParentPhone: null });
    check("GO3B: a third parent is refused at B, and so is the student's own invitation, which would open B too",
      !third.ok && third.error === "slotsFull" && !invite.ok && invite.error === "slotsFull");

    await revokeBranchCode(prisma, { centerId: a.id, studentProfileId: atA.id, actorUserId: deskA.id });
    const kid = await w.person("kid", { intent: "STUDENT", first: "Kid" });
    const [kidA, kidB] = [await w.studentAt(a, { userId: kid.id, first: "Kid" }), await w.studentAt(b, { userId: kid.id, first: "Kid" })];
    await w.inviteFrom(kid);
    check("GO3B: the student's own waiting invitation takes a place at every branch, because it opens every branch", (await inUse(a, kidA)) === 1 && (await inUse(b, kidB)) === 1);
  });
}

export async function parentBranchCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\n16. GO3B — a branch's parent link opens only that branch");
  for (const part of [waysCases, existingLinkCases, endingCases, countedPlacesCases, nothingRevealedCases, bothCases, myChildCases, movedRecordCases]) {
    // Each on its own fixtures: one that breaks does not hide the others.
    await part(prisma, check).catch((error: unknown) => check(`GO3B: ${part.name} ran to its end`, false, error instanceof Error ? (error.stack ?? error.message).slice(0, 900) : String(error)));
  }
}

// ── check:isolation ─────────────────────────────────────────────────────────

/** The five cases, and what a branch can learn about another one from its own screens. */
export async function parentIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  await proveItFirstCases(prisma, check);
  await withFamilyWorld(prisma, "trail", async (w) => {
    const [a, b] = [await w.place("a"), await w.place("b")];
    const sara = await w.person("sara", { intent: "STUDENT" });
    const [atA, atB] = [await w.studentAt(a, { userId: sara.id }), await w.studentAt(b, { userId: sara.id })];
    const [deskA, deskB] = [await w.staff(a), await w.staff(b)];
    const parent = await w.person("parent", { intent: "PARENT", phone: await w.freePhone() });
    const trail = (centerId: string) => prisma.auditLog.findMany({ where: { centerId, action: { startsWith: "family." } }, select: { action: true, after: true, entityId: true } });
    await w.accept(parent, await w.codeFrom(a, atA, deskA));
    const alone = await trail(b.id);
    await w.codeFrom(a, atA, deskA);
    const card = await familyAccessForStudent(prisma, b.id, atB.id);
    check("GO3B: B's card shows no code waiting at A, and no place it takes", card?.pendingCode === null && card.slotsUsed === 0 && card.links.length === 0);
    const crossRemove = await w.remove(b, atB, parent, deskB);
    check("GO3B: B cannot remove a parent it does not see (notFound), and learns nothing from trying", !crossRemove.ok && crossRemove.error === "notFound" && sameJson(await w.placesOf(parent), ["a"]));
    await w.saveParentPhone(b, atB, parent.phone, deskB);
    await w.remove(b, atB, parent, deskB);
    const rows = await trail(b.id);
    check("GO3B: each branch's own trail holds its own openings and closings only",
      alone.length === 0 && sameJson(rows.map((row) => row.action).sort(), ["family.link.create", "family.link.revoke"]) && rows.every((row) => (row.after as { studentProfileId?: string }).studentProfileId === atB.id) &&
        !JSON.stringify(rows).includes(a.id) && (await trail(a.id)).every((row) => !JSON.stringify(row.after).includes(atB.id)));
    const newcomer = await w.person("newcomer", { intent: "PARENT", phone: await w.freePhone() });
    await w.saveParentPhone(b, atB, newcomer.phone, deskB);
    const first = (await trail(b.id)).filter((row) => row.action === "family.link.create").map((row) => Object.keys(row.after as object).sort().join());
    check("GO3B: …and B's row reads the same for a parent another branch had linked and for a new one", first.length === 2 && first[0] === first[1]);
  });
}
