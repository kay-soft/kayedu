/**
 * The one definition of the accounts the e2e journeys sign up, and the one way
 * to remove them again.
 *
 * Every account-creating journey (`e2e/parent|claim|student.spec.ts`) builds its
 * email from `uniqueTag(E2E_USER_PREFIX)` on `E2E_EMAIL_DOMAIN`, and the person's
 * surname carries the same tag. `removeE2eUsers` deletes by that shape only:
 * the seed world is `@<SEED_EMAIL_DOMAIN>` and gate fixtures are `<gate>-check…`,
 * so neither can match. Deleting a User cascades its profile, enrolments, family
 * links and claims; audit rows keep their ids (`actorUserId` is `ON DELETE SET NULL`
 * and the append-only trigger lets the foreign key do that).
 */
import { createClient } from "@supabase/supabase-js";
import type { PrismaClient } from "@prisma/client";

import { deleteAuditRows } from "./audit-maintenance.ts";

/** First characters of every e2e tag, hence of every e2e account's email. */
export const E2E_USER_PREFIX = "e2e";
export const E2E_EMAIL_DOMAIN = "example.com";

export function e2eEmail(tag: string, kind: string): string {
  return `${tag}-${kind}@${E2E_EMAIL_DOMAIN}`;
}

/**
 * Z12 (D-Z12): a tag as it may appear in a *typed* English name — Latin letters
 * only, so each digit becomes a letter (0→a … 9→j). A journey that types a
 * surname through a form uses `nameTag(tag)`; the cleanup matches both forms.
 */
export function nameTag(tag: string): string {
  return tag.replace(/[0-9]/g, (digit) => "abcdefghij"[Number(digit)]);
}

/** The 36 base-36 symbols, each as an Arabic letter — a run-unique part for a typed Arabic name. */
const ARABIC_TAG_LETTERS = "ابتثجحخدذرزسشصضطظعغفقكلمنهويءآأؤإئةىپچ";

/** Z12: a tag as Arabic letters only (case-insensitive), for the Arabic half of a typed name. */
export function arabicTag(tag: string): string {
  return [...tag.toLowerCase()]
    .map((char) => {
      const index = parseInt(char, 36);
      return Number.isNaN(index) ? "" : [...ARABIC_TAG_LETTERS][index];
    })
    .join("");
}

/**
 * Who `needle` names: a whole tag (one journey's accounts) or the bare prefix
 * (every e2e account). Matches the email, or the surname the journeys give
 * (`<Kind> <tag>`, which also finds a desk-registered student whose email was moved off).
 */
function whereE2e(needle: string) {
  return {
    isPlatformAdmin: false,
    OR: [
      { email: { startsWith: needle, endsWith: `@${E2E_EMAIL_DOMAIN}` } },
      { lastName: { contains: ` ${needle}` } },
      // Z12: a surname typed through a form carries the letters-only tag.
      { lastName: { contains: ` ${nameTag(needle)}` } },
    ],
  };
}

/** Deletes the e2e accounts `needle` names, with their Supabase logins. Idempotent; returns how many rows went. */
export async function removeE2eUsers(db: PrismaClient, needle: string = E2E_USER_PREFIX): Promise<number> {
  if (!needle.startsWith(E2E_USER_PREFIX)) throw new Error(`removeE2eUsers: "${needle}" is not an e2e tag`);
  const users = await db.user.findMany({ where: whereE2e(needle), select: { id: true, authId: true } });
  if (users.length === 0) return 0;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    for (const user of users) {
      if (user.authId) await admin.auth.admin.deleteUser(user.authId);
    }
  }
  await removePersonalWorkspaces(db, users.map((user) => user.id));
  // Y16: a journey's sign-up books a revision (SessionBooking.studentId is the
  // account, RESTRICT) — its bookings go first. A booking carries no money.
  await db.sessionBooking.deleteMany({ where: { studentId: { in: users.map((user) => user.id) } } });
  const { count } = await db.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  return count;
}

/**
 * W8a (D-W38): a fixture teacher's PERSONAL workspaces and personal
 * organization go first — the organization's owner is `ON DELETE RESTRICT`,
 * and a workspace class names its teacher. Deleting the workspace centre
 * cascades its settings, membership, room, classes and sessions; its audit
 * rows go before it (AuditLog does not cascade). Only centres under these
 * users' own personal organizations are touched.
 */
export async function removePersonalWorkspaces(db: PrismaClient, userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const orgs = await db.organization.findMany({ where: { ownerUserId: { in: userIds } }, select: { id: true } });
  if (orgs.length === 0) return 0;
  const orgIds = orgs.map((org) => org.id);
  const centers = await db.center.findMany({ where: { organizationId: { in: orgIds }, kind: "PERSONAL" }, select: { id: true } });
  const centerIds = centers.map((center) => center.id);
  if (centerIds.length > 0) await deleteAuditRows(db, { centerId: { in: centerIds } });
  // Z8: a workbook sale's method FK is RESTRICT, and the centre cascade can
  // reach the methods first — the workspace's sales go before it.
  if (centerIds.length > 0) await db.workbookSale.deleteMany({ where: { centerId: { in: centerIds } } });
  const { count } = await db.center.deleteMany({ where: { id: { in: centerIds } } });
  await db.organization.deleteMany({ where: { id: { in: orgIds }, centers: { none: {} } } });
  return count;
}
