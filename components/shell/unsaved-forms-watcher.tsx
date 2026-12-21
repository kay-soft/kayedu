"use client";

import { useEffect } from "react";

import { flushDrafts } from "@/lib/client/form-draft";
import { watchForms } from "@/lib/client/unsaved-forms";

/**
 * Mounted once, in the root layout (AA3, docs/02 §8): notices which forms hold
 * something unsent, for the language toggle's question, and stores every draft
 * when the tab is hidden or closed. Renders nothing.
 */
export function UnsavedFormsWatcher() {
  useEffect(() => {
    const stop = watchForms();
    const store = () => flushDrafts(false);
    window.addEventListener("pagehide", store);
    return () => {
      stop();
      window.removeEventListener("pagehide", store);
    };
  }, []);
  return null;
}
