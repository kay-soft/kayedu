/**
 * The admin Users list's filter values and the ban reason's bound (Y19,
 * D-Y19) — a plain module, so the zod schemas and client filter controls can
 * import them without pulling in the database layer (`lib/db/admin-users.ts`
 * re-exports them).
 */
export const USER_KINDS = ["staff", "teacher", "student", "parent", "admin", "none"] as const;
export type UserKind = (typeof USER_KINDS)[number];
export const PREMIUM_FILTERS = ["active", "scheduled", "endingSoon", "expired", "never"] as const;
export type PremiumFilter = (typeof PREMIUM_FILTERS)[number];
export const BAN_FILTERS = ["banned", "notBanned"] as const;
export type BanFilter = (typeof BAN_FILTERS)[number];
/** The ban reason's bounds — the person reads it on the suspended page (and the `User_ban_check` CHECK). */
export const BAN_REASON_MAX = 500;
