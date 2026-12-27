"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { FormMessage } from "@/components/shared/form-message";

/**
 * Why a student got no place. When this form or this visit registered them, it
 * says that first (D-BUG3-13): "The student was added, but not to this
 * session." and then the reason — or staff take the refusal for the whole
 * thing and register the same person twice.
 */
export function PlaceRefusal({
  registered,
  place,
  children,
}: {
  /** The student was registered just now; only the place was refused. */
  registered: boolean;
  place: "session" | "class";
  /** The reason; absent once the choice it was about has changed. */
  children?: ReactNode;
}) {
  const t = useTranslations("Students.addedNotPlaced");
  if (!registered) return children ? <FormMessage>{children}</FormMessage> : null;
  return (
    <FormMessage tone="warning">
      <span className="block font-medium">{t(place)}</span>
      {children ? <span className="block">{children}</span> : null}
    </FormMessage>
  );
}
