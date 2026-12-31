/** "Stop all codes" (FIX2, D-FIX2-7). `error` is a key under `AdminPlatform.phoneCodes.errors`. */
export type PauseCodesState = { error?: "forbidden" | "failed"; status?: "stopped" | "started" };

export const IDLE_PAUSE_CODES_STATE: PauseCodesState = {};
