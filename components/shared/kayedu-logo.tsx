import { useTranslations } from "next-intl";

import {
  BRAND_FULL,
  BRAND_FULL_ON_DARK,
  BRAND_HORIZONTAL_ON_DARK,
  BRAND_MARK,
  BRAND_MARK_ON_DARK,
  type BrandAsset,
} from "@/lib/brand-assets";
import { cn } from "@/lib/utils";

/**
 * KayEdu's own logo — the one component every surface draws it with (Y23,
 * D-Y23, docs/11-logo-placement.md). The files are installed by
 * `npm run brand:import`, which also writes `lib/brand-assets.ts`: which file
 * is which, and its real proportions (UI1, D-UI1-11).
 *
 * **The background decides (BUG9, D-BUG9-1).** `tone="light"` means "on the
 * page's own surface", which is navy in dark mode: both files are there and the
 * theme shows one, so it is right on the first paint; a print and a print page
 * keep the light one. `tone="dark"` is the navy sidebar or panel, in either
 * theme. There is no plate behind it.
 *
 * The **height is fixed** by `size` and the width follows the artwork, up to a
 * widest width for that size; a wider logo is drawn smaller, whole, so it can
 * never push the controls beside it out. Both are CSS variables, so one place
 * can say `max-md:[--logo-h:1.5rem]` or `[--logo-max:7rem]`.
 *
 * `variant="full"` is the logo; `variant="mark"` the same logo in a square, a
 * small file for small places (an icon rail, a footer); `variant="horizontal"`
 * has the icon beside the name and exists for navy only. A *branch's* own logo
 * is `BrandAvatar` — never this — and the ID card carries neither: it is the
 * branch's. The logo is never recoloured and never mirrored.
 *
 * The alt text is a message (`Shell.logoAlt`), so it reads in the page's
 * language. The files are small and static, hence the plain `<img>`.
 */
const SIZE = {
  sm: "[--logo-h:1.5rem] [--logo-max:8rem]",
  md: "[--logo-h:2rem] [--logo-max:12rem]",
  lg: "[--logo-h:2.5rem] [--logo-max:18rem]",
} as const;

/** The same heights in px, for the `<img>` attributes that reserve the space. */
const HEIGHT = { sm: 24, md: 32, lg: 40 } as const;

export type KayEduLogoSize = keyof typeof SIZE;

type KayEduLogoProps = {
  size?: KayEduLogoSize;
  /** Beside text that already says "KayEdu" (the credit line): no alt, hidden from assistive tech. */
  decorative?: boolean;
  className?: string;
} & (
  | {
      variant?: "full" | "mark";
      /** `light`: on the page's own surface, either theme. `dark`: on the navy sidebar or panel. */
      tone?: "light" | "dark";
    }
  /** Drawn for navy: there is no version for a light page. */
  | { variant: "horizontal"; tone: "dark" }
);

export function KayEduLogo({ variant = "full", tone = "light", size = "md", decorative, className }: KayEduLogoProps) {
  const t = useTranslations("Shell");
  const image = (asset: BrandAsset, shown: string, onePerTheme = false) => {
    const aspect = asset.width / asset.height;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a static brand file
      <img
        src={asset.src}
        alt={decorative ? "" : t("logoAlt")}
        aria-hidden={decorative || undefined}
        width={Math.round(HEIGHT[size] * aspect)}
        height={HEIGHT[size]}
        // The file of the other theme is not shown, so it is not fetched either.
        loading={onePerTheme ? "lazy" : undefined}
        draggable={false}
        style={{ width: `min(calc(var(--logo-h) * ${aspect.toFixed(4)}), var(--logo-max))`, aspectRatio: `${asset.width} / ${asset.height}` }}
        className={cn("h-auto max-w-none shrink-0 select-none", SIZE[size], shown, className)}
      />
    );
  };

  if (variant === "horizontal") return image(BRAND_HORIZONTAL_ON_DARK, "block");
  const [onLight, onDark] = variant === "mark" ? [BRAND_MARK, BRAND_MARK_ON_DARK] : [BRAND_FULL, BRAND_FULL_ON_DARK];
  if (tone === "dark") return image(onDark, "block");
  return (
    <>
      {image(onLight, "block dark:hidden", true)}
      {image(onDark, "hidden dark:block", true)}
    </>
  );
}

/**
 * "Powered by KayEdu" — the small credit under a branch's own branding: the
 * foot of the centre sidebar, and the footer of a printed receipt or slip.
 * Muted, one line, never a link (a printout has nowhere to click). The logo is
 * the whole one, so it is 24px here (BUG9).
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
      <KayEduLogo variant="mark" tone={tone} size="sm" decorative className="[--logo-h:1.5rem]" />
      <span>{t("poweredBy")}</span>
    </span>
  );
}
