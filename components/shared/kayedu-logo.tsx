import { useTranslations } from "next-intl";

import {
  BRAND_FULL,
  BRAND_FULL_NEEDS_PLATE_ON_LIGHT,
  BRAND_FULL_ON_DARK,
  BRAND_MARK,
  BRAND_MARK_NEEDS_PLATE_ON_DARK,
  type BrandAsset,
} from "@/lib/brand-assets";
import { cn } from "@/lib/utils";

/**
 * KayEdu's own logo — the one component every surface draws it with (Y23,
 * D-Y23, docs/11-logo-placement.md). The files are installed by
 * `npm run brand:import`, which also writes `lib/brand-assets.ts`: which file
 * is which, and its real proportions (UI1, D-UI1-11).
 *
 * The **height is fixed** by `size` and the width follows the artwork, up to a
 * widest width for that size; a wider logo is drawn smaller, whole, so it can
 * never push the controls beside it out. Both are CSS variables, so one place
 * can say `max-md:[--logo-h:1.5rem]` or `[--logo-max:7rem]`.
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
 * With no version for dark backgrounds, the normal logo sits on a small white
 * plate there; with *only* that version, it sits on a small navy plate on light
 * pages (LOGO1). The logo is never recoloured and never mirrored.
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

const PLATE = "inline-flex w-fit shrink-0 rounded-md p-1";

export type KayEduLogoSize = keyof typeof SIZE;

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
  const image = (asset: BrandAsset, shown: string, plate = false, plateColour = "bg-logo-plate") => {
    const aspect = asset.width / asset.height;
    const picture = (outer: string | false) => (
      // eslint-disable-next-line @next/next/no-img-element -- a static brand file
      <img
        src={asset.src}
        alt={decorative ? "" : t("logoAlt")}
        aria-hidden={decorative || undefined}
        width={Math.round(HEIGHT[size] * aspect)}
        height={HEIGHT[size]}
        draggable={false}
        style={{ width: `min(calc(var(--logo-h) * ${aspect.toFixed(4)}), var(--logo-max))`, aspectRatio: `${asset.width} / ${asset.height}` }}
        className={cn("h-auto max-w-none shrink-0 select-none", outer || "block")}
      />
    );
    return plate ? (
      <span className={cn(PLATE, plateColour, SIZE[size], shown, className)}>{picture(false)}</span>
    ) : (
      picture(cn(SIZE[size], shown, className))
    );
  };
  const onDark = (shown: string) => image(BRAND_FULL_ON_DARK ?? BRAND_FULL, shown, BRAND_FULL_ON_DARK === null);

  if (variant === "mark") {
    if (!BRAND_MARK_NEEDS_PLATE_ON_DARK) return image(BRAND_MARK, "block");
    if (tone === "dark") return image(BRAND_MARK, "block", true);
    return (
      <>
        {image(BRAND_MARK, "block dark:hidden")}
        {image(BRAND_MARK, "hidden dark:block", true)}
      </>
    );
  }
  if (tone === "dark") return onDark("block");
  return (
    <>
      {image(BRAND_FULL, "block dark:hidden", BRAND_FULL_NEEDS_PLATE_ON_LIGHT, "bg-sidebar")}
      {onDark("hidden dark:block")}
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
      <KayEduLogo variant="mark" tone={tone} size="sm" decorative className="[--logo-h:1rem]" />
      <span>{t("poweredBy")}</span>
    </span>
  );
}
