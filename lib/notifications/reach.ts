import { cache } from "react";

import { getUserCenterRelations, studentWorkspaceProfilesOnce } from "@/lib/auth/tenant";
import { prisma } from "@/lib/db/client";
import { pendingInvitationCenterIds } from "@/lib/db/workspace-students";
import {
  countUnread,
  hiddenAssessmentNoticeIds,
  hiddenYearEndNoticeIds,
  syncAssessmentGradedNotices,
  syncAssessmentSoonNotices,
  syncYearEndNotice,
  type NotificationReach,
} from "@/lib/db/notifications";
import { pendingYearPrompt } from "@/lib/db/school-year";
import { hiddenBillingNoticeIds, syncBillingNotices, type BillingReader } from "@/lib/db/billing-notices";
import { hiddenAnnouncementNoticeIds, syncAnnouncementNotices } from "@/lib/db/announcements";
import { myPhoneQuestions } from "@/lib/auth/my-phone-questions";
import { hiddenFamilyNoticeIds } from "@/lib/db/family-auto-link";
import { hiddenPhoneRecordNoticeIds, syncPhoneRecordNotices } from "@/lib/db/phone-questions";
import { expireOffersAt } from "@/lib/db/request-offers";
import type { CenterRelation } from "@/lib/auth/relations";

/**
 * What a person reaches right now, for the access re-check every notification
 * read makes (W1, decision 3) — the branches of their relations, resolved by
 * the same per-request `cache()` the shells and the hub already use, so the
 * bell adds no relation query to a page that has one. A person who is not a
 * student anywhere adds no assessment query either (D-W32).
 *
 * W8b (D-W39 item 10): the workspaces the reader studies at through a linked
 * profile — the opt-in student resolver's own input (`studentWorkspaceProfiles`,
 * without building a context per workspace on every bell), reaching the
 * session kinds — and the workspaces with a PENDING invitation to the reader.
 *
 * W9 (D-W42 item 6): those same linked workspaces join the reader's student
 * centres for the **assessment** kinds, so the assessment re-check
 * (`hiddenAssessmentNoticeIds`: published, class active, ACTIVE enrolment)
 * runs there as at a branch. A deactivated profile, or a workspace that is no
 * longer live, drops out of `studentWorkspaceProfiles` and its notices hide.
 */
/**
 * Y21 (D-Y21): who the reader is for billing — one indexed read of their own
 * `User` (admin flag and premium end) per request, and the organizations
 * where they hold a real OWNER relation (a support-mode relation is KayEdu's,
 * never an Owner's — it hears nothing about the branch's subscription).
 */
/**
 * Y22 (D-Y22): the same read carries the account's `createdAt` — an
 * announcement reaches a person only if published since they signed up.
 */
const readerAccount = cache((userId: string) =>
  prisma.user.findUnique({ where: { id: userId }, select: { isPlatformAdmin: true, premiumUntil: true, createdAt: true } }),
);

const billingReader = cache(async (userId: string): Promise<BillingReader> => {
  const [user, relations] = await Promise.all([readerAccount(userId), getUserCenterRelations(userId)]);
  return {
    userId,
    isPlatformAdmin: user?.isPlatformAdmin === true,
    premiumUntil: user?.premiumUntil ?? null,
    ownerOrganizationIds: ownerOrganizationIds(relations),
  };
});

function ownerOrganizationIds(relations: readonly CenterRelation[]): string[] {
  return [
    ...new Set(
      relations
        .filter((relation) => !relation.support && relation.roles.includes("OWNER") && relation.center.kind === "BRANCH")
        .map((relation) => relation.center.organizationId),
    ),
  ];
}

export async function notificationReach(
  userId: string,
  options: { unreadOnly?: boolean } = {},
): Promise<NotificationReach> {
  const [relations, workspaceProfiles, invitationCenterIds] = await Promise.all([
    getUserCenterRelations(userId),
    studentWorkspaceProfilesOnce(userId),
    pendingInvitationCenterIds(prisma, userId),
  ]);
  const workspaceCenterIds = workspaceProfiles.map((profile) => profile.centerId);
  const studentCenterIds = [
    ...relations.filter((relation) => relation.studentProfile).map((relation) => relation.center.id),
    ...workspaceCenterIds,
  ];
  const now = new Date();
  // Y18 (D-Y18): a year-end notice shows only while it is the prompt still owed.
  // Y21 (D-Y21): a billing reminder shows only while it still holds.
  // Y22 (D-Y22): an unread announcement hides once unpublished or no longer for the reader; a read one stays.
  // GO3 (D-GO3-2): "is this you?" shows only while it is still asked.
  // GO3B (D-GO3B-4): "one more branch opened" shows only while it is open.
  const [hiddenAssessments, hiddenYearEnd, hiddenBilling, hiddenAnnouncements, hiddenPhoneRecords, hiddenFamily] = await Promise.all([
    hiddenAssessmentNoticeIds(prisma, userId, studentCenterIds, now, options),
    pendingYearPrompt(prisma, userId, now).then((prompt) => hiddenYearEndNoticeIds(prisma, userId, prompt, options)),
    billingReader(userId).then((reader) => hiddenBillingNoticeIds(prisma, reader, now, options)),
    hiddenAnnouncementNoticeIds(prisma, userId),
    myPhoneQuestions(userId).then((questions) => hiddenPhoneRecordNoticeIds(prisma, userId, questions, options)),
    hiddenFamilyNoticeIds(prisma, userId),
  ]);
  const account = await readerAccount(userId);
  return {
    platformAdmin: account?.isPlatformAdmin === true,
    relationCenterIds: relations.map((relation) => relation.center.id),
    studentCenterIds,
    hiddenNoticeIds: [...hiddenAssessments, ...hiddenYearEnd, ...hiddenBilling, ...hiddenAnnouncements, ...hiddenPhoneRecords, ...hiddenFamily],
    workspaceCenterIds,
    invitationCenterIds,
  };
}

/**
 * The computed notices, once per request: called before a read of the bell or
 * the inbox. Never a job, a timer or a poll (rule 12).
 * - the "soon" notices (W3b, D-W32), only for a person with a student profile;
 *   AA11 (D-AA11-9): and the "marked" notice of a score that became visible at
 *   the close (`syncAssessmentGradedNotices`);
 *   W9 (D-W42 item 6): a linked workspace profile counts, through the opt-in
 *   resolver's input;
 * - Y18 (D-Y18): the year-end notice, for anyone whose account grade is owed a
 *   prompt — a student with no branch yet included (the account grade is theirs
 *   from sign-up). One indexed read of their own `User` when nothing is owed.
 * - Y21 (D-Y21): the billing reminders — the admin's (organizations and
 *   premium teachers due soon or overdue), an Owner's (their organization's
 *   subscription) and a premium teacher's own (ending, ended). Nothing more
 *   is read for someone who is none of the three.
 * - Y22 (D-Y22): KayEdu announcements published since the reader signed up
 *   that reach them — one indexed read of the live announcements; the
 *   reader's audience facts only when one has no notice yet. No fan-out at
 *   publish.
 * - GO3 (D-GO3-2): "is this you?" — one per branch record that holds the
 *   reader's confirmed phone; three indexed reads when none does.
 * - AA14 (U4): at a branch the reader leads (a real OWNER or MANAGER relation),
 *   offers a teacher never answered are moved to Expired, which tells the
 *   branch once — one indexed read per branch when nothing is due.
 */
export const ensureSoonNotices = cache(async (userId: string): Promise<void> => {
  const [relations, workspaceProfiles] = await Promise.all([getUserCenterRelations(userId), studentWorkspaceProfilesOnce(userId)]);
  const studentCenterIds = [
    ...relations.filter((relation) => relation.studentProfile).map((relation) => relation.center.id),
    ...workspaceProfiles.map((profile) => profile.centerId),
  ];
  const now = new Date();
  await Promise.all([
    studentCenterIds.length > 0 ? syncAssessmentSoonNotices(prisma, userId, studentCenterIds, now) : null,
    // AA11 (D-AA11-9): a marked score that became visible at the close.
    studentCenterIds.length > 0 ? syncAssessmentGradedNotices(prisma, userId, studentCenterIds, now) : null,
    syncYearEndNotice(prisma, userId, now),
    billingReader(userId).then((reader) => syncBillingNotices(prisma, reader, now)),
    myPhoneQuestions(userId).then((questions) => syncPhoneRecordNotices(prisma, userId, questions, now)),
    readerAccount(userId).then((account) =>
      account ? syncAnnouncementNotices(prisma, { userId, createdAt: account.createdAt }, now) : 0,
    ),
    ...relations
      .filter(
        (relation) =>
          !relation.support &&
          relation.center.kind === "BRANCH" &&
          (relation.roles.includes("OWNER") || relation.roles.includes("MANAGER")),
      )
      .map((relation) => expireOffersAt(prisma, relation.center.id, { now })),
  ]);
});

/**
 * The bell's unread count — read on every navigation, server-rendered, never
 * polled (D-W12). Cached per request: a shell and a page share one count.
 */
export const unreadNotificationCount = cache(async (userId: string): Promise<number> => {
  await ensureSoonNotices(userId);
  return countUnread(prisma, userId, await notificationReach(userId, { unreadOnly: true }));
});
