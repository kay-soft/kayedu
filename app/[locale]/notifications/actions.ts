"use server";

import type { Notification } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext } from "@/lib/auth/workspace-context";
import { prisma } from "@/lib/db/client";
import {
  countUnread,
  dismissNotification,
  dismissReadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/db/notifications";
import { redirect } from "@/lib/i18n/navigation";
import { isIdsOnlyPayload, notificationHref } from "@/lib/notifications/kinds";
import { presentNotifications, type PresentedNotification } from "@/lib/notifications/present";
import { ensureSoonNotices, notificationReach } from "@/lib/notifications/reach";
import { ROUTES } from "@/lib/routes";
import { localeSchema } from "@/lib/validation/auth";
import {
  NOTIFICATION_PANEL_SIZE,
  dismissNotificationSchema,
  markAllNotificationsSchema,
  openNotificationSchema,
  type NotificationActionState,
} from "@/lib/validation/notifications";

/**
 * The inbox's writes and one read (W1, D-W12; AA1 adds the two deletes). Each acts on the signed-in
 * person's own notices only — `userId` comes from the session, never the form —
 * and re-checks access through `notificationReach`, so a hidden notice can be
 * neither listed nor opened.
 */

export type NotificationPanelData = { items: PresentedNotification[]; unread: number };

/**
 * The bell panel's latest notices, loaded when the panel opens — on demand,
 * never polled. Null when signed out.
 */
export async function loadNotificationPanelAction(rawLocale: string): Promise<NotificationPanelData | null> {
  const parsed = localeSchema.safeParse(rawLocale);
  const user = await getCurrentUser();
  if (!parsed.success || !user) return null;

  await ensureSoonNotices(user.id);
  const reach = await notificationReach(user.id);
  const [{ rows }, unread] = await Promise.all([
    listNotifications(prisma, user.id, reach, { skip: 0, take: NOTIFICATION_PANEL_SIZE }),
    countUnread(prisma, user.id, reach),
  ]);
  return { items: await presentNotifications(rows, parsed.data), unread };
}

/**
 * Opening a notice marks it read and follows its deep link — the link is the
 * stored kind's own (`lib/notifications/kinds.ts`), never one from the form.
 * An id that is not the reader's, or no longer visible to them, lands on the
 * inbox with nothing changed.
 */
export async function openNotificationAction(formData: FormData): Promise<never> {
  const parsed = openNotificationSchema.safeParse(Object.fromEntries(formData));
  const locale = localeSchema.safeParse(formData.get("locale")).data ?? "en";
  const user = await getCurrentUser();
  if (!user) return redirect({ href: ROUTES.login, locale });
  if (!parsed.success) return redirect({ href: ROUTES.notifications, locale });

  const row = await markNotificationRead(prisma, user.id, await notificationReach(user.id), parsed.data.id);
  // The bell sits in every shell's layout: refresh it on the way out.
  revalidatePath("/", "layout");
  return redirect({ href: row ? await linkOf(row) : ROUTES.notifications, locale });
}

/** ADD5: a session's page in a private workspace is under that workspace — the one link a payload alone cannot say. */
async function linkOf(row: Notification): Promise<string> {
  if (row.kind === "REQUIRED_ENTRY_CLOSED" && row.centerId && isIdsOnlyPayload(row.kind, row.payload) && (await getWorkspaceContext(row.centerId))) {
    return ROUTES.teacherWorkspaceSession(row.centerId, row.payload.sessionId);
  }
  return notificationHref(row.kind, row.payload);
}

/** "Mark all as read" on the inbox — every notice the reader can see. */
export async function markAllNotificationsReadAction(
  _state: NotificationActionState,
  formData: FormData,
): Promise<NotificationActionState> {
  const parsed = markAllNotificationsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "invalid" };
  const user = await getCurrentUser();
  if (!user) return { error: "signedOut" };

  await markAllNotificationsRead(prisma, user.id, await notificationReach(user.id, { unreadOnly: true }));
  revalidatePath("/", "layout");
  return { status: "markedAllRead" };
}

/**
 * "Delete" on one notice (AA1, D-AA1): it is marked dismissed, so a notice
 * computed on read does not come back. Not audited — a person's own inbox is
 * not a sensitive record.
 */
export async function dismissNotificationAction(
  _state: NotificationActionState,
  formData: FormData,
): Promise<NotificationActionState> {
  const parsed = dismissNotificationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "invalid" };
  const user = await getCurrentUser();
  if (!user) return { error: "signedOut" };

  const dismissed = await dismissNotification(prisma, user.id, await notificationReach(user.id), parsed.data.id);
  // Gone already (another tab) or not theirs: the list refreshes either way.
  revalidatePath("/", "layout");
  return dismissed ? { status: "dismissed" } : { error: "invalid" };
}

/** "Delete all read" (AA1) — every read notice the person can see; unread ones stay. */
export async function dismissReadNotificationsAction(
  _state: NotificationActionState,
  formData: FormData,
): Promise<NotificationActionState> {
  const parsed = markAllNotificationsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "invalid" };
  const user = await getCurrentUser();
  if (!user) return { error: "signedOut" };

  await dismissReadNotifications(prisma, user.id, await notificationReach(user.id));
  revalidatePath("/", "layout");
  return { status: "dismissedRead" };
}
