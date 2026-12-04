"use client";

import { ErrorState } from "@/components/shared/error-state";

/**
 * The restricted pages' error boundary (Y19; docs/04-design-system.md §5
 * "Error state"). The language toggle in the restricted layout above stays
 * available, so the person can still switch language and retry.
 */
export default function RestrictedError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorState boundary="(restricted)" error={error} reset={reset} />;
}
