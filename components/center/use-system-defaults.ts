"use client";

import type { ShareType } from "@prisma/client";

import type { SystemDefaults } from "@/lib/catalog";
import { useDraftState } from "@/lib/client/form-draft";
import { piastresToInputValue } from "@/lib/money";

/** A cut as its input shows it: EGP for a fixed amount, the whole number for a percent. */
export function cutInputValue(cut: { type: ShareType; value: number }): string {
  return cut.type === "FIXED" ? piastresToInputValue(cut.value) : String(cut.value);
}

/**
 * AA4 (T20, D-AA4-11) — the price and the branch's cut of a class or a one-time
 * session, filled in from the chosen education system's defaults
 * (`systemDefaults`, lib/catalog.ts): the New class and New session dialogs and
 * both approve dialogs. **A field someone typed in — or that came with a value
 * (an existing class, a teacher's proposed price) — is never overwritten**; an
 * untouched one follows the system, back to empty for a system with no default.
 * Configuration time only: the server re-checks and stores what is posted, and
 * no payment ever reads a default.
 */
export function useSystemDefaults(
  idPrefix: string,
  defaults: Record<string, SystemDefaults>,
  initial: { educationSystemId: string; price: string; shareType: ShareType; shareValue: string },
) {
  const start = defaults[initial.educationSystemId];
  const [educationSystemId, setEducationSystemId] = useDraftState(`${idPrefix}.educationSystemId`, initial.educationSystemId);
  const [priceTouched, setPriceTouched] = useDraftState(`${idPrefix}.priceTouched`, initial.price !== "");
  const [cutTouched, setCutTouched] = useDraftState(`${idPrefix}.shareValueTouched`, initial.shareValue !== "");
  const [price, setPrice] = useDraftState(
    `${idPrefix}.price`,
    initial.price || (start?.price ? piastresToInputValue(start.price) : ""),
  );
  const startCut = initial.shareValue === "" ? start?.cut : undefined;
  const [shareType, setShareType] = useDraftState<ShareType>(`${idPrefix}.shareType`, startCut?.type ?? initial.shareType);
  const [shareValue, setShareValue] = useDraftState(
    `${idPrefix}.shareValue`,
    startCut ? cutInputValue(startCut) : initial.shareValue,
  );

  return {
    price,
    shareType,
    shareValue,
    /** The shown cut is the system's default, untouched — the form says where it came from. */
    cutFromSystem: !cutTouched && shareValue !== "",
    chooseSystem(next: string) {
      setEducationSystemId(next);
      const found = defaults[next];
      if (!priceTouched) setPrice(found?.price ? piastresToInputValue(found.price) : "");
      if (!cutTouched) {
        if (found?.cut) setShareType(found.cut.type);
        setShareValue(found?.cut ? cutInputValue(found.cut) : "");
      }
    },
    typePrice(next: string) {
      setPriceTouched(true);
      setPrice(next);
    },
    /** 20 (percent) is not 20 (EGP): an untouched value follows the default or empties. */
    chooseShareType(next: ShareType) {
      setShareType(next);
      if (cutTouched) return;
      const cut = defaults[educationSystemId]?.cut;
      setShareValue(cut && cut.type === next ? cutInputValue(cut) : "");
    },
    typeShareValue(next: string) {
      setCutTouched(true);
      setShareValue(next);
    },
  };
}
