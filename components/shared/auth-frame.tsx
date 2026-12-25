import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { KayEduLogo } from "@/components/shared/kayedu-logo";

/**
 * The signed-out shell — shared by `(auth)` and, since Y19, `(restricted)` (docs/04-design-system.md §5 "Auth layout").
 *
 * These four screens are the first thing anyone sees, and they were a bare
 * white card floating on the app canvas — no framing, no product presence,
 * and a header that was two loose links. This gives them a real page: a
 * branded panel on the product's own dark navy from `lg` up, the form on the
 * light working canvas beside it, and one column on a phone.
 *
 * The panel is decoration in the strict sense — it carries no information the
 * form needs — so it is the half that disappears first, below `lg`.
 */
export async function AuthFrame({
  children,
  headerEnd,
}: {
  children: ReactNode;
  /** Beside the language toggle: the hub's bell on the signed-out screens, nothing on the restricted ones. */
  headerEnd?: ReactNode;
}) {
  const tAuth = await getTranslations("Auth.shell");

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary lg:grid lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      {/* Brand panel — the product saying what it is, once. It stays on screen
          beside a form taller than the window (UI1, docs/04 §19.5). */}
      <aside className="hidden flex-col justify-between overflow-hidden bg-sidebar p-10 lg:sticky lg:top-0 lg:flex lg:h-dvh">
        {/* LOGO1: the icon sits above the name, so it needs the height to be read. */}
        <KayEduLogo tone="dark" size="lg" className="[--logo-h:10rem]" />

        <div className="flex max-w-xs flex-col gap-3">
          <p className="text-2xl leading-snug font-semibold text-balance text-text-on-dark-strong">
            {tAuth("headline")}
          </p>
          <p className="text-sm leading-relaxed text-pretty text-text-on-dark-muted">
            {tAuth("subhead")}
          </p>
        </div>

        {/* A single soft brand wash, anchored to the logical end corner so it
            mirrors with the page rather than sitting on the wrong side in
            Arabic (docs/04 §7). */}
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -end-24 size-64 rounded-full bg-brand/20 blur-3xl"
        />
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
          {/* The logo is on the panel from lg; keep its space so the toggle stays put.
              Y23: this is the auth card's header on a phone — every sign-in, join and
              restricted screen shows the logo here. */}
          <KayEduLogo size="md" className="[--logo-h:3.5rem] lg:invisible" />
          <div className="flex items-center gap-2">
            {headerEnd}
          </div>
        </header>

        <main className="flex flex-1 items-start justify-center px-4 pb-10 sm:items-center sm:px-6">
          <div className="w-full max-w-md">{children}</div>
        </main>
      </div>
    </div>
  );
}
