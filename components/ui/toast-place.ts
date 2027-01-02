import { useEffect, type RefObject } from "react";

/**
 * Where the toasts stand (UP1, D-UP1-1; docs/04 §14.2): at the bottom, above
 * whatever is already there, so a message never hides a button and is never
 * hidden: a phone's bottom bar, a window's own buttons, a save bar that sticks
 * (`data-bottom-bar` on each), and the phone's keyboard.
 */

/** A bar counts when it is this close to the foot of what can be seen. */
const NEAR = 96;
/** The toasts keep at least this much of the screen. */
const ROOM = 160;

type Box = { top: number; bottom: number; left: number; right: number };

/** Pure: how far the toasts are lifted from the foot of the page. */
export function toastLift(screen: { height: number; seenTop: number; seenHeight: number }, toasts: Pick<Box, "left" | "right">, bars: readonly Box[]): number {
  const foot = Math.min(screen.height, screen.seenTop + screen.seenHeight);
  const top = bars
    .filter((bar) => bar.bottom > bar.top && bar.right > toasts.left && bar.left < toasts.right)
    .filter((bar) => bar.bottom >= foot - NEAR && bar.top < foot)
    .reduce((lowest, bar) => Math.min(lowest, bar.top), foot);
  return Math.round(Math.max(0, Math.min(screen.height - top, screen.height - ROOM)));
}

/** Keeps `--toast-lift` right while a toast is shown. */
export function useToastPlace(viewport: RefObject<HTMLElement | null>, shown: boolean) {
  useEffect(() => {
    if (!shown) return;
    const element = viewport.current;
    if (!element) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const seen = window.visualViewport;
      const height = document.documentElement.clientHeight;
      const bars = [...document.querySelectorAll("[data-bottom-bar]")].map((bar) => bar.getBoundingClientRect());
      const lift = toastLift(
        // Zoomed in, the visible part is not a keyboard's doing.
        seen && seen.scale <= 1.01 ? { height, seenTop: seen.offsetTop, seenHeight: seen.height } : { height, seenTop: 0, seenHeight: height },
        element.getBoundingClientRect(),
        bars,
      );
      element.style.setProperty("--toast-lift", `${lift}px`);
    };
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(place);
    };
    place();
    // A window that opens or closes is added to the body, and then moves into place.
    const windows = new MutationObserver(later);
    windows.observe(document.body, { childList: true });
    document.addEventListener("transitionend", later);
    window.addEventListener("resize", later);
    window.addEventListener("scroll", later, { passive: true, capture: true });
    window.visualViewport?.addEventListener("resize", later);
    window.visualViewport?.addEventListener("scroll", later);
    return () => {
      cancelAnimationFrame(frame);
      windows.disconnect();
      document.removeEventListener("transitionend", later);
      window.removeEventListener("resize", later);
      window.removeEventListener("scroll", later, { capture: true });
      window.visualViewport?.removeEventListener("resize", later);
      window.visualViewport?.removeEventListener("scroll", later);
    };
  }, [viewport, shown]);
}
