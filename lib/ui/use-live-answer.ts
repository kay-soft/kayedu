"use client";

import { useEffect, useRef, useState } from "react";

/**
 * BUG2 (note 4) — the one hook behind every live check of a form (clashes, busy
 * times, free rooms): asks `ms` after the last change, and answers only for the
 * question on the screen. `now` is null from the moment anything changes until
 * its own answer arrives, so an old warning never stays; a late answer, or one
 * that failed, changes nothing. `last` is the latest answer with what it was
 * asked, for the parts of it a changed question does not touch.
 *
 * `ask` must be stable (a Server Action, or a function outside the component).
 */
export function useLiveAnswer<Q, A>(
  question: Q | null,
  ask: (question: Q) => Promise<A>,
  ms: number,
): { now: A | null; last: { asked: Q; answer: A | null; receivedAt: number } | null; checking: boolean } {
  const [last, setLast] = useState<{ key: string; asked: Q; answer: A | null; receivedAt: number } | null>(null);
  const latest = useRef(0);
  const key = question === null ? null : JSON.stringify(question);

  useEffect(() => {
    // Whatever is still out was asked about something no longer on the screen.
    const id = ++latest.current;
    if (key === null) return;
    const asked = JSON.parse(key) as Q;
    const arrived = (answer: A | null) => {
      if (id === latest.current) setLast({ key, asked, answer, receivedAt: Date.now() });
    };
    // Advisory only: a check that failed is no answer, and the server decides on submit.
    const timer = setTimeout(() => ask(asked).then(arrived, () => arrived(null)), ms);
    return () => clearTimeout(timer);
  }, [key, ask, ms]);

  const current = key !== null && last?.key === key;
  return { now: current ? last.answer : null, last, checking: key !== null && !current };
}
