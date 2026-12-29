import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";
import { createTranslator } from "use-intl/core";

import type { AuditTranslator } from "../../lib/audit-words.ts";
import { describeAuditRows } from "../../lib/db/audit-names.ts";
import { loadAuditFeed } from "../../lib/db/audit-feed.ts";
import { writeAuditRow } from "../../lib/db/audit-row.ts";
import { answerCatalogRequest, countWaitingCatalogRequests, listAdminCatalogRequests, listCenterCatalogRequests, resendCatalogRequest, sendCatalogRequest } from "../../lib/db/catalog-requests.ts";
import { selectCatalogEntries } from "../../lib/db/catalog.ts";
import { centerExport } from "../../lib/db/center-export.ts";
import { discoverCenter, discoverCenterLocation, discoverClassById } from "../../lib/db/discover.ts";
import { listNotifications } from "../../lib/db/notifications.ts";
import { cancelOwnerChange, organizationOwnership, renewOwnerChangeLink, startOwnerChange } from "../../lib/db/owner-change.ts";
import { actorNames } from "../../lib/db/payments.ts";
import {
  CENTER_LIFECYCLE_STATES,
  currentSuspension,
  lifecycleMoveNeedsReason,
  listListedBranches,
  platformCenterList,
  recordSupportAccess,
  transitionCenterLifecycle,
  validNextLifecycleStates,
} from "../../lib/db/platform.ts";
import {
  EXPLORE_BRANCH_PAGE_SIZE,
  listPublicBranches,
  ownTeacherProfilePreview,
  publicBranchBySlug,
  publicBranchLogo,
  publicTeacherPhotoKey,
  publicTeacherProfile,
  searchPublicClasses,
} from "../../lib/db/public-catalog.ts";
import { acceptInvitationFor, issueStaffInvitation } from "../../lib/db/staff-membership.ts";
import { listBookingsForStudent } from "../../lib/db/student-portal.ts";
import { saveTeacherPublicProfile } from "../../lib/db/teacher-profiles.ts";
import { scopedData } from "../../lib/db/tenant-scope.ts";
import { LIMITS } from "../../lib/limits.ts";
import { withFamilyWorld, type FamilyWorld, type Place } from "./go3b-world.ts";
import { closeRealActions, form, realActions, signIn } from "./real-actions.ts";
import { sameJson } from "./same-json.ts";
import { readSource } from "./source.ts";

/**
 * **BUG4 — the catalog and KayEdu's admin.** Which gate runs what:
 * `check:catalog` `catalogRequestCases` (notes 17, 18); `check:permissions`
 * `ownerChangeCases` (note 20); `check:admin` `branchStateCases` (note 21) and
 * `kayEduHiddenCases` (note 24); `check:student-portal` `listingCases` (note
 * 22), `ownStudentListingCases` (D-BUG4-10) and `teacherProfileCases` (note 23); `check:isolation`
 * `auditNameIsolationCases` (note 24); `check:export` `exportHidesKayEduCase`;
 * `check:public` `listingSourceCases`. The audit sentences themselves are
 * `bug4-audit-cases.ts` (`check:audit-retention`).
 */

type Check = (name: string, passed: boolean, detail?: string) => void;

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readSource(join(ROOT, path));
/** The code alone: a rule named in a comment proves nothing. */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const texts = { en: JSON.parse(read("messages/en.json")), ar: JSON.parse(read("messages/ar.json")) };
const DAY = 86_400_000;

async function kayEduAdmin(prisma: PrismaClient, w: FamilyWorld, name = "kayedu") {
  const user = await w.person(name);
  await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true, firstName: "Kay", lastName: `Admin ${w.run}` } });
  return user;
}

/** The files of a folder that read audit rows. */
const auditReaders = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.tsx?$/.test(path) && /\bauditLogs?\b|loadAuditFeed/.test(code(path)));

const refuses = (run: Promise<unknown>) => run.then(() => false, () => true);

// ── check:permissions — note 20 ─────────────────────────────────────────────

export async function ownerChangeCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 20): a center's Owner changes only when the new one accepts\n");
  await withFamilyWorld(prisma, "owner", async (w) => {
    const admin = await kayEduAdmin(prisma, w);
    const NO_CONFIRM = { requireEmailConfirmation: false };
    let seq = 0;

    /** A center of two branches with one Owner at both, who also teaches at the first and left an invitation open. */
    const center = async () => {
      seq += 1;
      const a = await w.place(`own${seq}a`);
      const b = await w.place(`own${seq}b`, { organizationId: a.organizationId });
      const owner = await w.person(`omar${seq}`);
      for (const at of [a, b]) {
        await prisma.membership.create({ data: scopedData(at.id, { userId: owner.id, role: "OWNER", joinedAt: new Date(), firstName: "Omar", lastName: at.tag, phone: "+201200000001" }) });
      }
      const next = await w.person(`nour${seq}`);
      return { a, b, owner, next, organizationId: a.organizationId };
    };
    type Center = Awaited<ReturnType<typeof center>>;
    const start = (c: Center, more: Partial<Parameters<typeof startOwnerChange>[1]> = {}) =>
      startOwnerChange(prisma, { organizationId: c.organizationId, actorUserId: admin.id, email: c.next.email!, reason: `Sold ${w.run}`, outcome: "REMOVED", ...more });
    const accept = (who: { id: string; email: string | null }, token: string, now?: Date) =>
      acceptInvitationFor(prisma, { id: who.id, email: who.email, emailVerifiedAt: new Date() }, token, { ...NO_CONFIRM, now });
    const activeOwners = async (c: Center) =>
      (await prisma.membership.findMany({ where: { centerId: { in: [c.a.id, c.b.id] }, role: "OWNER", active: true, removedAt: null }, select: { userId: true } })).map((row) => row.userId);
    const live = (c: Center, userId: string) =>
      prisma.membership.findMany({ where: { centerId: { in: [c.a.id, c.b.id] }, userId, active: true, removedAt: null }, select: { centerId: true, role: true, branchGrants: { select: { centerId: true } } } });
    const status = async (c: Center) => (await prisma.ownerChange.findMany({ where: { organizationId: c.organizationId }, orderBy: { createdAt: "asc" } })).map((row) => row.status).join(",");

    // ── Who, and what a start changes ──
    const one = await center();
    for (const [who, actorUserId] of [["the center's own Owner", one.owner.id], ["a stranger", one.next.id], ["nobody", randomUUID()]] as const) {
      const refused = await start(one, { actorUserId });
      check(`${who} cannot start a change of Owner`, !refused.ok && refused.error === "forbidden");
    }
    const asked = await Promise.all([start(one), start(one)]);
    const started = asked.find((item) => item.ok);
    check("two starts at the same moment make one change", started !== undefined && asked.filter((item) => item.ok).length === 1 && asked.some((item) => !item.ok && item.error === "changeWaiting"), JSON.stringify(asked.map((item) => item.ok)));
    if (!started?.ok) throw new Error("fixture: no change started");
    check("starting changes nobody's access", sameJson((await activeOwners(one)).sort(), [one.owner.id, one.owner.id]) && (await live(one, one.next.id)).length === 0);
    check("the link's token is 32 random bytes", /^[\w-]{43}$/.test(started.token));
    const direct = await prisma.ownerChange.findFirstOrThrow({ where: { id: started.id } });
    const spare = await prisma.invitation.create({ data: scopedData(one.a.id, { email: "x@kayedu.test", role: "OWNER", token: randomUUID(), invitedBy: admin.id, expiresAt: new Date() }) });
    check(
      "the database holds one waiting change per center (OwnerChange_one_pending_per_organization)",
      await refuses(prisma.ownerChange.create({ data: { organizationId: one.organizationId, newOwnerEmail: direct.newOwnerEmail, invitationId: spare.id, reason: "x", createdBy: admin.id } })),
    );
    const [index] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM pg_indexes WHERE indexname = 'OwnerChange_one_pending_per_organization' AND indexdef LIKE '%PENDING%'`;
    check("…by a partial unique index that is still there", Number(index.n) === 1);
    const already = await start(one, { email: one.owner.email! });
    check("one change waits at a time, whoever it names", !already.ok && already.error === "changeWaiting");

    // ── The branch never sees the link ──
    await prisma.$transaction((tx) => issueStaffInvitation(tx, { centerId: one.a.id, email: one.next.email!, role: "OWNER", invitedBy: one.owner.id }));
    const invitation = await prisma.invitation.findFirstOrThrow({ where: { ownerChange: { id: started.id } } });
    check("a branch inviting the same person does not close KayEdu's link", invitation.status === "PENDING");
    const scoped = code("lib/db/scoped.ts");
    const invitations = scoped.slice(scoped.indexOf("invitations: {"), scoped.indexOf("teachers: {"));
    check(
      "every read and write a branch makes on an invitation leaves KayEdu's out",
      // `create` has no where; the pending list's is `staffInvitationFilter`.
      invitations.split("prisma.invitation.").slice(1).every((call) => /^create\(|BRANCH_INVITATION|staffInvitationFilter\(/.test(call)) && /\.\.\.BRANCH_INVITATION/.test(code("lib/db/staff-filter.ts")),
    );

    // ── Accepting ──
    const stranger = await accept(one.owner, started.token);
    check("only the invited email may accept", !stranger.ok && stranger.error === "inviteEmailMismatch" && (await status(one)) === "PENDING");
    let least = Number.POSITIVE_INFINITY;
    let watching = true;
    const watch = (async () => {
      while (watching) least = Math.min(least, (await activeOwners(one)).length);
    })();
    const twice = await Promise.all([accept(one.next, started.token), accept(one.next, started.token), accept(one.next, started.token)]);
    watching = false;
    await watch;
    check("a link accepted three times at the same moment works once", twice.filter((item) => item.ok).length === 1, JSON.stringify(twice));
    check("the center was never without an Owner, not for a moment", least >= 1, String(least));
    check("the new Owner is one, and the Owner before is gone from both branches", sameJson(await activeOwners(one), [one.next.id]) && (await live(one, one.owner.id)).length === 0 && (await status(one)) === "ACCEPTED");
    const again = await accept(one.next, started.token);
    check("…and a used link says so", !again.ok && again.error === "inviteAlreadyAccepted");
    const rows = await prisma.auditLog.findMany({ where: { OR: [{ entityId: one.organizationId }, { centerId: { in: [one.a.id, one.b.id] } }] } });
    check("one accept is on record", rows.filter((row) => row.action === "platform.organization.owner.accept").length === 1);
    const stored = JSON.stringify(rows.map((row) => [row.before, row.after]));
    check("no audit row holds the email, the reason or a name (D-20)", !stored.includes(one.next.email!) && !stored.includes("Sold") && !stored.includes("Omar"));
    check("starting and accepting are KayEdu's own rows, at no branch", rows.filter((row) => row.action.startsWith("platform.organization.owner.")).every((row) => row.centerId === null));
    const kept = await prisma.ownerChange.findUniqueOrThrow({ where: { id: started.id } });
    check("the record keeps the email, the reason, and who accepted", kept.newOwnerEmail === one.next.email && kept.reason === `Sold ${w.run}` && kept.acceptedBy === one.next.id && kept.acceptedAt !== null);
    const [omar, nour] = await Promise.all([one.owner.id, one.next.id].map((id) => prisma.user.findUniqueOrThrow({ where: { id } })));
    check("the Owner before is signed out everywhere; the new one is not", omar.sessionCutoffAt !== null && nour.sessionCutoffAt === null);
    const told = await prisma.notification.findMany({ where: { userId: one.owner.id } });
    check("…and is told who the new Owner is, and that their access changed", told.filter((row) => row.kind === "OWNER_CHANGED").length === 1 && told.some((row) => row.kind === "ACCESS_CHANGED"), told.map((row) => row.kind).join(", "));
    const reach = { relationCenterIds: [], platformAdmin: false } as never;
    check("…which they still see with no place left at the center", (await listNotifications(prisma, one.owner.id, reach, { skip: 0, take: 50 })).rows.some((row) => row.kind === "OWNER_CHANGED"));

    // ── The other two choices ──
    const stays = await center();
    const staysStart = await start(stays, { outcome: "STAYS_OWNER" });
    if (!staysStart.ok) throw new Error(`fixture: ${staysStart.error}`);
    check("stays an Owner too: both are Owners, nobody is signed out", (await accept(stays.next, staysStart.token)).ok && new Set(await activeOwners(stays)).size === 2 && (await prisma.user.findUniqueOrThrow({ where: { id: stays.owner.id } })).sessionCutoffAt === null);

    const other = await center();
    const foreign = await w.place("own-foreign");
    await prisma.membership.create({ data: scopedData(other.a.id, { userId: other.owner.id, role: "TEACHER", joinedAt: new Date() }) });
    await prisma.$transaction((tx) => issueStaffInvitation(tx, { centerId: other.a.id, email: `${w.run}-late@kayedu.test`, role: "OWNER", invitedBy: other.owner.id }));
    for (const [why, more, error] of [
      ["no choice for the Owner now", { outcome: null }, "pickOutcome"],
      ["another role, and no role", { outcome: "OTHER_ROLE" as const, role: null, centerIds: [other.a.id] }, "pickRole"],
      ["another role at no branch of this center", { outcome: "OTHER_ROLE" as const, role: "MANAGER" as const, centerIds: [foreign.id] }, "pickBranch"],
      ["somebody who is an Owner already", { email: other.owner.email!.toUpperCase() }, "alreadyOwner"],
      ["an Owner of another center", { currentOwnerUserId: one.next.id }, "ownerGone"],
    ] as const) {
      const refused = await start(other, more);
      check(`refused: ${why}`, !refused.ok && refused.error === error, JSON.stringify(refused));
    }
    const otherStart = await start(other, { outcome: "OTHER_ROLE", role: "MANAGER", centerIds: [other.a.id, other.b.id, foreign.id] });
    if (!otherStart.ok) throw new Error(`fixture: ${otherStart.error}`);
    await accept(other.next, otherStart.token);
    const manager = (await live(other, other.owner.id)).filter((row) => row.role !== "TEACHER");
    check(
      "stays with another role: one Manager's place reaching both chosen branches, nothing at another center",
      manager.length === 1 && manager[0].role === "MANAGER" && manager[0].centerId === other.a.id && sameJson(manager[0].branchGrants.map((grant) => grant.centerId), [other.b.id]),
      JSON.stringify(manager),
    );
    check("…what they teach is untouched", (await live(other, other.owner.id)).some((row) => row.role === "TEACHER"));
    check("…and the Owner invitations they sent stop", (await prisma.invitation.count({ where: { invitedBy: other.owner.id, status: "PENDING" } })) === 0);
    const elsewhere = await center();
    const elsewhereStart = await start(elsewhere, { outcome: "OTHER_ROLE", role: "ACCOUNTANT", centerIds: [elsewhere.b.id] });
    if (!elsewhereStart.ok) throw new Error(`fixture: ${elsewhereStart.error}`);
    await accept(elsewhere.next, elsewhereStart.token);
    const accountant = await live(elsewhere, elsewhere.owner.id);
    check("another role at one branch only: that branch, and no longer the other", accountant.length === 1 && accountant[0].centerId === elsewhere.b.id && accountant[0].role === "ACCOUNTANT" && accountant[0].branchGrants.length === 0);

    // ── Cancel, a new link, a link that ran out ──
    const cancelled = await center();
    const first = await start(cancelled);
    if (!first.ok) throw new Error(`fixture: ${first.error}`);
    const change = { organizationId: cancelled.organizationId, ownerChangeId: first.id };
    for (const [what, run] of [["renew", renewOwnerChangeLink], ["cancel", cancelOwnerChange]] as const) {
      const refused = await run(prisma, { ...change, actorUserId: cancelled.owner.id });
      check(`only KayEdu may ${what} it`, !refused.ok && refused.error === "forbidden");
    }
    const renewed = await renewOwnerChangeLink(prisma, { ...change, actorUserId: admin.id });
    const old = await accept(cancelled.next, first.token);
    check("a new link stops the old one", renewed.ok && renewed.token !== first.token && !old.ok && old.error === "inviteNotFound");
    if (!renewed.ok) throw new Error("fixture: no new link");
    const late = await accept(cancelled.next, renewed.token, new Date(Date.now() + 8 * DAY));
    check("a link that ran out changes nothing, and KayEdu sees it needs a new one", !late.ok && late.error === "inviteExpired" && sameJson((await activeOwners(cancelled)).sort(), [cancelled.owner.id, cancelled.owner.id]) && (await organizationOwnership(prisma, { organizationId: cancelled.organizationId, actorUserId: admin.id }))?.pending?.link === "expired");
    const wrongPlace = await cancelOwnerChange(prisma, { ...change, organizationId: other.organizationId, actorUserId: admin.id });
    check("a change is cancelled only on its own center's page", !wrongPlace.ok && wrongPlace.error === "changeGone");
    const third = await renewOwnerChangeLink(prisma, { ...change, actorUserId: admin.id });
    const ended = await cancelOwnerChange(prisma, { ...change, actorUserId: admin.id });
    const dead = third.ok ? await accept(cancelled.next, third.token) : null;
    check("after a cancel the link is dead and the Owner stays", ended.ok && dead !== null && !dead.ok && dead.error === "inviteNotFound" && (await live(cancelled, cancelled.next.id)).length === 0 && (await activeOwners(cancelled)).length === 2);
    check("…with the invitation itself closed, so its page says so", (await prisma.invitation.findFirstOrThrow({ where: { ownerChange: { id: first.id } } })).status === "REVOKED");
    const endedTwice = await cancelOwnerChange(prisma, { ...change, actorUserId: admin.id });
    check("…and it cannot be cancelled twice", !endedTwice.ok && endedTwice.error === "changeGone");

    // ── Accept and cancel at the same moment ──
    const outcomes: string[] = [];
    for (let round = 0; round < 6; round += 1) {
      const c = await center();
      const begun = await start(c);
      if (!begun.ok) throw new Error(`fixture: ${begun.error}`);
      const cancel = () => cancelOwnerChange(prisma, { organizationId: c.organizationId, ownerChangeId: begun.id, actorUserId: admin.id });
      const [x, y] = round % 2 === 0 ? await Promise.all([accept(c.next, begun.token), cancel()]) : (await Promise.all([cancel(), accept(c.next, begun.token)])).reverse();
      const owners = new Set(await activeOwners(c));
      const state = await status(c);
      const whole = x.ok ? state === "ACCEPTED" && sameJson([...owners], [c.next.id]) : state === "CANCELLED" && sameJson([...owners], [c.owner.id]);
      outcomes.push(x.ok !== y.ok && whole ? "ok" : `${round}: accept ${x.ok}, cancel ${y.ok}, ${state}`);
    }
    check("an accept and a cancel at the same moment: one of them wins, wholly (6 rounds)", outcomes.every((item) => item === "ok"), outcomes.join("; "));

    // ── A first Owner who never came ──
    const fresh = await w.place("own-fresh");
    const founder = await w.person("founder");
    const firstLink = await prisma.$transaction((tx) => issueStaffInvitation(tx, { centerId: fresh.id, email: founder.email!, role: "OWNER", invitedBy: admin.id }));
    const newcomer = await w.person("newcomer");
    const seen = await organizationOwnership(prisma, { organizationId: fresh.organizationId, actorUserId: admin.id });
    check("a center whose first Owner never accepted says who was invited", seen?.owners.length === 0 && seen.founder?.email === founder.email);
    const replaced = await startOwnerChange(prisma, { organizationId: fresh.organizationId, actorUserId: admin.id, email: newcomer.email!, reason: "Wrong person" });
    const founderLate = await accept(founder, firstLink.token);
    check("the new link replaces the first Owner's", replaced.ok && !founderLate.ok && founderLate.error === "inviteNotFound");
    check("…and its person becomes the Owner", replaced.ok && (await accept(newcomer, replaced.token)).ok && (await prisma.membership.count({ where: { centerId: fresh.id, userId: newcomer.id, role: "OWNER", active: true } })) === 1);
    const workspace = await w.place("own-ws", { workspace: true });
    const refusedWorkspace = await startOwnerChange(prisma, { organizationId: workspace.organizationId, actorUserId: admin.id, email: newcomer.email!, reason: "x" });
    check("a teacher's private workspace has no Owner to change", !refusedWorkspace.ok && refusedWorkspace.error === "organizationNotFound");
    check("the owner page reads nothing for anyone but KayEdu", (await organizationOwnership(prisma, { organizationId: one.organizationId, actorUserId: one.next.id })) === null);

    // ── The branch reads KayEdu, never a person ──
    const feed = await loadAuditFeed(prisma, one.a.id, "all", { take: 100, skip: 0 });
    const removal = feed.entries.find((entry) => entry.action === "membership.remove");
    check("the branch's trail says KayEdu removed the Owner before, not which person there", removal !== undefined && removal.byKayEdu && removal.actorName === null);

    const actions = code("app/[locale]/(admin)/admin/organizations/actions.ts");
    check("each owner action asks requirePlatformAdmin first", ["startOwnerChangeAction", "renewOwnerChangeLinkAction", "cancelOwnerChangeAction"].every((name) => /^[^;]*\{\s*const admin = await requirePlatformAdmin\(\)/.test(actions.slice(actions.indexOf(`export async function ${name}(`)))));
  });
}

// ── check:catalog — notes 17 and 18 ─────────────────────────────────────────

export async function catalogRequestCases(prisma: PrismaClient, check: Check): Promise<void> {
  const grades: string[] = [];
  try {
    await withFamilyWorld(prisma, "catreq", async (w) => {
      console.log("\nBUG4 (note 17): several catalog entries at once\n");
      const [here, there] = [await w.place("cr-a"), await w.place("cr-b")];
      const grade = async (name: string, active = true) => {
        const row = await prisma.catalogGrade.create({ data: { nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name} ع`, active } });
        grades.push(row.id);
        return row.id;
      };
      const [g1, g2, g3, off] = [await grade("G1"), await grade("G2"), await grade("G3"), await grade("Off", false)];
      await selectCatalogEntries(prisma, here.id, "GRADE", [g1]);
      const mixed = await selectCatalogEntries(prisma, here.id, "GRADE", [g1, g2, off, randomUUID(), g3, g2]);
      const picked = async (centerId: string) => (await prisma.centerCatalogSelection.findMany({ where: { centerId }, select: { gradeId: true } })).map((row) => row.gradeId).sort();
      check("a bad entry does not lose the others: 2 added, 1 already there, 2 not offered", sameJson(mixed, { added: 2, already: 1, missing: 2 }), JSON.stringify(mixed));
      check("…and exactly the good ones are picked, once each", sameJson(await picked(here.id), [g1, g2, g3].sort()));
      check("…at this branch only", (await picked(there.id)).length === 0);
      const race = await Promise.all([1, 2, 3].map(() => selectCatalogEntries(prisma, there.id, "GRADE", [g1, g2])));
      check("the same list sent three times at once picks each entry once", race.reduce((sum, item) => sum + item.added, 0) === 2 && (await picked(there.id)).length === 2, JSON.stringify(race));

      console.log("\nBUG4 (note 18): a branch asks KayEdu for a missing entry\n");
      const admin = await kayEduAdmin(prisma, w);
      const second = await kayEduAdmin(prisma, w, "kayedu-two");
      const [owner, manager, desk] = [await w.staff(here, "OWNER"), await w.staff(here, "MANAGER"), await w.person("desk")];
      const draft = (name: string, reason = "We teach it") => ({ kind: "SUBJECT" as const, nameEn: `${w.run} ${name}`, nameAr: `${w.run} ${name} ع`, reason });
      const send = (at: Place, name: string, more: object = {}, limit?: number) => sendCatalogRequest(prisma, { centerId: at.id, actorUserId: manager.id, draft: { ...draft(name), ...more }, limit });
      for (const [why, more, error] of [
        ["no English name", { nameEn: " " }, "nameEnRequired"],
        ["no Arabic name", { nameAr: "" }, "nameArRequired"],
        ["no reason", { reason: "  " }, "reasonRequired"],
        ["a reason over 500 letters", { reason: "x".repeat(501) }, "tooLong"],
        ["a name already in the catalog", { kind: "GRADE", nameEn: `  ${w.run}   g1 ` }, "alreadyInCatalog"],
      ] as const) {
        const refused = await send(here, "Robotics", more);
        check(`refused beside its field: ${why}`, !refused.ok && refused.error === error, JSON.stringify(refused));
      }
      const before = { catalog: await prisma.catalogSubject.count(), picks: await prisma.centerCatalogSelection.count({ where: { centerId: here.id } }) };
      const sent = await sendCatalogRequest(prisma, { centerId: here.id, actorUserId: desk.id, draft: draft("Robotics") });
      if (!sent.ok) throw new Error(`fixture: ${sent.error}`);
      const twice = await send(here, "robotics");
      check("the same name is not asked twice by one branch", !twice.ok && twice.error === "alreadyAsked");
      const sameElsewhere = await send(there, "Robotics");
      check("…while another branch may ask for it, and is told nothing of the first", sameElsewhere.ok);
      const adminNotices = await prisma.notification.count({ where: { userId: { in: [admin.id, second.id] }, kind: "CATALOG_REQUEST_SENT", centerId: here.id } });
      check("every KayEdu admin is told", adminNotices === 2, String(adminNotices));

      const answer = (answerKind: "ADDED" | "REJECTED" | "CHANGES_ASKED", message: string | null, actorUserId = admin.id, requestId = sent.id) => answerCatalogRequest(prisma, { actorUserId, requestId, answer: answerKind, message });
      for (const [why, run, error] of [
        ["the branch's Owner answers", answer("ADDED", null, owner.id), "forbidden"],
        ["a rejection with no message", answer("REJECTED", " "), "messageRequired"],
        ["asking for changes with no message", answer("CHANGES_ASKED", null), "messageRequired"],
        ["a request that is not there", answer("ADDED", null, admin.id, randomUUID()), "notFound"],
      ] as const) {
        const refused = await run;
        check(`refused: ${why}`, !refused.ok && refused.error === error, JSON.stringify(refused));
      }
      const resend = (at: Place, name: string, requestId = sent.id) => resendCatalogRequest(prisma, { centerId: at.id, actorUserId: manager.id, requestId, draft: draft(name, "Clearer now") });
      const early = await resend(here, "Robotics 2");
      check("a request that waits for KayEdu is not edited by the branch", !early.ok && early.error === "notWaiting");
      check("KayEdu asks for changes", (await answer("CHANGES_ASKED", "Which grade?")).ok);
      const foreign = await resend(there, "Robotics 2");
      check("another branch cannot send it again: to it, there is no such request", !foreign.ok && foreign.error === "notFound");
      check("the branch edits it and sends it again", (await resend(here, "Robotics 2")).ok);
      const both = await Promise.all([answer("ADDED", "Done"), answer("REJECTED", "No", second.id)]);
      check("two admins answering at the same moment: the first answer stands", both.filter((item) => item.ok).length === 1 && both.some((item) => !item.ok && item.error === "alreadyAnswered"), JSON.stringify(both));
      const closed = (await listCenterCatalogRequests(prisma, here.id)).closed.find((row) => row.id === sent.id);
      check(
        "the whole exchange stays on the request, in order, with what was asked each time",
        closed !== undefined && sameJson(closed.entries.slice(0, 3).map((entry) => [entry.step, entry.message, entry.nameEn]), [["SENT", "We teach it", `${w.run} Robotics`], ["CHANGES_ASKED", "Which grade?", null], ["RESENT", "Clearer now", `${w.run} Robotics 2`]]) && closed.entries.length === 4 && closed.nameEn === `${w.run} Robotics 2`,
        JSON.stringify(closed?.entries.map((entry) => entry.step)),
      );
      check("a branch reads no name of who answered at KayEdu, or who asked", !/actorUserId|requestedBy/.test(JSON.stringify(closed)));
      const answered = await answer("CHANGES_ASKED", "Again?");
      check("an answered request is closed", !answered.ok && answered.error === "alreadyAnswered");
      const branchNotices = async (userId: string) => (await prisma.notification.findMany({ where: { userId, centerId: here.id, kind: { in: ["CATALOG_REQUEST_ADDED", "CATALOG_REQUEST_REJECTED", "CATALOG_REQUEST_CHANGES"] } } })).length;
      check("the Owner, the Manager and whoever sent it hear both answers", sameJson(await Promise.all([owner.id, manager.id, desk.id].map(branchNotices)), [2, 2, 2]));
      check(
        "asking and answering add nothing to the catalog and pick nothing",
        (await prisma.catalogSubject.count()) === before.catalog && (await prisma.centerCatalogSelection.count({ where: { centerId: here.id } })) === before.picks,
      );
      const entry = await prisma.catalogRequestEntry.findFirstOrThrow({ where: { requestId: sent.id } });
      check("the database refuses to edit or delete a line of the exchange", (await refuses(prisma.catalogRequestEntry.update({ where: { id: entry.id }, data: { message: "x" } }))) && (await refuses(prisma.catalogRequestEntry.delete({ where: { id: entry.id } }))));
      check("…or to add one to a closed request", await refuses(prisma.catalogRequestEntry.create({ data: { centerId: here.id, requestId: sent.id, step: "REJECTED", message: "late", actorUserId: admin.id } })));
      const audited = await prisma.auditLog.findMany({ where: { entityId: sent.id } });
      check("each step is audited with ids, the list and the state only (D-20)", audited.length === 4 && !/Robotics|teach|Which|Clearer|Done|No\b/.test(JSON.stringify(audited.map((row) => [row.before, row.after]))), String(audited.length));

      const limit = LIMITS.openCatalogRequests.default;
      const many = await Promise.all(Array.from({ length: limit + 3 }, (_, index) => send(here, `Topic ${index}`)));
      const open = (await listCenterCatalogRequests(prisma, here.id)).open;
      check("at most 10 wait at one branch, even when 13 are sent at once", limit === 10 && open.length === 10 && many.filter((item) => !item.ok && item.error === "tooManyOpen").length === 3, `${open.length}`);
      check("the limit is each branch's own", (await send(there, "Topic 1")).ok);
      check("a branch lists its own requests only", (await listCenterCatalogRequests(prisma, there.id)).open.every((row) => !open.some((mine) => mine.id === row.id)));
      await answer("REJECTED", "Not one we add", admin.id, open[0].id);
      check("an answer frees a place", (await send(here, "Topic free")).ok);

      const listed = await listAdminCatalogRequests(prisma, { actorUserId: admin.id, state: "waiting", page: 1 });
      check("KayEdu's count is what waits for it", listed.counts.waiting === (await countWaitingCatalogRequests(prisma)) && listed.counts.waiting >= 12);
      check("KayEdu's list is empty for anyone else", (await listAdminCatalogRequests(prisma, { actorUserId: owner.id, state: "waiting", page: 1 })).total === 0);
    });
  } finally {
    await prisma.catalogGrade.deleteMany({ where: { id: { in: grades } } });
  }
}

// ── check:admin — note 21 ───────────────────────────────────────────────────

export async function branchStateCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 21): suspending a branch and bringing it back\n");
  await withFamilyWorld(prisma, "state", async (w) => {
    const admin = await kayEduAdmin(prisma, w);
    const branch = await w.place("st-a");
    const move = (to: "ACTIVE" | "SUSPENDED" | "GRACE" | "ARCHIVED", reason: string | null) => transitionCenterLifecycle(prisma, branch.id, to, { actorUserId: admin.id, reason });
    const state = async () => (await prisma.center.findUniqueOrThrow({ where: { id: branch.id } })).lifecycleState;
    for (const [why, to] of [["suspend", "SUSPENDED"]] as const) {
      const refused = await move(to, null);
      check(`${why} asks for a reason`, !refused.ok && refused.error === "reasonRequired" && (await state()) === "ACTIVE");
    }
    const both = await Promise.all([move("SUSPENDED", "Unpaid"), move("SUSPENDED", "Unpaid too")]);
    check("two admins suspending at the same moment suspend it once", both.filter((item) => item.ok).length === 1 && (await state()) === "SUSPENDED" && (await prisma.centerLifecycleChange.count({ where: { centerId: branch.id } })) === 1);
    const now = await currentSuspension(prisma, { id: branch.id, lifecycleState: "SUSPENDED" });
    check("the page says why it is suspended", now?.reason?.startsWith("Unpaid") === true && now.actor !== null);
    const audited = await prisma.auditLog.findMany({ where: { centerId: branch.id, action: "platform.center.lifecycle.transition" } });
    check("the audit row holds the two states, never the reason (D-20)", audited.length === 1 && !JSON.stringify([audited[0].before, audited[0].after]).includes("Unpaid"));
    const change = await prisma.centerLifecycleChange.findFirstOrThrow({ where: { centerId: branch.id } });
    check("the record of it cannot be edited or deleted", (await refuses(prisma.centerLifecycleChange.update({ where: { id: change.id }, data: { reason: "x" } }))) && (await refuses(prisma.centerLifecycleChange.delete({ where: { id: change.id } }))));
    const silent = await move("ACTIVE", null);
    check("bringing it back asks for a reason too, then works", !silent.ok && silent.error === "reasonRequired" && (await move("ACTIVE", "Paid")).ok && (await state()) === "ACTIVE");

    check(
      "every open state can be suspended, and a suspended one brought back",
      CENTER_LIFECYCLE_STATES.filter((from) => from !== "SUSPENDED" && from !== "ARCHIVED").every((from) => validNextLifecycleStates(from).includes("SUSPENDED")) && validNextLifecycleStates("SUSPENDED").includes("ACTIVE"),
    );
    check("only suspending and bringing back need a reason", lifecycleMoveNeedsReason("GRACE", "SUSPENDED") && lifecycleMoveNeedsReason("SUSPENDED", "ACTIVE") && !lifecycleMoveNeedsReason("ONBOARDING", "ACTIVE") && !lifecycleMoveNeedsReason("SUSPENDED", "ARCHIVED"));
    check("the list of branches says each one's state", (await platformCenterList(prisma)).find((row) => row.id === branch.id)?.lifecycleState === "ACTIVE");

    const card = code("app/[locale]/(admin)/admin/centers/branch-state-card.tsx");
    check("the page has a Suspend and a Reactivate button, each with a reason and what stops", card.includes("t(`${move}.button`)") && card.includes("t(`${move}.effects.${effect}`)") && /name="reason"/.test(card) && [texts.en, texts.ar].every((all) => ["suspend", "reactivate"].every((move) => Object.keys(all.AdminCenters.state[move].effects).length >= 3)));
    const list = code("app/[locale]/(admin)/admin/centers/page.tsx");
    check("the list filters by every state", /\[null, \.\.\.CENTER_LIFECYCLE_STATES\]/.test(list) && /center\.lifecycleState === stateFilter/.test(list));
  });
}

// ── check:admin — note 24, what a branch never sees ─────────────────────────

const translate = (locale: "en" | "ar") => createTranslator({ locale, messages: texts[locale], onError: () => {}, getMessageFallback: ({ key }) => `!${key}` }) as unknown as AuditTranslator;

export async function kayEduHiddenCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 24): a branch never sees that KayEdu came in\n");
  await withFamilyWorld(prisma, "hidden", async (w) => {
    const admin = await kayEduAdmin(prisma, w);
    const branch = await w.place("hid-a");
    const owner = await w.staff(branch, "OWNER");
    const notices = () => prisma.notification.count({ where: { centerId: branch.id } });
    const before = await notices();
    await recordSupportAccess(prisma, { centerId: branch.id, actorUserId: admin.id });
    const support = await prisma.supportSession.create({ data: { centerId: branch.id, adminUserId: admin.id, reason: "Gate", endsAt: new Date(Date.now() + 3_600_000) } });
    // Every row KayEdu's coming in can leave at the branch: the page opened, support mode, and a write made inside it.
    for (const action of ["platform.support.start", "platform.support.end", "platform.workspace.view", "room.update"]) {
      await writeAuditRow(prisma, { centerId: branch.id, actorUserId: admin.id, action, entityType: "Center", entityId: branch.id, after: { active: true } });
    }
    await prisma.supportSession.delete({ where: { id: support.id } });
    const own = await writeAuditRow(prisma, { centerId: branch.id, actorUserId: owner.id, action: "room.create", entityType: "Room", entityId: randomUUID() });
    const all = await prisma.auditLog.findMany({ where: { centerId: branch.id } });
    const feed = await loadAuditFeed(prisma, branch.id, "all", { take: 200, skip: 0 });
    check("KayEdu's six rows are stored; the branch's trail and its count hold its own row only", all.length === 6 && feed.total === 1 && sameJson(feed.entries.map((entry) => entry.id), [own.id]), `${all.length}, ${feed.entries.map((entry) => entry.action).join(", ")}`);
    const filtered = await Promise.all((["all", "permissions", "other"] as const).map((filter) => loadAuditFeed(prisma, branch.id, filter as never, { take: 50, skip: 0 }, { personId: admin.id }).catch(() => ({ entries: [], total: 0 }))));
    check("…and no filter, category or person brings one back", filtered.every((item) => item.total === 0));
    check("the coming in tells nobody at the branch", (await notices()) === before);

    // What KayEdu decides about the branch is shown as KayEdu's.
    await transitionCenterLifecycle(prisma, branch.id, "SUSPENDED", { actorUserId: admin.id, reason: "Gate" });
    const after = await loadAuditFeed(prisma, branch.id, "all", { take: 200, skip: 0 });
    const suspended = after.entries.find((entry) => entry.action === "platform.center.lifecycle.transition");
    check("KayEdu's own decision about the branch is shown, as KayEdu's and nobody's", suspended?.byKayEdu === true && suspended.actorName === null && !JSON.stringify(after.entries).includes("Admin "));
    check("a KayEdu admin is named to no branch they have no place at", (await actorNames(prisma, branch.id, [admin.id, owner.id])).has(owner.id) && !(await actorNames(prisma, branch.id, [admin.id])).has(admin.id));
    const described = await describeAuditRows(prisma, [{ id: "x", action: "user.sessions.cutoff", entityType: "User", entityId: admin.id, before: null, after: {} }], { centerId: branch.id, locale: "en", timeZone: "UTC", can: () => true }, translate("en"));
    check("…nor inside a sentence", described.get("x")?.record?.label === "KayEdu");

    // No other branch page reads the audit log.
    const readers = ["app/[locale]/(center)", "app/[locale]/(teacher)", "components"].flatMap((folder) => auditReaders(folder));
    check("the Audit trail is the only branch page that reads the audit log", sameJson(readers, ["app/[locale]/(center)/audit/page.tsx"]), readers.join(", "));
    check("the trail a branch reads is one filter, in both of its readers", /BRANCH_TRAIL_WHERE/.test(code("lib/db/audit-feed.ts")) && /BRANCH_TRAIL_WHERE/.test(code("lib/db/scoped.ts")));
  });
}

// ── check:isolation — note 24, names stay inside the branch ─────────────────

export async function auditNameIsolationCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 24): a sentence names this branch's records only\n");
  await withFamilyWorld(prisma, "names", async (w) => {
    const [a, b] = [await w.place("nm-a"), await w.place("nm-b")];
    const mine = await w.studentAt(a, { first: "Mine" });
    const theirs = await w.studentAt(b, { first: "Theirs" });
    const { sessionId, classGroupId } = await w.history(b, theirs);
    const here = await w.history(a, mine);
    const room = await prisma.room.create({ data: scopedData(b.id, { name: `${w.run} secret room` }) });
    const row = (id: string, action: string, entityType: string, entityId: string, after: Record<string, unknown> | null = null) => ({ id, action, entityType, entityId, before: null, after });
    const rows = [
      row("student", "student.create", "StudentProfile", theirs.id, { studentCode: "1" }),
      row("class", "classGroup.deactivate", "ClassGroup", classGroupId),
      row("session", "session.cancel", "Session", sessionId),
      row("room", "room.activate", "Room", room.id),
      row("enrol", "enrollment.remove", "Enrollment", randomUUID(), { classGroupId, studentProfileId: theirs.id }),
      row("mine", "enrollment.remove", "Enrollment", randomUUID(), { classGroupId: here.classGroupId, studentProfileId: mine.id }),
    ];
    const describe = (centerId: string | null, can: (permission: string) => boolean = () => true, locale: "en" | "ar" = "en") => describeAuditRows(prisma, rows, { centerId, locale, timeZone: "UTC", can }, translate(locale));
    const told = JSON.stringify([...(await describe(a.id))].filter(([id]) => id !== "mine"));
    check("a row naming another branch's student, class, session or room says only that it is gone", !/Theirs|secret room|nm-b/.test(told) && (told.match(/\(deleted/g)?.length ?? 0) >= 5, told.slice(0, 400));
    const own = (await describe(a.id)).get("mine");
    check("its own are named, with a link to the class", own?.values.student?.includes("Mine") === true && own.record?.href === `/classes/${here.classGroupId}`, JSON.stringify(own));
    check("the link is left out for a reader who may not open the page", (await describe(a.id, () => false)).get("mine")?.record?.href === null);
    check("KayEdu's own pages name both", JSON.stringify([...(await describe(null))]).includes("Theirs"));
  });
}

// ── check:student-portal — note 22 ──────────────────────────────────────────

export async function listingCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 22): one rule for Explore and Discover\n");
  await withFamilyWorld(prisma, "listing", async (w) => {
    const STATES = ["ONBOARDING", "ACTIVE", "GRACE", "SUSPENDED", "ARCHIVED"] as const;
    const branches: { id: string; slug: string; shown: boolean; what: string }[] = [];
    for (const lifecycleState of STATES) for (const listed of [true, false]) {
      const at = await w.place(`${lifecycleState.toLowerCase()}-${listed ? "on" : "off"}`);
      const row = await prisma.center.update({
        where: { id: at.id },
        data: { lifecycleState, logoPath: `${at.id}/logo.v1.png`, settings: { create: { publicListing: listed, address: at.name } } },
      });
      branches.push({ id: at.id, slug: row.slug, shown: listed && ["ONBOARDING", "ACTIVE", "GRACE"].includes(lifecycleState), what: at.tag });
    }
    const guest = async () => {
      const slugs = new Set<string>();
      for (let page = 1; ; page += 1) {
        const { branches: rows, total } = await listPublicBranches(prisma, page);
        rows.forEach((row) => slugs.add(row.slug));
        if (page * EXPLORE_BRANCH_PAGE_SIZE >= total) return slugs;
      }
    };
    const explore = await guest();
    const discover = new Set((await listListedBranches(prisma)).map((row) => row.id));
    const wrong: string[] = [];
    for (const branch of branches) {
      const answers = {
        "Explore's list": explore.has(branch.slug),
        "Explore's page": (await publicBranchBySlug(prisma, branch.slug)) !== null,
        "Explore's logo": (await publicBranchLogo(prisma, branch.id)) !== null,
        "Discover's list": discover.has(branch.id),
        "Discover's page": (await discoverCenter(prisma, branch.id)) !== null,
        "Discover's location": (await discoverCenterLocation(prisma, branch.id)).address !== null,
      };
      for (const [where, shown] of Object.entries(answers)) if (shown !== branch.shown) wrong.push(`${branch.what}: ${where}`);
    }
    check("a branch is shown when its listing is on and it is ONBOARDING, ACTIVE or GRACE — the same six answers for a guest and a student", wrong.length === 0, wrong.join("; "));
    check("the two lists hold the same branches", explore.size === discover.size, `${explore.size}, ${discover.size}`);

    // A branch as KayEdu makes it: ONBOARDING, listed by default.
    const fresh = await w.place("fresh");
    await prisma.center.update({ where: { id: fresh.id }, data: { lifecycleState: "ONBOARDING", settings: { create: {} } } });
    const slug = (await prisma.center.findUniqueOrThrow({ where: { id: fresh.id } })).slug;
    check("a new branch is on Explore from its first minute", (await publicBranchBySlug(prisma, slug)) !== null);
    const student = await w.studentAt(fresh);
    const { classGroupId } = await w.history(fresh, student);
    const found = async () => (await searchPublicClasses(prisma, new Date(), { branch: slug })).some((row) => row.id === classGroupId);
    check("…and so are its classes", await found());
    // My requests: "Book again" opens the class in Discover.
    const booked = await prisma.session.findFirstOrThrow({ where: { centerId: fresh.id, classGroupId }, select: { id: true } });
    // Someone who has a booking there and no student record yet (a request still waiting).
    const asker = await w.person("asker");
    for (const studentId of [asker.id, student.userId]) await prisma.sessionBooking.create({ data: scopedData(fresh.id, { sessionId: booked.id, studentId, status: "CONFIRMED" }) });
    const bookAgain = async (userId = asker.id) => (await listBookingsForStudent(prisma, userId)).map((row) => row.listed).join();
    check("…and a booking there says its class can be opened", (await bookAgain()) === "true");
    await prisma.centerSettings.update({ where: { centerId: fresh.id }, data: { publicListing: false } });
    check("turning the listing off takes both away at once", (await publicBranchBySlug(prisma, slug)) === null && !(await found()));
    check("…and My requests offers no link that leads nowhere", (await bookAgain()) === "false");
    check("…while the branch's own student still has theirs", (await bookAgain(student.userId)) === "true");
  });
}

/**
 * D-BUG4-10: a branch with its listing off is still on Discover for its own
 * students — whoever has an active record there — and for nobody else. Asked of
 * what each student page reads, and of the two actions a page posts to.
 */
export async function ownStudentListingCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (D-BUG4-10): an unlisted branch and its own students\n");
  await withFamilyWorld(prisma, "own", async (w) => {
    const now = new Date();
    const home = await w.place("own-home");
    const other = await w.place("own-other");
    await prisma.center.update({ where: { id: home.id }, data: { logoPath: `${home.id}/logo.v1.png`, settings: { create: { publicListing: false, address: "12 Home Street" } } } });
    await prisma.center.update({ where: { id: other.id }, data: { settings: { create: { publicListing: true } } } });
    const slug = (await prisma.center.findUniqueOrThrow({ where: { id: home.id } })).slug;

    const own = await w.person("own");
    const record = await w.studentAt(home, { userId: own.id });
    const stranger = await w.person("stranger");
    await w.studentAt(other, { userId: stranger.id });
    const former = await w.person("former");
    const formerRecord = await w.studentAt(home, { userId: former.id });
    await prisma.studentProfile.update({ where: { id: formerRecord.id }, data: { active: false } });
    const nobody = await w.person("nobody");
    // A parent who opened a child's record there: a link to the child, no record of their own.
    const desk = await w.staff(home);
    const parent = await w.person("parent", { intent: "PARENT" });
    const joined = await w.accept(parent, await w.codeFrom(home, record, desk));
    check("fixture: the parent opens the child's record at the unlisted branch", joined.ok && (await w.placesOf(parent)).join() === "own-home");

    // What the branch offers: a class to join, one session of it to book, and a revision.
    const { classGroupId: first } = await w.history(home, record);
    const { teacherId, subjectId } = await prisma.classGroup.findUniqueOrThrow({ where: { id: first } });
    const day = (offset: number) => new Date(`${new Date(now.getTime() + offset * DAY).toISOString().slice(0, 10)}T00:00:00Z`);
    const [grade, otherGrade] = [await prisma.catalogGrade.create({ data: { nameEn: `${w.run} g1`, nameAr: "أ" } }), await prisma.catalogGrade.create({ data: { nameEn: `${w.run} g2`, nameAr: "ب" } })];
    const klass = (requiresConfirmation: boolean) =>
      prisma.classGroup.create({
        data: scopedData(home.id, { startDate: day(-30), endDate: day(90), teacherId, subjectId, gradeId: grade.id, price: 10_000, centerShareType: "FIXED", centerShareValue: 1_000, requiresConfirmation }),
      });
    const [toJoin, toBook] = [await klass(true), await klass(false)];
    const one = await prisma.session.create({ data: scopedData(home.id, { classGroupId: toBook.id, teacherId, date: day(5), startTime: "10:00", endTime: "12:00", priceSnapshot: 10_000 }) });
    const revision = await prisma.session.create({
      data: scopedData(home.id, { teacherId, gradeId: grade.id, kind: "REVISION", bookingMode: "INSTANT", seatLimit: 20, title: "Final revision", date: day(6), startTime: "10:00", endTime: "12:00", priceSnapshot: 10_000, centerShareType: "FIXED", centerShareValue: 1_000 }),
    });

    type Card = { centerId: string; classGroupId: string };
    const { loadDiscover, loadDiscoverRevisions, loadDiscoverTeacherProfile } = await realActions<{
      loadDiscover: (input: { userId: string; locale: string; centerId?: string }) => Promise<{ cards: Card[]; branches: { id: string; address: string | null }[]; allBranches: { id: string }[] }>;
      loadDiscoverRevisions: (input: { userId: string; locale: string; centerId?: string; sessionId?: string }) => Promise<{ id: string }[]>;
      loadDiscoverTeacherProfile: (input: { userId: string; locale: string; teacherUserId: string }) => Promise<{ branches: { id: string; cards: Card[]; revisions: { id: string }[] }[] } | null>;
    }>("app/[locale]/(student)/student/discover/discover-data.ts");
    /** What each student page finds of the branch, read as the page reads it. */
    const pages = async (userId: string): Promise<Record<string, boolean>> => {
      const who = { userId, locale: "en" };
      const [all, page, revisions, center, teacher] = [await loadDiscover(who), await loadDiscover({ ...who, centerId: home.id }), await loadDiscoverRevisions(who), await discoverCenter(prisma, home.id, userId), await loadDiscoverTeacherProfile({ ...who, teacherUserId: teacherId })];
      return {
        "the Classes tab": all.cards.some((card) => card.classGroupId === toJoin.id),
        "the Branches tab": all.branches.some((row) => row.id === home.id),
        "the Branch filter": all.allBranches.some((row) => row.id === home.id),
        "the revisions' Branch filter": (await listListedBranches(prisma, userId)).some((row) => row.id === home.id),
        "the Revisions tab": revisions.some((row) => row.id === revision.id),
        "the branch's page": page.branches.length > 0,
        "its address": page.branches[0]?.address === "12 Home Street",
        "its classes": page.cards.some((card) => card.classGroupId === toJoin.id),
        "a class's page": center !== null && (await discoverClassById(prisma, center.id, toJoin.id)) !== null,
        "a revision's page": center !== null && (await loadDiscoverRevisions({ ...who, centerId: center.id, sessionId: revision.id })).length === 1,
        "the teacher's profile": teacher !== null,
        "the teacher's classes and revisions": Boolean(teacher?.branches.some((row) => row.id === home.id && row.cards.length > 0 && row.revisions.length > 0)),
      };
    };
    /** The pages whose answer is not `shown`. */
    const not = async (userId: string, shown: boolean) => Object.entries(await pages(userId)).filter(([, seen]) => seen !== shown).map(([where]) => where).join(", ");

    const { reserveClassAction } = await realActions<{ reserveClassAction: (state: object, data: FormData) => Promise<{ status?: string; error?: string }> }>("app/[locale]/(student)/student/discover/actions.ts");
    const { bookSessionAction } = await realActions<{ bookSessionAction: (state: object, data: FormData) => Promise<{ status?: string; error?: string }> }>("app/[locale]/(student)/student/reservations/booking-actions.ts");
    const said = (answer: { status?: string; error?: string }) => answer.status ?? answer.error ?? "?";
    /** The page's own actions, by direct call: request the class, book the session, book the revision. */
    const calls = async (userId: string, centerId = home.id, studyOk: string | null = null) => {
      signIn(userId, "");
      return [
        said(await reserveClassAction({}, form({ locale: "en", centerId, classGroupId: toJoin.id, studyOk }))),
        said(await bookSessionAction({}, form({ locale: "en", centerId, sessionId: one.id, studyOk }))),
        said(await bookSessionAction({}, form({ locale: "en", centerId, sessionId: revision.id, studyOk }))),
      ].join();
    };
    const NOTHING = "notFound,notFound,notFound";

    check("its own student sees it on every Discover page, with its classes, teacher and revisions", (await not(own.id, true)) === "", await not(own.id, true));
    // Someone of another grade would be asked about it — a question that says what is there.
    await prisma.user.updateMany({ where: { id: { in: [stranger.id, former.id, nobody.id, parent.id] } }, data: { gradeId: otherGrade.id } });
    for (const [what, person] of [["another branch's student", stranger], ["a student whose record there is no longer active", former], ["a parent of its student", parent], ["a signed-in person with no record anywhere", nobody]] as const) {
      const seen = await not(person.id, false);
      check(`${what} sees it on no page`, seen === "", seen);
      const [here, nowhere] = [await calls(person.id), await calls(person.id, randomUUID())];
      check(`…and a direct call answers like a branch that does not exist`, here === NOTHING && here === nowhere, `${here} / ${nowhere}`);
    }
    const left = { studentId: { in: [stranger.id, former.id, nobody.id, parent.id] }, centerId: home.id };
    check("…and none of it left a request, a booking or a record behind", (await prisma.reservation.count({ where: left })) === 0 && (await prisma.sessionBooking.count({ where: left })) === 0 && (await prisma.studentProfile.count({ where: { centerId: home.id, userId: { in: [stranger.id, nobody.id, parent.id] } } })) === 0);

    const guest = {
      "the branch": await publicBranchBySlug(prisma, slug),
      "its logo": await publicBranchLogo(prisma, home.id),
      "the teacher's profile": await publicTeacherProfile(prisma, teacherId, now, "en"),
      "the teacher's photo": await publicTeacherPhotoKey(prisma, home.id, teacherId, now),
      "Discover's branch, asked by nobody": await discoverCenter(prisma, home.id),
      "its classes": (await searchPublicClasses(prisma, now, { branch: slug })).length || null,
    };
    check("a guest sees it on no page", Object.values(guest).every((answer) => answer === null), JSON.stringify(guest));
    check("…and a guest's direct call is refused", (await calls("")) === "forbidden,forbidden,forbidden");

    // The same blocks as before BUG4.
    const block = await prisma.studentBlock.create({ data: scopedData(home.id, { scope: "TEACHER" as const, refId: teacherId, blockedUserId: own.id }) });
    const blocked = await pages(own.id);
    check("a block still hides the teacher's classes and revisions from its own student", blocked["the branch's page"] && !blocked["its classes"] && !blocked["the Classes tab"] && !blocked["the Revisions tab"] && !blocked["a revision's page"], JSON.stringify(blocked));
    check("…and refuses a direct call", (await calls(own.id)) === "studentBlocked,studentBlocked,studentBlocked");
    await prisma.studentBlock.deleteMany({ where: { id: block.id, centerId: home.id } });

    for (const [what, data] of [["SUSPENDED", { lifecycleState: "SUSPENDED" as const }], ["ARCHIVED", { lifecycleState: "ARCHIVED" as const }], ["deleted", { deletedAt: now, restorableUntil: new Date(now.getTime() + 30 * DAY) }]] as const) {
      await prisma.center.update({ where: { id: home.id }, data });
      const [seen, answer] = [await not(own.id, false), await calls(own.id)];
      check(`${what}: hidden from its own student too, by page and by direct call`, seen === "" && answer === NOTHING, `${seen} / ${answer}`);
      await prisma.center.update({ where: { id: home.id }, data: { lifecycleState: "ACTIVE", deletedAt: null, restorableUntil: null } });
    }
    const workspace = await w.place("own-ws", { workspace: true });
    await w.studentAt(workspace, { userId: own.id });
    check("a private workspace never shows on Discover, not even to its own student", (await discoverCenter(prisma, workspace.id, own.id)) === null && !(await listListedBranches(prisma, own.id)).some((row) => row.id === workspace.id));

    check("its own student can request the class, book the session and book the revision", (await calls(own.id)) === "pending,booked,booked");
    await prisma.studentProfile.update({ where: { id: record.id }, data: { active: false } });
    check("the day the record is no longer active, the branch is gone for them", (await not(own.id, false)) === "" && (await calls(own.id)) === NOTHING);

    // The grades are this gate's own: free them, then the world removes the rest.
    await prisma.session.updateMany({ where: { centerId: home.id }, data: { gradeId: null } });
    await prisma.classGroup.updateMany({ where: { centerId: home.id }, data: { gradeId: null } });
    await prisma.user.updateMany({ where: { gradeId: { in: [grade.id, otherGrade.id] } }, data: { gradeId: null } });
    await prisma.catalogGrade.deleteMany({ where: { id: { in: [grade.id, otherGrade.id] } } });
  });
}

/** `check:public` (no database): one filter, no stored copy of a page. */
export function listingSourceCases(check: Check): void {
  console.log("\nBUG4 (notes 22, 23): one listing rule, read each time");
  const catalog = code("lib/db/public-catalog.ts");
  check("Explore's one rule is LISTED_BRANCH, which Discover reads too", /function publicBranchWhere[\s\S]{0,400}?\.\.\.LISTED_BRANCH/.test(catalog) && /LISTED_BRANCH/.test(code("lib/db/platform.ts").slice(code("lib/db/platform.ts").indexOf("export function listListedBranches"))));
  const pages = ["app/[locale]/(public)/explore/page.tsx", "app/[locale]/(public)/explore/[slug]/page.tsx", "app/[locale]/(student)/student/discover/page.tsx"];
  check("no Explore or Discover page is kept as a stored copy", pages.every((path) => !/revalidate\s*=|unstable_cache|"use cache"|force-static/.test(code(path))) && !/unstable_cache|"use cache"/.test(catalog));
  for (const locale of ["en", "ar"] as const) {
    const words = JSON.stringify(texts[locale]);
    check(`the setting says who sees a listed branch (${locale})`, /publicListing/.test(words));
  }
  check("…and who sees it when it is off", texts.en.Settings.general.publicListingHint.includes("Off: only your own students see this branch in KayEdu.") && texts.ar.Settings.general.publicListingHint.includes("طلابك فقط يرون هذا الفرع في كايإدو."));
  // D-BUG4-10: the student's own branches are one rule, and every Discover read says who is asking.
  const student = ["discover/discover-data.ts", "discover/page.tsx", "discover/actions.ts", "discover/[centerId]/[classId]/page.tsx", "discover/[centerId]/revisions/[sessionId]/page.tsx", "reservations/booking-actions.ts"].map((path) => code(`app/[locale]/(student)/student/${path}`));
  const asks = student.flatMap((text) => text.match(/\b(?:listListedBranches|discoverCenter|discoverCenterLocation|discoverableBy)\([^)]*\)/g) ?? []);
  check("every Discover page and action says who is asking", student.every((text) => /(?:listListedBranches|discoverCenter)\(/.test(text)) && asks.every((ask) => /\b(?:userId|user\.id)\)$/.test(ask)), asks.join("; "));
  check("no student page writes the listing rule again", student.every((text) => !/publicListing|LISTED_BRANCH|studentProfiles:/.test(text)));
}

// ── check:student-portal — note 23 ──────────────────────────────────────────

export async function teacherProfileCases(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 23): a teacher's public profile\n");
  await withFamilyWorld(prisma, "profile", async (w) => {
    const now = new Date();
    const listed = await w.place("pr-listed");
    const unlisted = await w.place("pr-unlisted");
    await prisma.centerSettings.create({ data: scopedData(listed.id, { publicListing: true }) });
    await prisma.centerSettings.create({ data: scopedData(unlisted.id, { publicListing: false }) });
    /** A teacher as a branch registers one: no login, a contact, no class. */
    const teacher = async (name: string, at: Place, login = false) => {
      const user = await w.person(name, { login, first: "Tarek" });
      const membership = await prisma.membership.create({
        data: scopedData(at.id, { userId: user.id, role: "TEACHER", joinedAt: now, firstName: "Tarek", lastName: name, email: `${w.run}-contact@kayedu.test`, phone: "+201211112222", photoKey: `${at.id}/teacher.v1.png` }),
      });
      return { ...user, membershipId: membership.id };
    };
    const open = (id: string) => publicTeacherProfile(prisma, id, now, "en");
    const added = await teacher("added", listed);
    const profile = await open(added.id);
    check("a teacher a branch added opens with no class yet, and lists no branch", profile !== null && profile.branches.length === 0 && profile.name.includes("Tarek"), JSON.stringify(profile));
    check("…with their photo, which a guest may load", profile?.photoUrl !== null && (await publicTeacherPhotoKey(prisma, listed.id, added.id, now)) !== null);
    check("…and no contact", profile !== null && !/2011112222|contact@|@kayedu/.test(JSON.stringify(profile)));
    check("nobody else sees a preview reason: it is not in the profile", profile !== null && !("why" in profile));

    await saveTeacherPublicProfile(prisma, added.id, { visible: false, bio: "Hello", photoMembershipId: null });
    check("hidden: a 404 for everyone else", (await open(added.id)) === null);
    const preview = await ownTeacherProfilePreview(prisma, added.id, now, "en");
    check("…its own teacher sees it, and is told it is hidden", preview?.why === "hidden" && preview.profile.bio === "Hello");
    check("…and a guest cannot load the photo by its address", (await publicTeacherPhotoKey(prisma, listed.id, added.id, now)) === null);

    const quiet = await teacher("quiet", unlisted, true);
    check("a teacher of unlisted branches only is a 404 for others", (await open(quiet.id)) === null);
    check("…and their own preview says why", (await ownTeacherProfilePreview(prisma, quiet.id, now, "en"))?.why === "notListed");
    check("…with nothing of the unlisted branch in it", !JSON.stringify(await ownTeacherProfilePreview(prisma, quiet.id, now, "en")).includes("pr-unlisted"));

    const left = await teacher("left", listed);
    await prisma.membership.updateMany({ where: { id: left.membershipId, centerId: listed.id }, data: { active: false } });
    check("a teacher who no longer teaches at a listed branch is a 404", (await open(left.id)) === null);
    const nobody = await w.person("nobody");
    check("an account that teaches nowhere has no profile, not even for itself", (await open(nobody.id)) === null && (await ownTeacherProfilePreview(prisma, nobody.id, now, "en")) === null);

    // The same page for a student on Discover — its own loader, asked about the same teachers.
    const page = code("app/[locale]/(public)/explore/teachers/[teacherUserId]/page.tsx");
    check("Explore previews only the reader's own profile", /reader\?\.id === teacherUserId \? ownTeacherProfilePreview\(/.test(page));
    const student = await w.person("reader");
    const { loadDiscoverTeacherProfile } = await realActions<{
      loadDiscoverTeacherProfile: (input: { userId: string; locale: string; teacherUserId: string }) => Promise<{ name: string; preview: string | null; branches: unknown[]; photoUrl: string | null } | null>;
    }>("app/[locale]/(student)/student/discover/discover-data.ts");
    const onDiscover = (reader: string, teacherUserId: string) => loadDiscoverTeacherProfile({ userId: reader, locale: "en", teacherUserId });
    const differs: string[] = [];
    for (const [what, id] of [["hidden", added.id], ["unlisted", quiet.id], ["left", left.id], ["teaches nowhere", nobody.id]] as const) {
      const [guest, signedIn, self, preview] = [await open(id), await onDiscover(student.id, id), await onDiscover(id, id), await ownTeacherProfilePreview(prisma, id, now, "en")];
      if ((guest === null) !== (signedIn === null) || (self?.preview ?? null) !== (preview?.why ?? null)) differs.push(what);
    }
    await saveTeacherPublicProfile(prisma, added.id, { visible: true, bio: "Hello", photoMembershipId: null });
    const shown = await onDiscover(student.id, added.id);
    check("Discover opens, refuses and previews the same profiles as Explore", differs.length === 0 && shown !== null && shown.preview === null && shown.branches.length === 0 && shown.photoUrl === (await open(added.id))?.photoUrl, differs.join(", "));
    await closeRealActions();
  });
}

// ── check:export — note 24 ──────────────────────────────────────────────────

export async function exportHidesKayEduCase(prisma: PrismaClient, check: Check): Promise<void> {
  console.log("\nBUG4 (note 24): the Owner's copy of the branch never says KayEdu came in\n");
  await withFamilyWorld(prisma, "exp", async (w) => {
    const admin = await kayEduAdmin(prisma, w);
    const branch = await w.place("exp-a");
    const student = await w.studentAt(branch, { first: "Kid" });
    const { sessionId } = await w.history(branch, student);
    await recordSupportAccess(prisma, { centerId: branch.id, actorUserId: admin.id });
    // A row an admin once wrote at the branch in their own name.
    await prisma.sessionAttendee.updateMany({ where: { centerId: branch.id, sessionId }, data: { recordedBy: admin.id } });
    const seen: string[] = [];
    for (const locale of ["en", "ar"] as const) {
      const words = texts[locale].DataExportFile;
      const text = (key: string) => key.split(".").reduce((node: unknown, part) => (node as Record<string, unknown>)?.[part], words) as string;
      const { sheets } = await centerExport(prisma, { centerId: branch.id, locale, timeZone: "Africa/Cairo", range: { from: null, to: null }, text });
      for await (const sheet of sheets) for await (const page of sheet.pages) seen.push(`${sheet.name} ${JSON.stringify(page)}`);
    }
    const whole = seen.join("\n");
    check("the file holds the branch's own rows", whole.includes("Kid"));
    check("…and no KayEdu name, support row or admin's id", !/Kay Admin|platform\.support|KayEdu/.test(whole.replaceAll(w.run, "")) && !whole.includes(admin.id), whole.match(/.{40}(Kay Admin|platform\.support|KayEdu).{20}/)?.[0]);
  });
}
