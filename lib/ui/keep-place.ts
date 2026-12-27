"use client";

import { useEffect, useRef, type RefObject } from "react";

import { rowAfterRemoval } from "@/lib/stay-on-page";

const FOCUSABLE = "a[href], button:not([disabled]), input:not([type=hidden]):not([disabled])";

/**
 * BUG3 (note 8) — a row that leaves its list takes its button with it, and the
 * keyboard falls back to the top of the page. This puts it on the row that
 * took the place, or on `emptyFocusId` (the search field) when the list is
 * empty. The page is never scrolled for it. Only after a row that was used
 * here, and only when nothing else has the focus.
 */
export function useKeepPlace<T extends HTMLElement>(count: number, emptyFocusId?: string): RefObject<T | null> {
  const listRef = useRef<T | null>(null);
  const used = useRef<number | null>(null);
  const before = useRef(count);

  useEffect(() => {
    function onUse(event: Event) {
      const row = event.target instanceof Element ? event.target.closest("li") : null;
      const list = listRef.current;
      if (!list) return;
      used.current = row && list.contains(row) ? [...list.querySelectorAll("li")].indexOf(row) : used.current;
    }
    document.addEventListener("click", onUse, true);
    return () => document.removeEventListener("click", onUse, true);
  }, []);

  useEffect(() => {
    const removed = count < before.current;
    before.current = count;
    if (!removed || used.current === null) return;
    const index = used.current;
    used.current = null;
    // After the dialog that asked has handed the focus back (or lost it with the row).
    const timer = setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const next = rowAfterRemoval(index, count);
      const row = next === null ? null : (listRef.current?.querySelectorAll("li")[next] ?? null);
      const target = row?.querySelector<HTMLElement>(FOCUSABLE) ?? (emptyFocusId ? document.getElementById(emptyFocusId) : null);
      target?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [count, emptyFocusId]);

  return listRef;
}
