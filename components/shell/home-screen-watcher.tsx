"use client";

import "@/lib/client/home-screen";

/**
 * Mounted once, in the root layout (BUG9, note 43): loads the listeners that keep
 * the browser's install window for Account → App. Renders nothing.
 */
export function HomeScreenWatcher() {
  return null;
}
