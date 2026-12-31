"use client";

import { useState } from "react";

import { useOnClient } from "@/lib/client/form-draft";
import { MUTATION_ID_FIELD } from "@/lib/validation/mutation-id";

/** A UUID. `randomUUID` needs https or localhost; a phone on the LAN's plain http has only `getRandomValues`. */
export function newMutationId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/**
 * The number of an opened form (docs/10 §5.7), posted with it. Made once, in
 * the browser, when the form mounts, and kept until it closes: Retry, or the
 * button pressed again after a lost answer, sends the same number, and the
 * server answers with what that form already recorded. A form opened again is
 * a new number, so a real second sale is a second sale.
 *
 * Put it **directly in the form**, never inside a part that remounts while the
 * form stays open. Every form that can sell a workbook carries one
 * (`check:workbooks` fails on one that does not), and none of them keeps a
 * draft: a number must not outlive its form.
 */
export function MutationIdField() {
  const [id] = useState(newMutationId);
  // Empty in the server's HTML and while hydrating, so the two never disagree.
  const onClient = useOnClient();
  return <input type="hidden" name={MUTATION_ID_FIELD} value={onClient ? id : ""} />;
}
