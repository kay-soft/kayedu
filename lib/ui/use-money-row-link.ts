"use client";

import { useEffect, type RefObject } from "react";

export type MoneyRowAction = "void" | "refund";

/** `#void-<row>` / `#refund-<row>` — a link to one row's Void or Refund (AA6, T17): the student, or the fast name (ADD8). */
export function moneyRowHash(action: MoneyRowAction, rowId: string): string {
  return `#${action}-${rowId}`;
}

/**
 * Makes a roster row answer those links, whether the page opens on one or the
 * address changes to one: the row scrolls into view and opens its own Void or
 * Refund. The hash is taken off the address once used, so the same link works
 * again and a reload opens nothing. `onAction` decides what may open.
 */
export function useMoneyRowLink(
  rowId: string,
  row: RefObject<HTMLElement | null>,
  onAction: (action: MoneyRowAction) => void,
): void {
  useEffect(() => {
    const follow = () => {
      const action = (["void", "refund"] as const).find(
        (name) => window.location.hash === moneyRowHash(name, rowId),
      );
      if (!action) return;
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      row.current?.scrollIntoView({ block: "center" });
      onAction(action);
    };
    // After the paint, so a dialog that is closing has let go of the page first.
    const onHashChange = () => requestAnimationFrame(follow);
    const frame = requestAnimationFrame(follow);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [rowId, row, onAction]);
}
