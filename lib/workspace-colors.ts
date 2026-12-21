/**
 * A PERSONAL workspace's colour (AA10, T32, D-AA10-1; docs/04 §2 "Workspace
 * colours"). Ten fixed colours, each with a light and a dark value — the
 * tokens `--ws-1` … `--ws-10` in app/globals.css, measured by `check:design`
 * (3:1 as a dot or stripe on the surface, in both themes). The database keeps
 * the **light** value (`Center.color`, "#rrggbb", CHECK in the AA10
 * migration); everything on screen goes through the token, so a dark page
 * shows the dark value. Branches have no colour (the CHECK refuses one).
 *
 * The class names are spelled out in full so Tailwind finds them.
 */

export type WorkspaceColor = {
  /** The stored value — the light one, lower case. */
  hex: string;
  /** The dark theme's value (globals.css `.dark`). */
  dark: string;
  /** The colour's name key under `Workspaces.colors`. */
  key: string;
  /** A filled dot or swatch. */
  bg: string;
  /** A stripe on a row's start edge. */
  stripe: string;
};

export const WORKSPACE_COLORS: readonly WorkspaceColor[] = [
  { hex: "#2563eb", dark: "#60a5fa", key: "blue", bg: "bg-ws-1", stripe: "border-s-ws-1" },
  { hex: "#0f766e", dark: "#2dd4bf", key: "teal", bg: "bg-ws-2", stripe: "border-s-ws-2" },
  { hex: "#7c3aed", dark: "#a78bfa", key: "violet", bg: "bg-ws-3", stripe: "border-s-ws-3" },
  { hex: "#b45309", dark: "#fbbf24", key: "amber", bg: "bg-ws-4", stripe: "border-s-ws-4" },
  { hex: "#e11d48", dark: "#fb7185", key: "rose", bg: "bg-ws-5", stripe: "border-s-ws-5" },
  { hex: "#15803d", dark: "#4ade80", key: "green", bg: "bg-ws-6", stripe: "border-s-ws-6" },
  { hex: "#4f46e5", dark: "#818cf8", key: "indigo", bg: "bg-ws-7", stripe: "border-s-ws-7" },
  { hex: "#0e7490", dark: "#22d3ee", key: "cyan", bg: "bg-ws-8", stripe: "border-s-ws-8" },
  { hex: "#c026d3", dark: "#e879f9", key: "fuchsia", bg: "bg-ws-9", stripe: "border-s-ws-9" },
  { hex: "#475569", dark: "#94a3b8", key: "slate", bg: "bg-ws-10", stripe: "border-s-ws-10" },
] as const;

/** The stored values, for validation. */
export const WORKSPACE_COLOR_HEXES: readonly string[] = WORKSPACE_COLORS.map((color) => color.hex);

/** A posted colour, lower-cased, if it is one of the ten; otherwise null. */
export function normalizeWorkspaceColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return WORKSPACE_COLOR_HEXES.includes(value) ? value : null;
}

/** The palette entry for a stored value, or null (no colour, or an unknown one). */
export function workspaceColor(hex: string | null | undefined): WorkspaceColor | null {
  if (!hex) return null;
  return WORKSPACE_COLORS.find((color) => color.hex === hex.toLowerCase()) ?? null;
}

/** A workspace with no colour shows a neutral dot (the muted text colour). */
export const NO_WORKSPACE_COLOR = { bg: "bg-text-muted", stripe: "border-s-border-strong" } as const;

/** The dot class for a stored value. */
export function workspaceDotClass(hex: string | null | undefined): string {
  return workspaceColor(hex)?.bg ?? NO_WORKSPACE_COLOR.bg;
}

/** The stripe class for a stored value. */
export function workspaceStripeClass(hex: string | null | undefined): string {
  return workspaceColor(hex)?.stripe ?? NO_WORKSPACE_COLOR.stripe;
}

/**
 * The colour a new workspace starts with: the first of the ten that none of
 * the teacher's workspaces uses yet, else the first.
 */
export function nextWorkspaceColor(used: readonly (string | null)[]): string {
  const taken = new Set(used.filter(Boolean).map((hex) => hex!.toLowerCase()));
  return WORKSPACE_COLORS.find((color) => !taken.has(color.hex))?.hex ?? WORKSPACE_COLORS[0].hex;
}
