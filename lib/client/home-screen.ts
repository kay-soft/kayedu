import { useSyncExternalStore } from "react";

import { homeScreenWay, type HomeScreenWay } from "@/lib/home-screen";

/** Chrome's and Edge's own event; TypeScript's library does not know it. */
type InstallOffer = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * The browser's install window, kept until someone asks for it (BUG9, D-BUG9-4).
 * The browser offers it **once for each page load**, soon after the page opens,
 * and the person may only reach Account later: so the listeners are set when this
 * file is loaded, which the root layout does (`HomeScreenWatcher`). In this tab's
 * memory only.
 */
let offer: InstallOffer | null = null;
let installed = false;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Kept for our own button: the browser would show a bar of its own over the page.
    event.preventDefault();
    offer = event as InstallOffer;
    installed = false;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    installed = true;
    changed();
  });
}

/** Asks the browser whether the app is on this device (Chrome and Edge know, for our own manifest only). */
export async function lookForInstalledApp(): Promise<void> {
  const { getInstalledRelatedApps } = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> };
  if (!getInstalledRelatedApps || offer) return;
  try {
    const apps = await getInstalledRelatedApps.call(navigator);
    if (apps.length === 0 || offer) return;
    installed = true;
    changed();
  } catch {
    // It will not say: the browser's menu is explained instead.
  }
}

/** Opens the browser's own install window. It can be opened once for each offer. */
export async function openInstallWindow(): Promise<void> {
  const current = offer;
  if (!current) return;
  offer = null;
  try {
    await current.prompt();
    if ((await current.userChoice).outcome === "accepted") installed = true;
  } finally {
    changed();
  }
}

function now(): HomeScreenWay {
  return homeScreenWay({
    // `navigator.standalone` is Safari's own, on an iPhone or iPad.
    standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    installed,
    offered: offer !== null,
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** This browser's way; null on the server and until the page has woken up. */
export function useHomeScreenWay(): HomeScreenWay | null {
  return useSyncExternalStore(subscribe, now, () => null);
}
