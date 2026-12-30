import type { GradeBlockerView } from "@/lib/validation/school-year";

/**
 * The user page's support actions (Y19, D-Y19). `error` and the
 * `fieldErrors` values are keys under `AdminUsers.errors`. Lives here, not in
 * `actions.ts`: a `"use server"` file exports only async functions.
 */
export type AdminUserActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  status?: "banned" | "unbanned" | "signedOut" | "saved" | "unchanged" | "gradeSaved" | "passwordSet" | "phoneReleased" | "codesCleared";
  /** The temporary password — in this one answer only, never stored. */
  temporaryPassword?: string;
  /** `classesRunning`: the classes of the current grade still running. */
  blockers?: GradeBlockerView[];
};

export const IDLE_ADMIN_USER_STATE: AdminUserActionState = {};
