import type { CSSProperties } from "react";

/**
 * A branch's theme colour, made readable (AA3, T19, D-AA3-9; docs/04 §2 "Dark
 * mode"). The colour is the branch's own — anything from lemon to navy — so
 * what is drawn on it, and where it is drawn as text, is decided by measured
 * contrast (WCAG 2.2) in both themes, never assumed.
 *
 * Pure: `check:design` measures the results directly.
 */
type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
/** `--text-primary` in light: the dark half of every choice below. */
const INK: Rgb = [15, 23, 42];

/** The surfaces a colour has to stand out from (`app/globals.css`). */
const LIGHT_CANVAS: Rgb = [245, 246, 248];
const DARK_SURFACE: Rgb = [24, 32, 50];
const DARK_HOVER: Rgb = [36, 48, 74];

function parse(hex: string): Rgb | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  if (short) return [1, 2, 3].map((i) => parseInt(short[i] + short[i], 16)) as Rgb;
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return long ? ([1, 2, 3].map((i) => parseInt(long[i], 16)) as Rgb) : null;
}

const toHex = (color: Rgb) => `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const mix = (from: Rgb, to: Rgb, share: number) =>
  from.map((channel, index) => Math.round(channel + (to[index] - channel) * share)) as Rgb;

/** The colour itself when it already stands out enough, else the nearest step toward `to` that does. */
function until(color: Rgb, to: Rgb, against: (candidate: Rgb) => Rgb, least: number): Rgb {
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mix(color, to, step / 20);
    if (ratio(candidate, against(candidate)) >= least) return candidate;
  }
  return to;
}

/** WCAG contrast between two hex colours; 1 for anything that is not a colour. */
export function contrast(a: string, b: string): number {
  const [first, second] = [parse(a), parse(b)];
  return first && second ? ratio(first, second) : 1;
}

function foreground(color: Rgb): Rgb {
  const white = ratio(WHITE, color);
  return white >= 4.5 || white >= ratio(INK, color) ? WHITE : INK;
}

/** White or ink, whichever reads on this colour — white wherever it passes AA. */
export function readableOn(hex: string): string {
  return toHex(foreground(parse(hex) ?? INK));
}

export type BrandColors = { fill: string; on: string; text: string };

/**
 * The colour as a fill, what is written on it, and the colour as text. In
 * light the fill is exactly the branch's own; in dark a colour too dark to see
 * on the dark surface is lightened until it has 3:1.
 */
export function brandColors(hex: string, theme: "light" | "dark"): BrandColors {
  const color = parse(hex) ?? [37, 99, 235];
  if (theme === "light") {
    return {
      fill: toHex(color),
      on: toHex(foreground(color)),
      text: toHex(until(color, INK, () => LIGHT_CANVAS, 4.5)),
    };
  }
  const fill = until(color, WHITE, () => DARK_SURFACE, 3);
  return {
    fill: toHex(fill),
    on: toHex(foreground(fill)),
    // Measured on the lightest place it is drawn: a selected row's 15% tint under the pointer.
    text: toHex(until(color, WHITE, () => mix(DARK_HOVER, fill, 0.15), 4.5)),
  };
}

/** The shell's inline style: both themes at once, so `app/globals.css` (`[data-brand]`) picks with no flash. */
export function brandStyle(hex: string): CSSProperties {
  const light = brandColors(hex, "light");
  const dark = brandColors(hex, "dark");
  return {
    "--brand-light": light.fill,
    "--brand-light-on": light.on,
    "--brand-light-text": light.text,
    "--brand-dark": dark.fill,
    "--brand-dark-on": dark.on,
    "--brand-dark-text": dark.text,
  } as CSSProperties;
}
