import { z } from "zod";

import { localeSchema } from "./auth.ts";

/**
 * Opening one notice from the bell's panel or the inbox (W1). The id is opaque
 * here (the `lib/validation/settings.ts` rule): the reader-scoped lookup
 * decides whether it resolves — another person's id is "not found".
 */
export const openNotificationSchema = z.object({
  locale: localeSchema,
  id: z.string().trim().min(1).max(64),
});

/** "Delete" on one notice (AA1) — the same opaque id, resolved only among the reader's own. */
export const dismissNotificationSchema = openNotificationSchema;

/** "Mark all as read" and "Delete all read" on the inbox. */
export const markAllNotificationsSchema = z.object({
  locale: localeSchema,
});

/** The inbox's answers — every mutation answers (docs/04 §14.2). */
export type NotificationActionState = {
  status?: "markedAllRead" | "dismissed" | "dismissedRead";
  error?: "invalid" | "signedOut";
} | null;
export const IDLE_NOTIFICATION_STATE: NotificationActionState = null;

/** The inbox's page size (`/notifications`), and the bell panel's "latest 10". */
export const NOTIFICATIONS_PAGE_SIZE = 20;
export const NOTIFICATION_PANEL_SIZE = 10;

/**
 * Y2 (D-Y02): the access-change toast asks for its sentences (`/api/access-notices`) — the ids the
 * proxy flagged (at most `ACCESS_NOTICE_MAX`, lib/ui/access-notice-cookie.ts).
 * Opaque here too: only the reader's own ACCESS_CHANGED rows resolve.
 */
export const accessNoticeTextsSchema = z.object({
  locale: localeSchema,
  ids: z.array(z.string().trim().min(1).max(64)).min(1).max(5),
});
