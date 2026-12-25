import { LocaleToggle } from "@/components/shared/locale-toggle";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { KayEduLogo } from "@/components/shared/kayedu-logo";

/**
 * The chrome of a screen outside every experience shell — the public landing,
 * the 404 and the locale-level error page (docs/04 §12 "DES additions"): the
 * KayEdu logo (`KayEduLogo`, Y23) on the start edge, the language and
 * light/dark toggles on the end edge.
 */
export function PublicHeader() {
  return (
    <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
      <KayEduLogo size="md" className="[--logo-h:3.5rem]" />
      <span className="flex items-center">
        <LocaleToggle />
        <ThemeToggle />
      </span>
    </header>
  );
}
