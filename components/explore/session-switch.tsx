"use client";

import { useEffect, useState, type ReactNode } from "react";

/** One question for the whole page, however many places ask it; asked again after a while, so a sign-in or sign-out shows. */
const KEEP_MS = 10_000;
let asked: { at: number; answer: Promise<boolean> } | null = null;

function askSignedIn(): Promise<boolean> {
  if (asked && Date.now() - asked.at < KEEP_MS) return asked.answer;
  const answer = fetch("/api/signed-in", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { signedIn?: unknown } | null) => body?.signedIn === true)
    .catch(() => false);
  asked = { at: Date.now(), answer };
  return answer;
}

/**
 * What a guest sees, or a person who is signed in (D-SUB-6), on a page that is
 * made once for everyone (`/kayedu`, `/contact`, `/terms`, `/privacy`). The
 * page arrives with the guest's half, and changes once the browser has asked.
 */
export function SessionSwitch({ guest, member }: { guest: ReactNode; member: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    let left = false;
    void askSignedIn().then((answer) => {
      if (!left) setSignedIn(answer);
    });
    return () => {
      left = true;
    };
  }, []);
  return signedIn ? member : guest;
}
