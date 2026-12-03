/**
 * What the internal-notes action answers (Y22, D-Y22). A normal module, not
 * the `"use server"` file: that one may export async functions only.
 */
export type AdminNoteActionState = {
  status?: "added" | null;
  /** A key under `AdminNotes.errors`. */
  error?: string | null;
  fieldErrors?: Record<string, string>;
};

export const IDLE_ADMIN_NOTE_STATE: AdminNoteActionState = {};
