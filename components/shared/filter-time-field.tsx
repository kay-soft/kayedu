"use client";

import { useEffect, useRef, useState } from "react";

import { TimePicker } from "@/components/ui/time-picker";
import { useUrlFilterSync } from "@/lib/ui/url-filter-sync";

/**
 * A time inside a URL filter form (Z10 — the Audit trail's "From time" /
 * "To time"): the product's one `TimePicker`, posting `"HH:mm"`, that
 * re-submits the form once a new time is committed (typed and left, or
 * picked) and re-seeds from the server's value whenever the URL moves (Back,
 * a reset) — the same contract as `DatePicker`'s `submitOnChange`. Clearing
 * the text posts nothing, which removes the param.
 */
export function FilterTimeField({
  id,
  name,
  defaultValue,
  placeholder,
}: {
  id: string;
  name: string;
  defaultValue: string;
  placeholder?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const urlSync = useUrlFilterSync();
  const [seenUrlSync, setSeenUrlSync] = useState(urlSync);
  if (urlSync !== seenUrlSync) {
    setSeenUrlSync(urlSync);
    setValue(defaultValue);
  }
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingSubmit = useRef(false);

  useEffect(() => {
    if (!pendingSubmit.current) return;
    pendingSubmit.current = false;
    rootRef.current?.closest("form")?.requestSubmit();
  }, [value]);

  return (
    <div ref={rootRef} className="flex w-full min-w-0">
      <TimePicker
        id={id}
        name={name}
        value={value}
        placeholder={placeholder}
        onValueChange={(next) => {
          if (next === value) return;
          pendingSubmit.current = true;
          setValue(next);
        }}
      />
    </div>
  );
}
