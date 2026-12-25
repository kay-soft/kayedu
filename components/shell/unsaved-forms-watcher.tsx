"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

import { arrivedAt } from "@/lib/client/form-draft";
import { watchForms } from "@/lib/client/unsaved-forms";

/**
 * Mounted once, in the root layout (AA3, docs/02 §8): notices which forms hold
 * something unsent, for the language toggle's question, and — AA14 (A4) — ends
 * a language switch's hold on its page's drafts once the tab moves on. Renders
 * nothing.
 */
export function UnsavedFormsWatcher() {
  const pathname = usePathname();
  useEffect(() => watchForms(), []);
  useEffect(() => arrivedAt(pathname), [pathname]);
  return null;
}
