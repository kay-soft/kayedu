/**
 * GO2 (D-GO2): a phone code — how many digits, how long it lives in minutes, how
 * many tries it takes. Fixed, not editable on `/admin/limits`. Part of the limits
 * registry (`lib/limits.ts` re-exports it, for the server); kept in a file of its
 * own because the browser's forms read it too, and the registry reads the database.
 */
export const PHONE_CODE = { digits: 6, minutes: 10, tries: 5 } as const;
