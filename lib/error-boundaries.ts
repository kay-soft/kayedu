/**
 * Every `error.tsx` boundary, by its segment (Z1, D-Z01) — the closed list the
 * boundary report (`reportBoundaryErrorAction`) accepts. A new route group's
 * `error.tsx` adds its name here (`check:design` holds the list to the files).
 */
export const ERROR_BOUNDARIES = [
  "[locale]",
  "(admin)",
  "(assistant)",
  "(auth)",
  "(center)",
  "(landing)",
  "(parent)",
  "(print)",
  "(public)",
  "(restricted)",
  "(student)",
  "(teacher)",
] as const;

export type ErrorBoundaryName = (typeof ERROR_BOUNDARIES)[number];
