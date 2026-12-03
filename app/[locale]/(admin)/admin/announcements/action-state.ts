/**
 * What the announcement actions answer (Y22, D-Y22). A normal module, not the
 * `"use server"` file: that one may export async functions only.
 */
export type AnnouncementActionState = {
  status?: "published" | "unpublished" | null;
  /** A key under `AdminAnnouncements.errors`. */
  error?: string | null;
  fieldErrors?: Record<string, string>;
};

export const IDLE_ANNOUNCEMENT_STATE: AnnouncementActionState = {};
