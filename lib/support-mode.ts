/**
 * Support mode's fixed numbers (Y20, D-Y20) — shared by the data layer
 * (`lib/db/support-sessions.ts`), the validation schema and the dialog.
 * Relative-import safe: no runtime imports.
 */

/** How long a support session lasts from "Open as support". */
export const SUPPORT_SESSION_MINUTES = 60;

/** The longest reason the admin may type (the database CHECK allows 500). */
export const SUPPORT_REASON_MAX = 500;
