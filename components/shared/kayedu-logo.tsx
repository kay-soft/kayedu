import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * KayEdu's own logo — the one component every surface draws it with (Y23,
 * D-Y23, docs/04 "Brand assets"). It replaced `ProductMark` (a hand-drawn "K"
 * tile and the product name) so the real artwork lands by replacing three
 * files in `public/brand/`, with no code change:
 *
 *  - `kayedu-logo.svg`          — the full logo, for light backgrounds (light mode, and paper)
 *  - `kayedu-logo-on-dark.svg`  — the full logo, for the navy sidebar / auth panel
 *  - `kayedu-mark.svg`          — the icon alone, square
 *
 * `variant="full"` is the mark and the wordmark (the tone picks which file);
 * `variant="mark"` is the icon alone (an icon rail, a footer) and has one file
 * for both tones. A *branch's* own logo is `BrandAvatar` — never this — and the
 * ID card carries neither: it is the branch's.
 *
 * AA3: `tone="light"` means "on the page's own surface", which is navy in dark
 * mode — both files are there and the theme shows one, so it is right on the
 * first paint; a print and a print page keep the light one.
 *
 * The alt text is a message (`Shell.logoAlt`), so it reads in the page's
 * language. SVGs are served as static files: `next/image` has nothing to
 * optimise in a vector, hence the plain `<img>`.
 */
const FILES = {
  light: "/brand/kayedu-logo.svg",
  dark: "/brand/kayedu-logo-on-dark.svg",
  mark: "/brand/kayedu-mark.svg",
} as const;

/** The full logo's artboard is 168 × 40 (docs/04 "Brand assets"). */
const FULL_ASPECT = 168 / 40;

/** Rendered height in px — the full logo's width follows from the artboard. */
const HEIGHT = { sm: 24, md: 32, lg: 40 } as const;

export type KayEduLogoSize = keyof typeof HEIGHT;

export function KayEduLogo({
  variant = "full",
  tone = "light",
  size = "md",
  decorative,
  className,
}: {
  variant?: "full" | "mark";
  /** `light`: on the page's own surface, either theme. `dark`: on the navy sidebar or panel. */
  tone?: "light" | "dark";
  size?: KayEduLogoSize;
  /** Beside text that already says "KayEdu" (the credit line): no alt, hidden from assistive tech. */
  decorative?: boolean;
  className?: string;
}) {
  const t = useTranslations("Shell");
  const height = HEIGHT[size];
  const width = variant === "mark" ? height : Math.round(height * FULL_ASPECT);
  const image = (src: string, shown: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- a static brand SVG
    <img
      src={src}
      alt={decorative ? "" : t("logoAlt")}
      aria-hidden={decorative || undefined}
      width={width}
      height={height}
      draggable={false}
      className={cn("shrink-0 select-none", shown, className)}
    />
  );

  if (variant === "mark") return image(FILES.mark, "block");
  if (tone === "dark") return image(FILES.dark, "block");
  return (
    <>
      {image(FILES.light, "block dark:hidden")}
      {image(FILES.dark, "hidden dark:block")}
    </>
  );
}

/**
 * "Powered by KayEdu" — the small credit under a branch's own branding: the
 * foot of the centre sidebar, and the footer of a printed receipt or slip.
 * Muted, one line, never a link (a printout has nowhere to click).
 */
export function PoweredByKayEdu({
  tone = "light",
  className,
}: {
  tone?: "light" | "dark";
  className?: string;
}) {
  const t = useTranslations("Shell");

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs",
        tone === "dark" ? "text-text-on-dark-muted" : "text-text-muted",
        className,
      )}
    >
      <KayEduLogo variant="mark" size="sm" decorative className="size-4" />
      <span>{t("poweredBy")}</span>
    </span>
  );
}
