import { startBrowserMonitoring } from "@/lib/monitoring/browser";

/**
 * GO4 (D-GO4-2): zod tries `new Function` once to see whether it may compile.
 * The Content-Security-Policy refuses it and zod carries on, but every page
 * would record a violation. This is zod's own switch, set without loading zod.
 */
const zod = globalThis as typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } };
zod.__zod_globalConfig = { ...zod.__zod_globalConfig, jitless: true };

/** Next runs this before the page wakes up. Nothing happens without the Sentry key (GO4). */
startBrowserMonitoring();
